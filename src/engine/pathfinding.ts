// src/engine/pathfinding.ts — BFS pré-alloué (stamp Uint32Array + file circulaire)

import type { CellCoord, PlayerId } from '../types/game';
import type { CompactBoard } from './board';
import { getGoalRow } from './coords';

// Buffers statiques pré-alloués (zéro allocation pendant la recherche IA)
const stampBuf = new Uint32Array(81);
const distBuf = new Uint8Array(81);
const queueBuf = new Uint8Array(81);
let currentStamp = 0;

function nextStamp(): number {
  currentStamp = (currentStamp + 1) >>> 0;
  if (currentStamp === 0) {
    stampBuf.fill(0);
    currentStamp = 1;
  }
  return currentStamp;
}

/**
 * Plus courte distance BFS (en pas orthogonaux) du pion vers sa ligne d'arrivée.
 * Ignore la présence de l'adversaire (conforme aux règles officielles Quoridor).
 * Retourne -1 si aucun chemin n'existe.
 */
export function bfsDistance(board: CompactBoard, player: PlayerId): number {
  const pOffset = player * 2;
  const startR = board.pawns[pOffset] ?? 0;
  const startC = board.pawns[pOffset + 1] ?? 0;
  const goalRow = getGoalRow(player);

  if (startR === goalRow) {
    return 0;
  }

  const stamp = nextStamp();
  const startIdx = startR * 9 + startC;
  const hEdges = board.hEdges;
  const vEdges = board.vEdges;

  let head = 0;
  let tail = 0;
  stampBuf[startIdx] = stamp;
  distBuf[startIdx] = 0;
  queueBuf[tail] = startIdx;
  tail += 1;

  while (head < tail) {
    const idx = queueBuf[head] ?? 0;
    head += 1;
    const r = Math.floor(idx / 9);
    const c = idx - r * 9;
    const nextDist = (distBuf[idx] ?? 0) + 1;

    // Direction vers le but en premier pour atteindre la ligne plus tôt
    if (player === 0) {
      // Haut (r - 1)
      if (r > 0 && ((hEdges[r - 1] ?? 0) & (1 << c)) === 0) {
        if (r - 1 === goalRow) return nextDist;
        const nIdx = idx - 9;
        if (stampBuf[nIdx] !== stamp) {
          stampBuf[nIdx] = stamp;
          distBuf[nIdx] = nextDist;
          queueBuf[tail] = nIdx;
          tail += 1;
        }
      }
      // Gauche
      if (c > 0 && ((vEdges[r] ?? 0) & (1 << (c - 1))) === 0) {
        const nIdx = idx - 1;
        if (stampBuf[nIdx] !== stamp) {
          stampBuf[nIdx] = stamp;
          distBuf[nIdx] = nextDist;
          queueBuf[tail] = nIdx;
          tail += 1;
        }
      }
      // Droite
      if (c < 8 && ((vEdges[r] ?? 0) & (1 << c)) === 0) {
        const nIdx = idx + 1;
        if (stampBuf[nIdx] !== stamp) {
          stampBuf[nIdx] = stamp;
          distBuf[nIdx] = nextDist;
          queueBuf[tail] = nIdx;
          tail += 1;
        }
      }
      // Bas (r + 1)
      if (r < 8 && ((hEdges[r] ?? 0) & (1 << c)) === 0) {
        const nIdx = idx + 9;
        if (stampBuf[nIdx] !== stamp) {
          stampBuf[nIdx] = stamp;
          distBuf[nIdx] = nextDist;
          queueBuf[tail] = nIdx;
          tail += 1;
        }
      }
    } else {
      // Bas (r + 1)
      if (r < 8 && ((hEdges[r] ?? 0) & (1 << c)) === 0) {
        if (r + 1 === goalRow) return nextDist;
        const nIdx = idx + 9;
        if (stampBuf[nIdx] !== stamp) {
          stampBuf[nIdx] = stamp;
          distBuf[nIdx] = nextDist;
          queueBuf[tail] = nIdx;
          tail += 1;
        }
      }
      // Gauche
      if (c > 0 && ((vEdges[r] ?? 0) & (1 << (c - 1))) === 0) {
        const nIdx = idx - 1;
        if (stampBuf[nIdx] !== stamp) {
          stampBuf[nIdx] = stamp;
          distBuf[nIdx] = nextDist;
          queueBuf[tail] = nIdx;
          tail += 1;
        }
      }
      // Droite
      if (c < 8 && ((vEdges[r] ?? 0) & (1 << c)) === 0) {
        const nIdx = idx + 1;
        if (stampBuf[nIdx] !== stamp) {
          stampBuf[nIdx] = stamp;
          distBuf[nIdx] = nextDist;
          queueBuf[tail] = nIdx;
          tail += 1;
        }
      }
      // Haut (r - 1)
      if (r > 0 && ((hEdges[r - 1] ?? 0) & (1 << c)) === 0) {
        const nIdx = idx - 9;
        if (stampBuf[nIdx] !== stamp) {
          stampBuf[nIdx] = stamp;
          distBuf[nIdx] = nextDist;
          queueBuf[tail] = nIdx;
          tail += 1;
        }
      }
    }
  }

  return -1;
}

/** Indique si le joueur dispose encore d'au moins un chemin vers sa ligne d'arrivée. */
export function hasPathToGoal(board: CompactBoard, player: PlayerId): boolean {
  return bfsDistance(board, player) >= 0;
}

/**
 * Remplit `outDist` (longueur 81) avec la plus courte distance depuis la ligne
 * d'arrivée de `player` vers chaque case (-1 si case inaccessible).
 * Retourne la distance du pion courant (-1 si bloqué).
 */
export function bfsDistanceMap(
  board: CompactBoard,
  player: PlayerId,
  outDist: Int16Array,
): number {
  outDist.fill(-1);
  const goalRow = getGoalRow(player);
  const hEdges = board.hEdges;
  const vEdges = board.vEdges;

  let head = 0;
  let tail = 0;

  for (let c = 0; c < 9; c += 1) {
    const idx = goalRow * 9 + c;
    outDist[idx] = 0;
    queueBuf[tail] = idx;
    tail += 1;
  }

  while (head < tail) {
    const idx = queueBuf[head] ?? 0;
    head += 1;
    const r = Math.floor(idx / 9);
    const c = idx - r * 9;
    const nextDist = (outDist[idx] ?? 0) + 1;

    // Haut
    if (r > 0 && ((hEdges[r - 1] ?? 0) & (1 << c)) === 0) {
      const nIdx = idx - 9;
      if (outDist[nIdx] === -1) {
        outDist[nIdx] = nextDist;
        queueBuf[tail] = nIdx;
        tail += 1;
      }
    }
    // Bas
    if (r < 8 && ((hEdges[r] ?? 0) & (1 << c)) === 0) {
      const nIdx = idx + 9;
      if (outDist[nIdx] === -1) {
        outDist[nIdx] = nextDist;
        queueBuf[tail] = nIdx;
        tail += 1;
      }
    }
    // Gauche
    if (c > 0 && ((vEdges[r] ?? 0) & (1 << (c - 1))) === 0) {
      const nIdx = idx - 1;
      if (outDist[nIdx] === -1) {
        outDist[nIdx] = nextDist;
        queueBuf[tail] = nIdx;
        tail += 1;
      }
    }
    // Droite
    if (c < 8 && ((vEdges[r] ?? 0) & (1 << c)) === 0) {
      const nIdx = idx + 1;
      if (outDist[nIdx] === -1) {
        outDist[nIdx] = nextDist;
        queueBuf[tail] = nIdx;
        tail += 1;
      }
    }
  }

  const pOffset = player * 2;
  const pr = board.pawns[pOffset] ?? 0;
  const pc = board.pawns[pOffset + 1] ?? 0;
  return outDist[pr * 9 + pc] ?? -1;
}

const altDistScratch = new Int16Array(81);

/**
 * Compte les couloirs de fuite / chemins alternatifs disponibles pour `player`
 * (sans allocation). Combinaison de chemins optimaux stricts et de contournements
 * immédiats à <= baseDist + 1 (borné à 6).
 */
export function countAlternativePathsFromMap(
  board: CompactBoard,
  player: PlayerId,
  distMap: Int16Array,
): number {
  const pOffset = player * 2;
  const pr = board.pawns[pOffset] ?? 0;
  const pc = board.pawns[pOffset + 1] ?? 0;
  const baseDist = distMap[pr * 9 + pc] ?? -1;
  if (baseDist < 0) return 0;
  if (baseDist === 0) return 1;

  const hEdges = board.hEdges;
  const vEdges = board.vEdges;

  let optimalExits = 0;
  let bypassExits = 0;
  let branchScore = 0;

  // Voisins immédiats du pion
  const checkNeighbor = (r: number, c: number, blocked: boolean): void => {
    if (blocked) return;
    const d = distMap[r * 9 + c] ?? -1;
    if (d < 0) return;
    if (d === baseDist - 1) {
      optimalExits += 1;
    } else if (d <= baseDist + 1) {
      bypassExits += 1;
    }
  };

  checkNeighbor(pr - 1, pc, pr <= 0 || ((hEdges[pr - 1] ?? 0) & (1 << pc)) !== 0);
  checkNeighbor(pr + 1, pc, pr >= 8 || ((hEdges[pr] ?? 0) & (1 << pc)) !== 0);
  checkNeighbor(pr, pc - 1, pc <= 0 || ((vEdges[pr] ?? 0) & (1 << (pc - 1))) !== 0);
  checkNeighbor(pr, pc + 1, pc >= 8 || ((vEdges[pr] ?? 0) & (1 << pc)) !== 0);

  // Vérifie si la première étape optimale dispose d'une bifurcation immédiate
  let curR = pr;
  let curC = pc;
  let curD = baseDist;
  for (let step = 0; step < 3 && curD > 0; step += 1) {
    let opts = 0;
    let nextR = curR;
    let nextC = curC;

    if (curR > 0 && ((hEdges[curR - 1] ?? 0) & (1 << curC)) === 0) {
      if ((distMap[(curR - 1) * 9 + curC] ?? -1) === curD - 1) {
        opts += 1;
        nextR = curR - 1;
        nextC = curC;
      }
    }
    if (curR < 8 && ((hEdges[curR] ?? 0) & (1 << curC)) === 0) {
      if ((distMap[(curR + 1) * 9 + curC] ?? -1) === curD - 1) {
        if (opts === 0 || player === 1) {
          nextR = curR + 1;
          nextC = curC;
        }
        opts += 1;
      }
    }
    if (curC > 0 && ((vEdges[curR] ?? 0) & (1 << (curC - 1))) === 0) {
      if ((distMap[curR * 9 + curC - 1] ?? -1) === curD - 1) {
        if (opts === 0) {
          nextR = curR;
          nextC = curC - 1;
        }
        opts += 1;
      }
    }
    if (curC < 8 && ((vEdges[curR] ?? 0) & (1 << curC)) === 0) {
      if ((distMap[curR * 9 + curC + 1] ?? -1) === curD - 1) {
        if (opts === 0) {
          nextR = curR;
          nextC = curC + 1;
        }
        opts += 1;
      }
    }

    if (opts >= 2) {
      branchScore += 1;
    }
    if (opts === 0) break;
    curR = nextR;
    curC = nextC;
    curD -= 1;
  }

  const total = Math.max(1, optimalExits) + Math.min(2, bypassExits) + Math.min(2, branchScore);
  return total > 6 ? 6 : total;
}

/** Compte les chemins / couloirs alternatifs disponibles pour `player`. */
export function countAlternativePaths(board: CompactBoard, player: PlayerId): number {
  const dist = bfsDistanceMap(board, player, altDistScratch);
  if (dist < 0) return 0;
  return countAlternativePathsFromMap(board, player, altDistScratch);
}

/**
 * Retourne les cellules d'un plus court chemin depuis la position actuelle du pion
 * jusqu'à sa ligne d'arrivée (inclut la case de départ et la case d'arrivée).
 */
export function getShortestPathCells(
  board: CompactBoard,
  player: PlayerId,
  existingDistMap?: Int16Array,
): CellCoord[] {
  const distMap = existingDistMap ?? altDistScratch;
  if (!existingDistMap) {
    bfsDistanceMap(board, player, distMap);
  }

  const pOffset = player * 2;
  let curR = board.pawns[pOffset] ?? 0;
  let curC = board.pawns[pOffset + 1] ?? 0;
  let curD = distMap[curR * 9 + curC] ?? -1;

  if (curD < 0) {
    return [];
  }

  const path: CellCoord[] = [{ row: curR, col: curC }];
  const hEdges = board.hEdges;
  const vEdges = board.vEdges;

  // Préfère avancer vers le but en premier (P0: haut, P1: bas)
  const dirRows = player === 0 ? [-1, 0, 0, 1] : [1, 0, 0, -1];
  const dirCols = [0, -1, 1, 0];

  while (curD > 0) {
    let found = false;
    for (let d = 0; d < 4; d += 1) {
      const dr = dirRows[d] ?? 0;
      const dc = dirCols[d] ?? 0;
      const nr = curR + dr;
      const nc = curC + dc;
      if (nr < 0 || nr > 8 || nc < 0 || nc > 8) continue;

      let blocked = false;
      if (dr === -1) blocked = ((hEdges[nr] ?? 0) & (1 << curC)) !== 0;
      else if (dr === 1) blocked = ((hEdges[curR] ?? 0) & (1 << curC)) !== 0;
      else if (dc === -1) blocked = ((vEdges[curR] ?? 0) & (1 << nc)) !== 0;
      else if (dc === 1) blocked = ((vEdges[curR] ?? 0) & (1 << curC)) !== 0;

      if (!blocked && (distMap[nr * 9 + nc] ?? -1) === curD - 1) {
        curR = nr;
        curC = nc;
        curD -= 1;
        path.push({ row: curR, col: curC });
        found = true;
        break;
      }
    }
    if (!found) break;
  }

  return path;
}
