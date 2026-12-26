// src/engine/ai.ts — Évaluation heuristique, TT typée, Negamax Alpha-Beta Iterative Deepening

import type {
  BotLevel,
  BotProfile,
  Move,
  PlayerId,
  SearchOptions,
  SearchResult,
  WallOrientation,
  WallPlacement,
} from '../types/game';
import {
  applyEncodedMove,
  decodeMove,
  encodeMove,
  undoEncodedMove,
  type CompactBoard,
} from './board';
import { getGoalRow } from './coords';
import {
  bfsDistance,
  bfsDistanceMap,
  countAlternativePathsFromMap,
  getShortestPathCells,
} from './pathfinding';
import { checkWallGeometry, getLegalPawnMoves, getWinner } from './rules';

export const WIN_SCORE = 1000;
const MATE_THRESHOLD = 900;
const INF = 1_000_000;

const TT_FLAG_EMPTY = 0;
const TT_FLAG_EXACT = 1;
const TT_FLAG_LOWER = 2;
const TT_FLAG_UPPER = 3;

export const DEFAULT_TT_SIZE = 1 << 18; // 262 144 entrées

export interface TranspositionTable {
  readonly size: number;
  readonly mask: number;
  readonly keyLo: Uint32Array;
  readonly keyHi: Uint32Array;
  readonly score: Float32Array;
  readonly bestMove: Int32Array;
  readonly depth: Int16Array;
  readonly flag: Uint8Array;
}

/** Crée une table de transposition pré-allouée en TypedArrays. */
export function createTranspositionTable(size: number = DEFAULT_TT_SIZE): TranspositionTable {
  // Garantit une puissance de 2
  let actual = 1;
  while (actual < size) {
    actual <<= 1;
  }
  const depth = new Int16Array(actual);
  depth.fill(-1);
  const bestMove = new Int32Array(actual);
  bestMove.fill(-1);
  return {
    size: actual,
    mask: actual - 1,
    keyLo: new Uint32Array(actual),
    keyHi: new Uint32Array(actual),
    score: new Float32Array(actual),
    bestMove,
    depth,
    flag: new Uint8Array(actual),
  };
}

export function clearTranspositionTable(tt: TranspositionTable): void {
  tt.depth.fill(-1);
  tt.bestMove.fill(-1);
  tt.flag.fill(TT_FLAG_EMPTY);
}

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getWallValue(profile: BotProfile): number {
  switch (profile) {
    case 'rusher':
      return 1.15;
    case 'blocker':
      return 0.72;
    case 'strategist':
      return 0.9;
  }
}

// Buffers statiques pour évaluation et génération tactique
const evalMyDistMap = new Int16Array(81);
const evalOppDistMap = new Int16Array(81);
const genMyDistMap = new Int16Array(81);
const genOppDistMap = new Int16Array(81);
const candidateWallFlags = new Uint8Array(64);

/**
 * Évalue le plateau du point de vue de `perspective` en unités "cases BFS".
 * Garantit l'antisymétrie exacte : evaluateBoard(b, 0, p) === -evaluateBoard(b, 1, p).
 */
export function evaluateBoard(
  board: CompactBoard,
  perspective: PlayerId,
  profile: BotProfile,
): number {
  const winner = getWinner(board);
  if (winner !== null) {
    return winner === perspective ? WIN_SCORE : -WIN_SCORE;
  }

  const opp: PlayerId = perspective === 0 ? 1 : 0;
  const myDist = bfsDistanceMap(board, perspective, evalMyDistMap);
  const oppDist = bfsDistanceMap(board, opp, evalOppDistMap);

  if (myDist < 0) return -WIN_SCORE;
  if (oppDist < 0) return WIN_SCORE;

  const myWalls = board.wallsLeft[perspective] ?? 0;
  const oppWalls = board.wallsLeft[opp] ?? 0;
  const wallValue = getWallValue(profile);

  let score = oppDist - myDist + wallValue * (myWalls - oppWalls);

  if (oppWalls > 0) {
    const myAlt = countAlternativePathsFromMap(board, perspective, evalMyDistMap);
    score += 0.12 * myAlt;
  }
  if (myWalls > 0) {
    const oppAlt = countAlternativePathsFromMap(board, opp, evalOppDistMap);
    score -= 0.12 * oppAlt;
  }

  score += board.turn === perspective ? 0.35 : -0.35;
  return score;
}

interface ScoredWall {
  readonly encoded: number;
  readonly score: number;
}

interface ScoredPawn {
  readonly encoded: number;
  readonly distAfter: number;
  readonly centerBias: number;
}

function markCellIntersections(flags: Uint8Array, r: number, c: number, weight: number): void {
  const coords: readonly (readonly [number, number])[] = [
    [r, c],
    [r - 1, c],
    [r, c - 1],
    [r - 1, c - 1],
  ];
  for (const pair of coords) {
    const wr = pair[0];
    const wc = pair[1];
    if (wr >= 0 && wr <= 7 && wc >= 0 && wc <= 7) {
      const idx = (wr << 3) | wc;
      const prev = flags[idx] ?? 0;
      if (weight > prev) {
        flags[idx] = weight;
      }
    }
  }
}

function markWallCandidate(flags: Uint8Array, wr: number, wc: number, weight: number): void {
  if (wr >= 0 && wr <= 7 && wc >= 0 && wc <= 7) {
    const idx = (wr << 3) | wc;
    const prev = flags[idx] ?? 0;
    if (weight > prev) {
      flags[idx] = weight;
    }
  }
}

/**
 * Génère les coups tactiques encodés :
 * 1. Tous les coups légaux de pion en premier (triés par distance BFS au but).
 * 2. Les meilleurs murs légaux autour des plus courts chemins et prolongations de murs.
 */
function generateTacticalEncodedMoves(board: CompactBoard, maxWalls: number): number[] {
  const me = board.turn;
  const opp: PlayerId = me === 0 ? 1 : 0;
  const goalRow = getGoalRow(me);

  // Carte de distance pour trier rapidement les coups de pion
  const baseMyDist = bfsDistanceMap(board, me, genMyDistMap);
  const legalCells = getLegalPawnMoves(board, me);

  const scoredPawns: ScoredPawn[] = legalCells.map((cell) => {
    const d = genMyDistMap[cell.row * 9 + cell.col] ?? 99;
    return {
      encoded: cell.row * 9 + cell.col,
      distAfter: cell.row === goalRow ? -1 : d < 0 ? 99 : d,
      centerBias: Math.abs(cell.col - 4),
    };
  });

  scoredPawns.sort((a, b) => {
    if (a.distAfter !== b.distAfter) return a.distAfter - b.distAfter;
    return a.centerBias - b.centerBias;
  });

  const result: number[] = scoredPawns.map((p) => p.encoded);

  // Si coup gagnant immédiat de pion, inutile de générer les murs
  if (scoredPawns.some((p) => p.distAfter === -1)) {
    return result;
  }

  const myWallsLeft = board.wallsLeft[me] ?? 0;
  if (myWallsLeft <= 0 || maxWalls <= 0) {
    return result;
  }

  const baseOppDist = bfsDistanceMap(board, opp, genOppDistMap);
  if (baseOppDist < 0 || baseMyDist < 0) {
    return result;
  }

  candidateWallFlags.fill(0);

  // 1. Intersections le long du plus court chemin de l'adversaire
  const oppPath = getShortestPathCells(board, opp, genOppDistMap);
  const oppLimit = Math.min(oppPath.length, 7);
  for (let i = 0; i < oppLimit; i += 1) {
    const cell = oppPath[i];
    if (cell) {
      markCellIntersections(candidateWallFlags, cell.row, cell.col, i <= 3 ? 3 : 2);
    }
  }

  // 2. Prolongations des murs existants (fermeture de couloirs)
  for (let i = 0; i < 64; i += 1) {
    const val = board.walls[i] ?? 0;
    if (val === 0) continue;
    const wr = i >> 3;
    const wc = i & 7;
    if (val === 1) {
      // Prolongation horizontale ou retour vertical
      markWallCandidate(candidateWallFlags, wr, wc - 2, 2);
      markWallCandidate(candidateWallFlags, wr, wc + 2, 2);
      markWallCandidate(candidateWallFlags, wr - 1, wc - 1, 1);
      markWallCandidate(candidateWallFlags, wr + 1, wc - 1, 1);
      markWallCandidate(candidateWallFlags, wr - 1, wc + 1, 1);
      markWallCandidate(candidateWallFlags, wr + 1, wc + 1, 1);
    } else {
      // Prolongation verticale ou retour horizontal
      markWallCandidate(candidateWallFlags, wr - 2, wc, 2);
      markWallCandidate(candidateWallFlags, wr + 2, wc, 2);
      markWallCandidate(candidateWallFlags, wr - 1, wc - 1, 1);
      markWallCandidate(candidateWallFlags, wr - 1, wc + 1, 1);
      markWallCandidate(candidateWallFlags, wr + 1, wc - 1, 1);
      markWallCandidate(candidateWallFlags, wr + 1, wc + 1, 1);
    }
  }

  // 3. Quelques intersections proches de mon pion pour éventuel blocage défensif
  const myPath = getShortestPathCells(board, me, genMyDistMap);
  const myLimit = Math.min(myPath.length, 3);
  for (let i = 0; i < myLimit; i += 1) {
    const cell = myPath[i];
    if (cell) {
      markCellIntersections(candidateWallFlags, cell.row, cell.col, 1);
    }
  }

  const scoredWalls: ScoredWall[] = [];
  const oppR = board.pawns[opp * 2] ?? 0;
  const oppC = board.pawns[opp * 2 + 1] ?? 0;

  for (let idx = 0; idx < 64; idx += 1) {
    const priority = candidateWallFlags[idx] ?? 0;
    if (priority === 0) continue;

    const r = idx >> 3;
    const c = idx & 7;

    for (let o = 0; o < 2; o += 1) {
      const orientation: WallOrientation = o === 0 ? 'H' : 'V';
      const wall: WallPlacement = { row: r, col: c, orientation };
      if (!checkWallGeometry(board, wall).legal) {
        continue;
      }

      const encoded = 0x100 | (o << 6) | idx;
      const prev = applyEncodedMove(board, encoded);
      const newOppDist = bfsDistance(board, opp);
      const newMyDist = newOppDist >= 0 ? bfsDistance(board, me) : -1;
      undoEncodedMove(board, encoded, prev);

      if (newOppDist < 0 || newMyDist < 0) {
        // Mur illégal (enferme un joueur)
        continue;
      }

      const oppGain = newOppDist - baseOppDist;
      const myLoss = newMyDist - baseMyDist;
      const netGain = oppGain - myLoss;
      const distToOpp = Math.abs(r + 0.5 - oppR) + Math.abs(c + 0.5 - oppC);

      // Filtre tactique : privilégie les murs qui gênent réellement l'adversaire ou prolongent un couloir
      if (netGain < 0 && priority < 3) {
        continue;
      }
      if (oppGain === 0 && priority < 2) {
        continue;
      }

      const wallScore =
        netGain * 3.0 +
        oppGain * 1.4 -
        myLoss * 1.2 +
        priority * 0.25 +
        (distToOpp <= 2 ? 0.35 : 0);

      scoredWalls.push({ encoded, score: wallScore });
    }
  }

  scoredWalls.sort((a, b) => b.score - a.score);

  const count = Math.min(maxWalls, scoredWalls.length);
  for (let i = 0; i < count; i += 1) {
    const item = scoredWalls[i];
    if (item) {
      result.push(item.encoded);
    }
  }

  return result;
}

/**
 * Génère les coups tactiques typés (`Move[]`) : pions légaux d'abord, puis
 * jusqu'à `maxWalls` meilleurs murs légaux.
 */
export function generateTacticalMoves(board: CompactBoard, maxWalls: number = 20): Move[] {
  return generateTacticalEncodedMoves(board, maxWalls).map(decodeMove);
}

interface SearchContext {
  readonly tt: TranspositionTable;
  readonly profile: BotProfile;
  readonly deadlineMs: number;
  readonly maxWallsPerNode: number;
  nodes: number;
  ttHits: number;
  aborted: boolean;
}

function toTtScore(score: number, ply: number): number {
  if (score > MATE_THRESHOLD) return score + ply;
  if (score < -MATE_THRESHOLD) return score - ply;
  return score;
}

function fromTtScore(score: number, ply: number): number {
  if (score > MATE_THRESHOLD) return score - ply;
  if (score < -MATE_THRESHOLD) return score + ply;
  return score;
}

function negamax(
  board: CompactBoard,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
  ctx: SearchContext,
): number {
  ctx.nodes += 1;
  if ((ctx.nodes & 511) === 0 && nowMs() >= ctx.deadlineMs) {
    ctx.aborted = true;
    return 0;
  }

  const winner = getWinner(board);
  if (winner !== null) {
    return winner === board.turn ? WIN_SCORE - ply : -WIN_SCORE + ply;
  }

  if (depth <= 0) {
    return evaluateBoard(board, board.turn, ctx.profile);
  }

  const origAlpha = alpha;
  const tt = ctx.tt;
  const ttIdx = board.hashLo & tt.mask;
  let ttBestMove = -1;

  if (
    (tt.flag[ttIdx] ?? 0) !== TT_FLAG_EMPTY &&
    tt.keyLo[ttIdx] === board.hashLo &&
    tt.keyHi[ttIdx] === board.hashHi
  ) {
    ttBestMove = tt.bestMove[ttIdx] ?? -1;
    const ttDepth = tt.depth[ttIdx] ?? -1;
    if (ttDepth >= depth) {
      ctx.ttHits += 1;
      const ttScore = fromTtScore(tt.score[ttIdx] ?? 0, ply);
      const flag = tt.flag[ttIdx] ?? 0;
      if (flag === TT_FLAG_EXACT) {
        return ttScore;
      }
      if (flag === TT_FLAG_LOWER && ttScore > alpha) {
        alpha = ttScore;
      } else if (flag === TT_FLAG_UPPER && ttScore < beta) {
        beta = ttScore;
      }
      if (alpha >= beta) {
        return ttScore;
      }
    }
  }

  const maxWalls = depth >= 2 ? ctx.maxWallsPerNode : Math.min(10, ctx.maxWallsPerNode);
  const moves = generateTacticalEncodedMoves(board, maxWalls);
  if (moves.length === 0) {
    return evaluateBoard(board, board.turn, ctx.profile);
  }

  // Place le coup TT en tête pour maximiser les coupes Alpha-Beta
  if (ttBestMove !== -1) {
    const pos = moves.indexOf(ttBestMove);
    if (pos > 0) {
      const tmp = moves[0] ?? ttBestMove;
      moves[0] = ttBestMove;
      moves[pos] = tmp;
    }
  }

  let bestScore = -INF;
  let bestMove = moves[0] ?? -1;

  for (let i = 0; i < moves.length; i += 1) {
    const encoded = moves[i];
    if (encoded === undefined) continue;

    const prev = applyEncodedMove(board, encoded);
    const score = -negamax(board, depth - 1, -beta, -alpha, ply + 1, ctx);
    undoEncodedMove(board, encoded, prev);

    if (ctx.aborted) {
      return 0;
    }

    if (score > bestScore) {
      bestScore = score;
      bestMove = encoded;
    }
    if (score > alpha) {
      alpha = score;
      if (alpha >= beta) {
        break;
      }
    }
  }

  let flag = TT_FLAG_EXACT;
  if (bestScore <= origAlpha) {
    flag = TT_FLAG_UPPER;
  } else if (bestScore >= beta) {
    flag = TT_FLAG_LOWER;
  }

  tt.keyLo[ttIdx] = board.hashLo;
  tt.keyHi[ttIdx] = board.hashHi;
  tt.score[ttIdx] = toTtScore(bestScore, ply);
  tt.bestMove[ttIdx] = bestMove;
  tt.depth[ttIdx] = depth;
  tt.flag[ttIdx] = flag;

  return bestScore;
}

function extractPv(
  board: CompactBoard,
  tt: TranspositionTable,
  maxLen: number,
  initialMove?: number,
): Move[] {
  const pv: Move[] = [];
  const applied: { encoded: number; prev: number }[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < maxLen; i += 1) {
    const sig = `${board.hashLo}:${board.hashHi}`;
    if (seen.has(sig)) break;
    seen.add(sig);

    let encoded = -1;
    if (i === 0 && initialMove !== undefined && initialMove >= 0) {
      encoded = initialMove;
    } else {
      const idx = board.hashLo & tt.mask;
      if (
        (tt.flag[idx] ?? 0) !== TT_FLAG_EMPTY &&
        tt.keyLo[idx] === board.hashLo &&
        tt.keyHi[idx] === board.hashHi
      ) {
        encoded = tt.bestMove[idx] ?? -1;
      }
    }

    if (encoded < 0) break;
    const prev = applyEncodedMove(board, encoded);
    pv.push(decodeMove(encoded));
    applied.push({ encoded, prev });

    if (getWinner(board) !== null) break;
  }

  for (let i = applied.length - 1; i >= 0; i -= 1) {
    const item = applied[i];
    if (item) {
      undoEncodedMove(board, item.encoded, item.prev);
    }
  }

  return pv;
}

function getLevelDefaults(
  level: BotLevel,
  board: CompactBoard,
): { maxDepth: number; budgetMs: number; maxWallsPerNode: number } {
  const totalWalls = (board.wallsLeft[0] ?? 0) + (board.wallsLeft[1] ?? 0);
  switch (level) {
    case 'beginner':
      return { maxDepth: 2, budgetMs: 120, maxWallsPerNode: 12 };
    case 'intermediate':
      return { maxDepth: 3, budgetMs: 280, maxWallsPerNode: 16 };
    case 'master':
      return {
        maxDepth: totalWalls === 0 ? 5 : 4,
        budgetMs: 450,
        maxWallsPerNode: 20,
      };
  }
}

interface RootCandidate {
  readonly encoded: number;
  readonly score: number;
}

/**
 * Recherche du meilleur coup par Negamax Alpha-Beta en approfondissement itératif.
 */
export function findBestMove(
  board: CompactBoard,
  options: SearchOptions,
  tt?: TranspositionTable,
  deadlineMs?: number,
): SearchResult {
  const startMs = nowMs();
  const defaults = getLevelDefaults(options.level, board);
  const maxDepth = options.maxDepth ?? defaults.maxDepth;
  const budgetMs = options.timeBudgetMs ?? defaults.budgetMs;
  const resolvedDeadline = deadlineMs ?? startMs + budgetMs;
  const table = tt ?? createTranspositionTable(DEFAULT_TT_SIZE);

  const rootMoves = generateTacticalEncodedMoves(board, defaults.maxWallsPerNode);
  const fallbackEncoded = rootMoves[0];
  if (fallbackEncoded === undefined) {
    // Situation terminale (ne devrait pas être appelée)
    const fallbackPawn: Move = {
      kind: 'pawn',
      to: {
        row: board.pawns[board.turn * 2] ?? 0,
        col: board.pawns[board.turn * 2 + 1] ?? 0,
      },
    };
    return {
      bestMove: fallbackPawn,
      score: evaluateBoard(board, board.turn, options.profile),
      pv: [],
      metrics: {
        depthReached: 0,
        nodesSearched: 1,
        ttHits: 0,
        elapsedMs: nowMs() - startMs,
      },
    };
  }

  // Gain immédiat en 1 coup : réponse instantanée
  const myGoal = getGoalRow(board.turn);
  for (const encoded of rootMoves) {
    if ((encoded & 0x100) === 0 && Math.floor(encoded / 9) === myGoal) {
      return {
        bestMove: decodeMove(encoded),
        score: WIN_SCORE - 1,
        pv: [decodeMove(encoded)],
        metrics: {
          depthReached: 1,
          nodesSearched: 1,
          ttHits: 0,
          elapsedMs: Math.max(0, nowMs() - startMs),
        },
      };
    }
  }

  const ctx: SearchContext = {
    tt: table,
    profile: options.profile,
    deadlineMs: resolvedDeadline,
    maxWallsPerNode: defaults.maxWallsPerNode,
    nodes: 0,
    ttHits: 0,
    aborted: false,
  };

  let bestEncoded = fallbackEncoded;
  let bestScore = evaluateBoard(board, board.turn, options.profile);
  let depthReached = 0;
  let lastCompletedCandidates: RootCandidate[] = [];

  // Ordonnancement dynamique entre itérations
  const orderedMoves = [...rootMoves];

  for (let depth = 1; depth <= maxDepth; depth += 1) {
    if (depth > 1 && nowMs() >= resolvedDeadline) {
      break;
    }

    const candidates: RootCandidate[] = [];
    let alpha = -INF;
    let iterBestEncoded = orderedMoves[0] ?? fallbackEncoded;
    let iterBestScore = -INF;

    for (let i = 0; i < orderedMoves.length; i += 1) {
      const encoded = orderedMoves[i];
      if (encoded === undefined) continue;

      const prev = applyEncodedMove(board, encoded);
      const score = -negamax(board, depth - 1, -INF, -alpha, 1, ctx);
      undoEncodedMove(board, encoded, prev);

      if (ctx.aborted) {
        break;
      }

      candidates.push({ encoded, score });
      if (score > iterBestScore) {
        iterBestScore = score;
        iterBestEncoded = encoded;
      }
      if (score > alpha) {
        alpha = score;
      }
    }

    if (ctx.aborted && depth > 1) {
      break;
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => b.score - a.score);
      lastCompletedCandidates = candidates;
      bestEncoded = iterBestEncoded;
      bestScore = iterBestScore;
      depthReached = depth;

      for (let i = 0; i < candidates.length; i += 1) {
        const c = candidates[i];
        if (c) {
          orderedMoves[i] = c.encoded;
        }
      }

      // Stocke la meilleure entrée racine dans la TT pour l'extraction PV
      const rootIdx = board.hashLo & table.mask;
      table.keyLo[rootIdx] = board.hashLo;
      table.keyHi[rootIdx] = board.hashHi;
      table.score[rootIdx] = toTtScore(bestScore, 0);
      table.bestMove[rootIdx] = bestEncoded;
      table.depth[rootIdx] = depth;
      table.flag[rootIdx] = TT_FLAG_EXACT;

      if (bestScore > MATE_THRESHOLD) {
        break;
      }
    }
  }

  // Calibration débutant : légère variation déterministe entre les 3 meilleurs coups proches
  if (options.level === 'beginner' && lastCompletedCandidates.length >= 2) {
    const top = lastCompletedCandidates[0];
    if (top && top.score > -MATE_THRESHOLD && top.score < MATE_THRESHOLD) {
      const closePool: RootCandidate[] = [];
      for (let i = 0; i < Math.min(3, lastCompletedCandidates.length); i += 1) {
        const cand = lastCompletedCandidates[i];
        if (cand && top.score - cand.score <= 1.25 && cand.score > -MATE_THRESHOLD) {
          closePool.push(cand);
        }
      }
      if (closePool.length >= 2) {
        const seed = options.seed ?? ((board.hashLo ^ board.hashHi) >>> 0);
        const rng = createSeededRandom(seed);
        const roll = rng();
        let chosen: RootCandidate = top;
        if (closePool.length === 2) {
          chosen = roll < 0.65 ? (closePool[0] ?? top) : (closePool[1] ?? top);
        } else {
          if (roll < 0.52) chosen = closePool[0] ?? top;
          else if (roll < 0.82) chosen = closePool[1] ?? top;
          else chosen = closePool[2] ?? top;
        }
        bestEncoded = chosen.encoded;
        bestScore = chosen.score;
      }
    }
  }

  const pv = extractPv(board, table, Math.max(1, depthReached), bestEncoded);
  const elapsedMs = Math.max(0, nowMs() - startMs);

  return {
    bestMove: decodeMove(bestEncoded),
    score: bestScore,
    pv,
    metrics: {
      depthReached,
      nodesSearched: ctx.nodes,
      ttHits: ctx.ttHits,
      elapsedMs,
    },
  };
}

/**
 * Évalue un coup précis du point de vue du joueur qui joue `move`.
 * Retourne `-negamax` après application du coup à la profondeur restante `depth`.
 */
export function evaluateFixedMove(
  board: CompactBoard,
  move: Move,
  depth: number,
  tt?: TranspositionTable,
  deadlineMs?: number,
  profile: BotProfile = 'strategist',
): number {
  const mover = board.turn;
  const encoded = encodeMove(move);
  const prev = applyEncodedMove(board, encoded);

  const winner = getWinner(board);
  let score: number;

  if (winner !== null) {
    score = winner === mover ? WIN_SCORE - 1 : -WIN_SCORE + 1;
  } else if (depth <= 0) {
    score = -evaluateBoard(board, board.turn, profile);
  } else {
    const table = tt ?? createTranspositionTable(DEFAULT_TT_SIZE);
    const ctx: SearchContext = {
      tt: table,
      profile,
      deadlineMs: deadlineMs ?? nowMs() + 250,
      maxWallsPerNode: 16,
      nodes: 0,
      ttHits: 0,
      aborted: false,
    };
    score = -negamax(board, depth, -INF, INF, 1, ctx);
    if (ctx.aborted) {
      score = -evaluateBoard(board, board.turn, profile);
    }
  }

  undoEncodedMove(board, encoded, prev);
  return score;
}
