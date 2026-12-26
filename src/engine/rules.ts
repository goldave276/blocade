// src/engine/rules.ts — Règles légales complètes (sauts, diagonales, validation murs)

import type {
  CellCoord,
  Move,
  MoveValidationResult,
  PlayerId,
  WallPlacement,
} from '../types/game';
import {
  applyMove,
  isEdgeBlocked,
  undoMove,
  type CompactBoard,
} from './board';
import { getGoalRow, isCellInBounds, isWallInBounds } from './coords';
import { hasPathToGoal } from './pathfinding';

const DIRS: readonly (readonly [number, number])[] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

/** Retourne le vainqueur si un pion a atteint sa ligne d'arrivée, sinon null. */
export function getWinner(board: CompactBoard): PlayerId | null {
  if ((board.pawns[0] ?? 8) === getGoalRow(0)) return 0;
  if ((board.pawns[2] ?? 0) === getGoalRow(1)) return 1;
  return null;
}

/** Indique si la partie est terminée. */
export function isTerminal(board: CompactBoard): boolean {
  return getWinner(board) !== null;
}

/**
 * Retourne toutes les cases légales pour le déplacement du pion (1 case orthogonale,
 * saut droit par-dessus l'adversaire, ou sauts diagonaux si l'arrière est bloqué).
 */
export function getLegalPawnMoves(
  board: CompactBoard,
  player: PlayerId = board.turn,
): CellCoord[] {
  const opp: PlayerId = player === 0 ? 1 : 0;
  const pOffset = player * 2;
  const oOffset = opp * 2;
  const r = board.pawns[pOffset] ?? 0;
  const c = board.pawns[pOffset + 1] ?? 0;
  const or = board.pawns[oOffset] ?? 0;
  const oc = board.pawns[oOffset + 1] ?? 0;

  const moves: CellCoord[] = [];

  for (const dir of DIRS) {
    const dr = dir[0];
    const dc = dir[1];
    const nr = r + dr;
    const nc = c + dc;

    if (!isCellInBounds(nr, nc) || isEdgeBlocked(board, r, c, nr, nc)) {
      continue;
    }

    if (nr !== or || nc !== oc) {
      moves.push({ row: nr, col: nc });
      continue;
    }

    // L'adversaire est sur la case adjacente : tenter le saut droit
    const jr = nr + dr;
    const jc = nc + dc;
    if (isCellInBounds(jr, jc) && !isEdgeBlocked(board, nr, nc, jr, jc)) {
      moves.push({ row: jr, col: jc });
    } else {
      // Arrière bloqué (bord ou mur) : sauts diagonaux latéraux autorisés si pas de mur latéral
      const perp1R = nr - dc;
      const perp1C = nc + dr;
      if (isCellInBounds(perp1R, perp1C) && !isEdgeBlocked(board, nr, nc, perp1R, perp1C)) {
        moves.push({ row: perp1R, col: perp1C });
      }
      const perp2R = nr + dc;
      const perp2C = nc - dr;
      if (isCellInBounds(perp2R, perp2C) && !isEdgeBlocked(board, nr, nc, perp2R, perp2C)) {
        moves.push({ row: perp2R, col: perp2C });
      }
    }
  }

  return moves;
}

/**
 * Vérification structurelle rapide (sans test BFS d'enfermement).
 * Utile pour filtrer les candidats de murs avant le test coûteux de chemin.
 */
export function checkWallGeometry(
  board: CompactBoard,
  wall: WallPlacement,
): MoveValidationResult {
  if (!isWallInBounds(wall.row, wall.col)) {
    return {
      legal: false,
      reason: 'OUT_OF_BOUNDS',
      messageFr: 'Ce mur dépasse les limites du plateau.',
    };
  }

  const r = wall.row;
  const c = wall.col;
  const idx = (r << 3) | c;
  const current = board.walls[idx] ?? 0;
  const code = wall.orientation === 'H' ? 1 : 2;

  if (current === code) {
    return {
      legal: false,
      reason: 'WALL_OCCUPIED',
      messageFr: 'Un mur est déjà posé à cet endroit.',
    };
  }
  if (current !== 0) {
    return {
      legal: false,
      reason: 'WALL_CROSSES',
      messageFr: 'Un mur ne peut pas en croiser un autre.',
    };
  }

  if (wall.orientation === 'H') {
    if (c > 0 && (board.walls[idx - 1] ?? 0) === 1) {
      return {
        legal: false,
        reason: 'WALL_OVERLAPS',
        messageFr: 'Ce mur chevauche un mur horizontal voisin.',
      };
    }
    if (c < 7 && (board.walls[idx + 1] ?? 0) === 1) {
      return {
        legal: false,
        reason: 'WALL_OVERLAPS',
        messageFr: 'Ce mur chevauche un mur horizontal voisin.',
      };
    }
  } else {
    if (r > 0 && (board.walls[idx - 8] ?? 0) === 2) {
      return {
        legal: false,
        reason: 'WALL_OVERLAPS',
        messageFr: 'Ce mur chevauche un mur vertical voisin.',
      };
    }
    if (r < 7 && (board.walls[idx + 8] ?? 0) === 2) {
      return {
        legal: false,
        reason: 'WALL_OVERLAPS',
        messageFr: 'Ce mur chevauche un mur vertical voisin.',
      };
    }
  }

  return { legal: true };
}

/** Valide intégralement la pose d'un mur (tour, stock, géométrie et non-enfermement). */
export function validateWallPlacement(
  board: CompactBoard,
  wall: WallPlacement,
): MoveValidationResult {
  if (isTerminal(board)) {
    return {
      legal: false,
      reason: 'GAME_OVER',
      messageFr: 'La partie est déjà terminée.',
    };
  }

  const left = board.wallsLeft[board.turn] ?? 0;
  if (left <= 0) {
    return {
      legal: false,
      reason: 'NO_WALLS_LEFT',
      messageFr: 'Vous n’avez plus de murs disponibles.',
    };
  }

  const geom = checkWallGeometry(board, wall);
  if (!geom.legal) {
    return geom;
  }

  const move: Move = { kind: 'wall', wall };
  applyMove(board, move);
  const p0Ok = hasPathToGoal(board, 0);
  const p1Ok = p0Ok ? hasPathToGoal(board, 1) : true;
  undoMove(board, move);

  if (!p0Ok) {
    return {
      legal: false,
      reason: 'TRAPS_P1',
      messageFr: 'Interdit : ce mur enferme complètement le Joueur 1.',
    };
  }
  if (!p1Ok) {
    return {
      legal: false,
      reason: 'TRAPS_P2',
      messageFr: 'Interdit : ce mur enferme complètement le Joueur 2.',
    };
  }

  return { legal: true };
}

/** Valide un coup quelconque (pion ou mur) pour le joueur au trait. */
export function validateMove(board: CompactBoard, move: Move): MoveValidationResult {
  if (isTerminal(board)) {
    return {
      legal: false,
      reason: 'GAME_OVER',
      messageFr: 'La partie est déjà terminée.',
    };
  }

  if (move.kind === 'wall') {
    return validateWallPlacement(board, move.wall);
  }

  if (!isCellInBounds(move.to.row, move.to.col)) {
    return {
      legal: false,
      reason: 'OUT_OF_BOUNDS',
      messageFr: 'Cette case est hors du plateau.',
    };
  }

  const legalCells = getLegalPawnMoves(board, board.turn);
  const found = legalCells.some(
    (cell) => cell.row === move.to.row && cell.col === move.to.col,
  );
  if (!found) {
    return {
      legal: false,
      reason: 'INVALID_PAWN_STEP',
      messageFr: 'Déplacement invalide : avancez d’une case libre ou sautez le pion adverse.',
    };
  }

  return { legal: true };
}

/** Génère l'ensemble de tous les coups légaux du joueur au trait. */
export function getAllLegalMoves(board: CompactBoard): Move[] {
  if (isTerminal(board)) {
    return [];
  }

  const moves: Move[] = getLegalPawnMoves(board, board.turn).map((to) => ({
    kind: 'pawn',
    to,
  }));

  if ((board.wallsLeft[board.turn] ?? 0) > 0) {
    for (let r = 0; r < 8; r += 1) {
      for (let c = 0; c < 8; c += 1) {
        const hWall: WallPlacement = { row: r, col: c, orientation: 'H' };
        if (validateWallPlacement(board, hWall).legal) {
          moves.push({ kind: 'wall', wall: hWall });
        }
        const vWall: WallPlacement = { row: r, col: c, orientation: 'V' };
        if (validateWallPlacement(board, vWall).legal) {
          moves.push({ kind: 'wall', wall: vWall });
        }
      }
    }
  }

  return moves;
}

/** Vérifie rapidement si le joueur actif a une opportunité de saut (distance Manhattan === 2 ou diagonale). */
export function hasJumpOpportunity(board: CompactBoard, player: PlayerId = board.turn): boolean {
  const pOffset = player * 2;
  const pr = board.pawns[pOffset] ?? 0;
  const pc = board.pawns[pOffset + 1] ?? 0;
  const legal = getLegalPawnMoves(board, player);
  for (const m of legal) {
    const manhattan = Math.abs(m.row - pr) + Math.abs(m.col - pc);
    if (manhattan === 2) {
      return true;
    }
  }
  return false;
}
