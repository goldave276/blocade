// src/engine/coords.ts — Conversions coordonnées canoniques <-> vue (zéro import DOM)

import type {
  CellCoord,
  PlayerId,
  ViewCellCoord,
  ViewWallPlacement,
  WallPlacement,
} from '../types/game';

/** Indique si le plateau doit être retourné à 180° pour placer l'humain en bas. */
export function shouldFlipBoard(humanPlayer: PlayerId): boolean {
  return humanPlayer === 1;
}

/** Retourne la ligne d'arrivée canonique pour un joueur donné (0 pour P0, 8 pour P1). */
export function getGoalRow(player: PlayerId): number {
  return player === 0 ? 0 : 8;
}

/** Convertit une case canonique (0..8, 0..8) en coordonnée vue (brandée). */
export function canonicalToViewCell(cell: CellCoord, flip: boolean): ViewCellCoord {
  const row = flip ? 8 - cell.row : cell.row;
  const col = flip ? 8 - cell.col : cell.col;
  return { row, col } as ViewCellCoord;
}

/** Convertit une case vue (brandée) en coordonnée canonique (0..8, 0..8). */
export function viewToCanonicalCell(cell: ViewCellCoord | CellCoord, flip: boolean): CellCoord {
  const row = flip ? 8 - cell.row : cell.row;
  const col = flip ? 8 - cell.col : cell.col;
  return { row, col };
}

/**
 * Convertit un mur canonique (0..7, 0..7, 'H'|'V') en mur vue.
 * La rotation à 180° préserve l'orientation 'H' ou 'V'.
 */
export function canonicalToViewWall(wall: WallPlacement, flip: boolean): ViewWallPlacement {
  const row = flip ? 7 - wall.row : wall.row;
  const col = flip ? 7 - wall.col : wall.col;
  return { row, col, orientation: wall.orientation } as ViewWallPlacement;
}

/**
 * Convertit un mur vue en mur canonique (0..7, 0..7, 'H'|'V').
 * La rotation à 180° préserve l'orientation 'H' ou 'V'.
 */
export function viewToCanonicalWall(
  wall: ViewWallPlacement | WallPlacement,
  flip: boolean,
): WallPlacement {
  const row = flip ? 7 - wall.row : wall.row;
  const col = flip ? 7 - wall.col : wall.col;
  return { row, col, orientation: wall.orientation };
}

/** Vérifie qu'une case est dans les bornes 0..8. */
export function isCellInBounds(row: number, col: number): boolean {
  return Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row <= 8 && col >= 0 && col <= 8;
}

/** Vérifie qu'une intersection de mur est dans les bornes 0..7. */
export function isWallInBounds(row: number, col: number): boolean {
  return Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row <= 7 && col >= 0 && col <= 7;
}
