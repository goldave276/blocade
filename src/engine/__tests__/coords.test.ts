import { describe, expect, it } from 'vitest';
import {
  canonicalToViewCell,
  canonicalToViewWall,
  getGoalRow,
  isCellInBounds,
  isWallInBounds,
  shouldFlipBoard,
  viewToCanonicalCell,
  viewToCanonicalWall,
} from '../coords';
import { fromSnapshot } from '../board';
import { getAllLegalMoves } from '../rules';
import type { BoardSnapshot, CellCoord, Move, WallOrientation, WallPlacement } from '../../types/game';

function rotateCell(cell: CellCoord): CellCoord {
  return viewToCanonicalCell(canonicalToViewCell(cell, true), false);
}

function rotateWall(wall: WallPlacement): WallPlacement {
  return viewToCanonicalWall(canonicalToViewWall(wall, true), false);
}

function rotateMove(move: Move): Move {
  if (move.kind === 'pawn') {
    return { kind: 'pawn', to: rotateCell(move.to) };
  }
  return { kind: 'wall', wall: rotateWall(move.wall) };
}

function serializeMove(move: Move): string {
  if (move.kind === 'pawn') {
    return `P:${move.to.row},${move.to.col}`;
  }
  return `W:${move.wall.orientation}:${move.wall.row},${move.wall.col}`;
}

function rotateBoard180AndSwapPlayers(snapshot: BoardSnapshot): BoardSnapshot {
  return {
    pawns: [rotateCell(snapshot.pawns[1]), rotateCell(snapshot.pawns[0])],
    wallsLeft: [snapshot.wallsLeft[1], snapshot.wallsLeft[0]],
    walls: snapshot.walls.map(rotateWall),
    turn: snapshot.turn === 0 ? 1 : 0,
  };
}

describe('coords', () => {
  it('retourne shouldFlipBoard et getGoalRow selon le joueur', () => {
    expect(shouldFlipBoard(0)).toBe(false);
    expect(shouldFlipBoard(1)).toBe(true);
    expect(getGoalRow(0)).toBe(0);
    expect(getGoalRow(1)).toBe(8);
  });

  it('valide les bornes des cases (0..8) et des murs (0..7)', () => {
    expect(isCellInBounds(0, 0)).toBe(true);
    expect(isCellInBounds(8, 8)).toBe(true);
    expect(isCellInBounds(-1, 0)).toBe(false);
    expect(isCellInBounds(0, 9)).toBe(false);
    expect(isCellInBounds(1.5, 4)).toBe(false);

    expect(isWallInBounds(0, 0)).toBe(true);
    expect(isWallInBounds(7, 7)).toBe(true);
    expect(isWallInBounds(-1, 4)).toBe(false);
    expect(isWallInBounds(4, 8)).toBe(false);
    expect(isWallInBounds(2, 3.2)).toBe(false);
  });

  it('garantit une involution stricte sur les 81 cases pour flip=false et flip=true', () => {
    for (const flip of [false, true]) {
      for (let row = 0; row < 9; row += 1) {
        for (let col = 0; col < 9; col += 1) {
          const cell: CellCoord = { row, col };
          const viewCell = canonicalToViewCell(cell, flip);
          const roundTrip = viewToCanonicalCell(viewCell, flip);
          expect(roundTrip).toEqual(cell);

          if (!flip) {
            expect(viewCell).toEqual(cell);
          } else {
            expect(viewCell).toEqual({ row: 8 - row, col: 8 - col });
          }

          expect(canonicalToViewCell(viewToCanonicalCell(cell, flip), flip)).toEqual(cell);
        }
      }
    }
  });

  it('garantit une involution stricte sur les 64 intersections x 2 orientations (H/V préservée)', () => {
    const orientations: readonly WallOrientation[] = ['H', 'V'];

    for (const flip of [false, true]) {
      for (const orientation of orientations) {
        for (let row = 0; row < 8; row += 1) {
          for (let col = 0; col < 8; col += 1) {
            const wall: WallPlacement = { row, col, orientation };
            const viewWall = canonicalToViewWall(wall, flip);
            const roundTrip = viewToCanonicalWall(viewWall, flip);

            expect(roundTrip).toEqual(wall);
            expect(viewWall.orientation).toBe(orientation);

            if (!flip) {
              expect(viewWall).toEqual(wall);
            } else {
              expect(viewWall).toEqual({ row: 7 - row, col: 7 - col, orientation });
            }

            expect(canonicalToViewWall(viewToCanonicalWall(wall, flip), flip)).toEqual(wall);
          }
        }
      }
    }
  });

  it('préserve exactement l’ensemble des coups légaux sous rotation 180° et échange des joueurs', () => {
    const positions: readonly BoardSnapshot[] = [
      // Position initiale asymétrique après quelques coups
      {
        pawns: [
          { row: 6, col: 4 },
          { row: 2, col: 3 },
        ],
        wallsLeft: [8, 9],
        walls: [
          { row: 2, col: 2, orientation: 'H' },
          { row: 4, col: 5, orientation: 'V' },
          { row: 5, col: 3, orientation: 'H' },
        ],
        turn: 0,
      },
      // Position avec face-à-face pour saut droit / diagonal et quasi-enfermement
      {
        pawns: [
          { row: 4, col: 4 },
          { row: 3, col: 4 },
        ],
        wallsLeft: [3, 5],
        walls: [
          { row: 2, col: 4, orientation: 'H' },
          { row: 3, col: 3, orientation: 'V' },
          { row: 5, col: 0, orientation: 'H' },
          { row: 5, col: 2, orientation: 'H' },
          { row: 5, col: 4, orientation: 'H' },
        ],
        turn: 0,
      },
      // Position avec pion au bord et mur à 0 mur restant pour un joueur
      {
        pawns: [
          { row: 1, col: 0 },
          { row: 0, col: 0 },
        ],
        wallsLeft: [0, 2],
        walls: [
          { row: 0, col: 0, orientation: 'V' },
          { row: 1, col: 1, orientation: 'H' },
        ],
        turn: 0,
      },
    ];

    for (const snapshot of positions) {
      const board = fromSnapshot(snapshot);
      const rotatedSnapshot = rotateBoard180AndSwapPlayers(snapshot);
      const rotatedBoard = fromSnapshot(rotatedSnapshot);

      const originalMoves = getAllLegalMoves(board).map(serializeMove).sort();
      const rotatedConvertedBack = getAllLegalMoves(rotatedBoard)
        .map(rotateMove)
        .map(serializeMove)
        .sort();

      expect(rotatedConvertedBack).toEqual(originalMoves);
    }
  });
});
