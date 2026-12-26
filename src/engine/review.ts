// src/engine/review.ts — Analyse asynchrone coopérative de partie & explications pédagogiques FR

import type {
  BotLevel,
  BotProfile,
  GameReviewReport,
  GameReviewSummary,
  Move,
  MoveQuality,
  MoveRecord,
  PlayerId,
  ReviewProgress,
  ReviewedMove,
  TacticalMetrics,
} from '../types/game';
import {
  applyMove,
  fromSnapshot,
  movesEqual,
  undoMove,
  type CompactBoard,
} from './board';
import {
  createTranspositionTable,
  DEFAULT_TT_SIZE,
  evaluateBoard,
  evaluateFixedMove,
  findBestMove,
} from './ai';
import { bfsDistance, countAlternativePaths } from './pathfinding';
import { hasJumpOpportunity } from './rules';

/** Classe la perte d'évaluation (en cases BFS >= 0) en catégorie qualitative. */
export function classifyEvalLoss(evalLoss: number, isBestMove: boolean): MoveQuality {
  if (isBestMove || evalLoss <= 0.12) return 'best';
  if (evalLoss <= 0.45) return 'good';
  if (evalLoss <= 1.0) return 'inaccuracy';
  if (evalLoss <= 2.0) return 'mistake';
  return 'blunder';
}

/** Score de précision 0..100 décroissant exponentiellement avec la perte d'évaluation. */
export function computeMoveAccuracy(evalLoss: number): number {
  const clampedLoss = Math.max(0, evalLoss);
  return Math.round(Math.max(0, Math.min(100, 100 * Math.exp(-0.55 * clampedLoss))));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatMoveLabelFr(move: Move): string {
  if (move.kind === 'pawn') {
    return `pion en (${move.to.row + 1}, ${move.to.col + 1})`;
  }
  const orient = move.wall.orientation === 'H' ? 'horizontal' : 'vertical';
  return `mur ${orient} (${move.wall.row + 1}, ${move.wall.col + 1})`;
}

/** Calcule les métriques tactiques observables après l'application d'un coup donné. */
export function computeTacticalMetricsAfter(
  board: CompactBoard,
  move: Move,
  mover: PlayerId,
): TacticalMetrics {
  const opp: PlayerId = mover === 0 ? 1 : 0;
  const jumpOpportunity = hasJumpOpportunity(board, mover);
  const prev = applyMove(board, move);
  const myDist = Math.max(0, bfsDistance(board, mover));
  const oppDist = Math.max(0, bfsDistance(board, opp));
  const myWallsLeft = board.wallsLeft[mover] ?? 0;
  const oppWallsLeft = board.wallsLeft[opp] ?? 0;
  const oppAltPaths = countAlternativePaths(board, opp);
  undoMove(board, move, prev);

  return {
    myDist,
    oppDist,
    myWallsLeft,
    oppWallsLeft,
    oppAltPaths,
    jumpOpportunity,
  };
}

export interface ExplanationInput {
  readonly playedMove: Move;
  readonly bestMove: Move;
  readonly quality: MoveQuality;
  readonly evalLoss: number;
  readonly metricsBeforeOppDist: number;
  readonly metricsBeforeMyDist: number;
  readonly metricsPlayed: TacticalMetrics;
  readonly metricsBest: TacticalMetrics;
}

/** Génère une explication pédagogique chiffrée en français adaptée à la position. */
export function buildExplanationFr(input: ExplanationInput): string {
  const {
    playedMove,
    bestMove,
    quality,
    evalLoss,
    metricsBeforeOppDist,
    metricsBeforeMyDist,
    metricsPlayed,
    metricsBest,
  } = input;

  const lossTxt = round2(evalLoss).toFixed(2).replace('.', ',');
  const playedDetour = metricsPlayed.oppDist - metricsBeforeOppDist;
  const bestDetour = metricsBest.oppDist - metricsBeforeOppDist;
  const playedGain = metricsBeforeMyDist - metricsPlayed.myDist;
  const bestGain = metricsBeforeMyDist - metricsBest.myDist;

  if (quality === 'best') {
    if (playedMove.kind === 'pawn' && metricsPlayed.myDist === 0) {
      return 'Coup gagnant : votre pion atteint la ligne d’arrivée !';
    }
    if (playedMove.kind === 'pawn' && playedGain >= 2) {
      return `Excellent saut ! Vous gagnez ${playedGain} cases d’un seul coup vers votre arrivée.`;
    }
    if (playedMove.kind === 'wall' && playedDetour >= 3) {
      return `Blocage magistral : ce mur inflige un détour de +${playedDetour} cases à l’adversaire.`;
    }
    if (playedMove.kind === 'wall' && playedDetour >= 2) {
      return `Très bon mur : l’adversaire perd +${playedDetour} cases tout en préservant votre rythme.`;
    }
    if (playedMove.kind === 'wall' && metricsPlayed.oppAltPaths <= 1) {
      return 'Mur précis : vous fermez les options adverses et réduisez ses couloirs alternatifs.';
    }
    return `Coup optimal (${formatMoveLabelFr(playedMove)}) : vous maximisez votre avantage en tempo et en distance.`;
  }

  if (playedMove.kind === 'pawn' && bestMove.kind === 'pawn' && bestGain >= 2 && playedGain < 2) {
    return `Opportunité de saut manquée (-${lossTxt} cases) : ${formatMoveLabelFr(bestMove)} gagnait ${bestGain} cases vers l’arrivée au lieu de ${playedGain}.`;
  }

  if (playedMove.kind === 'wall' && playedDetour <= 1 && bestMove.kind === 'pawn') {
    return `Mur peu rentable (-${lossTxt} cases) : le détour infligé n’est que de +${Math.max(0, playedDetour)} case. Avancer le ${formatMoveLabelFr(bestMove)} préservait un mur précieux.`;
  }

  if (playedMove.kind === 'pawn' && bestMove.kind === 'wall' && bestDetour >= 3) {
    return `Blocage fort manqué (-${lossTxt} cases) : ${formatMoveLabelFr(bestMove)} imposait un détour de +${bestDetour} cases à l’adversaire.`;
  }

  if (playedMove.kind === 'wall' && bestMove.kind === 'wall' && bestDetour > playedDetour) {
    return `Meilleur mur disponible (-${lossTxt} cases) : ${formatMoveLabelFr(bestMove)} ajoutait +${bestDetour} cases à l’adversaire contre +${Math.max(0, playedDetour)} ici.`;
  }

  if (metricsPlayed.myDist > metricsBeforeMyDist) {
    return `Recul coûteux (-${lossTxt} cases) : ce coup rallonge votre chemin à ${metricsPlayed.myDist} cases. Préférez ${formatMoveLabelFr(bestMove)} (${metricsBest.myDist} cases).`;
  }

  if (quality === 'good') {
    return `Bon coup (-${lossTxt} cases), légèrement moins précis que ${formatMoveLabelFr(bestMove)}.`;
  }
  if (quality === 'inaccuracy') {
    const rawDiff = metricsBest.oppDist - metricsBest.myDist;
    const diffUnit = Math.abs(rawDiff) <= 1 ? 'case' : 'cases';
    return `Imprécision (-${lossTxt} cases) : ${formatMoveLabelFr(bestMove)} gardait mieux l’initiative (${rawDiff >= 0 ? '+' : ''}${rawDiff} ${diffUnit} d’écart brut).`;
  }
  if (quality === 'mistake') {
    return `Erreur (-${lossTxt} cases) : ${formatMoveLabelFr(bestMove)} offrait une bien meilleure position de course.`;
  }
  return `Gaffe importante (-${lossTxt} cases) : ${formatMoveLabelFr(bestMove)} change nettement l’issue de la partie.`;
}

export interface AnalyzeGameParams {
  readonly gameId: string;
  readonly humanPlayer: PlayerId;
  readonly botProfile: BotProfile;
  readonly botLevel: BotLevel;
  readonly history: readonly MoveRecord[];
  readonly depthCap?: number;
  readonly perMoveBudgetMs?: number;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

/**
 * Analyse une partie complète de façon coopérative (yield entre chaque demi-coup)
 * afin de garder le Web Worker réactif et annulable en moins de 250 ms.
 */
export async function analyzeGameAsync(
  params: AnalyzeGameParams,
  onProgress?: (progress: ReviewProgress) => void,
  isCancelled?: () => boolean,
): Promise<GameReviewReport | null> {
  const {
    gameId,
    humanPlayer,
    botProfile,
    botLevel,
    history,
    depthCap = 3,
    perMoveBudgetMs = 200,
  } = params;

  const tt = createTranspositionTable(DEFAULT_TT_SIZE);
  const humanRecords = history.filter((r) => r.player === humanPlayer);
  const total = humanRecords.length;
  let completed = 0;

  const reviewedMoves: ReviewedMove[] = [];
  const evalCurve: {
    readonly ply: number;
    readonly advantageForHuman: number;
    readonly quality?: MoveQuality;
  }[] = [];

  const counts: Record<MoveQuality, number> = {
    best: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
  };

  let accuracySum = 0;

  for (const record of history) {
    if (isCancelled && isCancelled()) {
      return null;
    }

    if (record.player !== humanPlayer) {
      // Courbe d'avantage homogène (référentiel stratégiste) pour les coups du bot
      const afterBoard = fromSnapshot(record.after);
      const adv = round2(evaluateBoard(afterBoard, humanPlayer, 'strategist'));
      evalCurve.push({ ply: record.ply, advantageForHuman: adv });
      await yieldToEventLoop();
      continue;
    }

    const board = fromSnapshot(record.before);
    const beforeMyDist = Math.max(0, bfsDistance(board, humanPlayer));
    const opp: PlayerId = humanPlayer === 0 ? 1 : 0;
    const beforeOppDist = Math.max(0, bfsDistance(board, opp));

    const startMove = nowMs();
    const bestDeadline = startMove + Math.max(60, Math.floor(perMoveBudgetMs * 0.65));
    const bestResult = findBestMove(
      board,
      {
        profile: 'strategist',
        level: 'master',
        maxDepth: depthCap,
        timeBudgetMs: Math.max(60, Math.floor(perMoveBudgetMs * 0.65)),
      },
      tt,
      bestDeadline,
    );

    if (isCancelled && isCancelled()) {
      return null;
    }

    const isBest = movesEqual(record.move, bestResult.bestMove);
    const evalBefore = bestResult.score;
    const evalAfterPlayed = isBest
      ? evalBefore
      : evaluateFixedMove(
          board,
          record.move,
          Math.max(1, bestResult.metrics.depthReached - 1),
          tt,
          startMove + perMoveBudgetMs,
          'strategist',
        );

    const evalLoss = isBest ? 0 : Math.max(0, evalBefore - evalAfterPlayed);
    const quality = classifyEvalLoss(evalLoss, isBest);
    const accuracy = computeMoveAccuracy(evalLoss);

    const metricsPlayed = computeTacticalMetricsAfter(board, record.move, humanPlayer);
    const metricsBest = computeTacticalMetricsAfter(board, bestResult.bestMove, humanPlayer);

    const explanationFr = buildExplanationFr({
      playedMove: record.move,
      bestMove: bestResult.bestMove,
      quality,
      evalLoss,
      metricsBeforeOppDist: beforeOppDist,
      metricsBeforeMyDist: beforeMyDist,
      metricsPlayed,
      metricsBest,
    });

    const advantageForHuman = round2(evalAfterPlayed);
    counts[quality] += 1;
    accuracySum += accuracy;

    reviewedMoves.push({
      ply: record.ply,
      player: humanPlayer,
      playedMove: record.move,
      bestMove: bestResult.bestMove,
      snapshotBefore: record.before,
      evalBefore: round2(evalBefore),
      evalAfterPlayed: round2(evalAfterPlayed),
      evalLoss: round2(evalLoss),
      advantageForHuman,
      quality,
      accuracy,
      explanationFr,
      metricsPlayed,
      metricsBest,
    });

    evalCurve.push({
      ply: record.ply,
      advantageForHuman,
      quality,
    });

    completed += 1;
    if (onProgress) {
      onProgress({
        completed,
        total,
        percent: total > 0 ? Math.round((completed / total) * 100) : 100,
      });
    }

    await yieldToEventLoop();
  }

  const summary: GameReviewSummary = {
    totalHumanMoves: total,
    accuracy: total > 0 ? Math.round(accuracySum / total) : 100,
    counts,
  };

  return {
    gameId,
    humanPlayer,
    botProfile,
    botLevel,
    generatedAtMs: Date.now(),
    summary,
    moves: reviewedMoves,
    evalCurve,
  };
}
