import { describe, expect, it } from 'vitest';
import {
  clearTranspositionTable,
  createTranspositionTable,
  evaluateBoard,
  findBestMove,
  WIN_SCORE,
} from '../ai';
import { createInitialBoard, fromSnapshot, toSnapshot } from '../board';
import { validateMove } from '../rules';
import type { BotLevel, BotProfile, BoardSnapshot } from '../../types/game';

const PROFILES: readonly BotProfile[] = ['rusher', 'blocker', 'strategist'];
const LEVELS: readonly BotLevel[] = ['beginner', 'intermediate', 'master'];

describe('ai', () => {
  it('respecte l’antisymétrie evaluateBoard(b, 0, p) === -evaluateBoard(b, 1, p)', () => {
    const snapshots: readonly BoardSnapshot[] = [
      toSnapshot(createInitialBoard()),
      {
        pawns: [
          { row: 5, col: 4 },
          { row: 2, col: 3 },
        ],
        wallsLeft: [7, 6],
        walls: [
          { row: 3, col: 3, orientation: 'H' },
          { row: 4, col: 5, orientation: 'V' },
        ],
        turn: 0,
      },
      {
        pawns: [
          { row: 5, col: 4 },
          { row: 2, col: 3 },
        ],
        wallsLeft: [7, 6],
        walls: [
          { row: 3, col: 3, orientation: 'H' },
          { row: 4, col: 5, orientation: 'V' },
        ],
        turn: 1,
      },
      // Position terminale (P0 vainqueur)
      {
        pawns: [
          { row: 0, col: 4 },
          { row: 3, col: 4 },
        ],
        wallsLeft: [4, 5],
        walls: [],
        turn: 1,
      },
    ];

    for (const snap of snapshots) {
      const board = fromSnapshot(snap);
      for (const profile of PROFILES) {
        const eval0 = evaluateBoard(board, 0, profile);
        const eval1 = evaluateBoard(board, 1, profile);
        expect(eval0).toBeCloseTo(-eval1, 12);
        expect(Math.abs(eval0 + eval1)).toBeLessThan(1e-12);
      }
    }

    // Sur position symétrique équilibrée, l'antisymétrie stricte === est exacte
    const symBoard = createInitialBoard();
    for (const profile of PROFILES) {
      expect(evaluateBoard(symBoard, 0, profile) === -evaluateBoard(symBoard, 1, profile)).toBe(true);
    }
  });

  it('retourne toujours un coup strictement légal sur des positions variées (début, milieu, fin)', () => {
    const positions: readonly BoardSnapshot[] = [
      // Initiale
      toSnapshot(createInitialBoard()),
      // Milieu de partie chargée en murs
      {
        pawns: [
          { row: 5, col: 4 },
          { row: 3, col: 4 },
        ],
        wallsLeft: [4, 3],
        walls: [
          { row: 2, col: 2, orientation: 'H' },
          { row: 2, col: 4, orientation: 'H' },
          { row: 4, col: 1, orientation: 'V' },
          { row: 4, col: 6, orientation: 'V' },
          { row: 6, col: 3, orientation: 'H' },
          { row: 5, col: 5, orientation: 'V' },
        ],
        turn: 1,
      },
      // Fin de partie sans murs restants
      {
        pawns: [
          { row: 2, col: 6 },
          { row: 6, col: 2 },
        ],
        wallsLeft: [0, 0],
        walls: [
          { row: 1, col: 4, orientation: 'H' },
          { row: 6, col: 1, orientation: 'H' },
        ],
        turn: 0,
      },
    ];

    for (const snap of positions) {
      for (const level of LEVELS) {
        const board = fromSnapshot(snap);
        const snapBefore = toSnapshot(board);
        const result = findBestMove(board, {
          profile: 'strategist',
          level,
          seed: 42,
        });

        expect(validateMove(board, result.bestMove).legal).toBe(true);
        // Vérifie que la recherche n'a pas muté l'état du plateau
        expect(toSnapshot(board)).toEqual(snapBefore);
        expect(result.metrics.elapsedMs).toBeLessThan(1500);
      }
    }
  });

  it('est déterministe pour intermediate, master et beginner avec seed', () => {
    const snap: BoardSnapshot = {
      pawns: [
        { row: 6, col: 4 },
        { row: 2, col: 4 },
      ],
      wallsLeft: [8, 8],
      walls: [{ row: 4, col: 3, orientation: 'H' }],
      turn: 0,
    };

    for (const level of ['intermediate', 'master'] as const) {
      const tt1 = createTranspositionTable(1 << 12);
      const tt2 = createTranspositionTable(1 << 12);
      const r1 = findBestMove(
        fromSnapshot(snap),
        { profile: 'strategist', level, maxDepth: 2, timeBudgetMs: 1000 },
        tt1,
        Number.POSITIVE_INFINITY,
      );
      const r2 = findBestMove(
        fromSnapshot(snap),
        { profile: 'strategist', level, maxDepth: 2, timeBudgetMs: 1000 },
        tt2,
        Number.POSITIVE_INFINITY,
      );
      expect(r1.bestMove).toEqual(r2.bestMove);
      expect(r1.score).toBe(r2.score);
      clearTranspositionTable(tt1);
    }

    const b1 = findBestMove(fromSnapshot(snap), {
      profile: 'strategist',
      level: 'beginner',
      maxDepth: 2,
      timeBudgetMs: 1000,
      seed: 123456,
    });
    const b2 = findBestMove(fromSnapshot(snap), {
      profile: 'strategist',
      level: 'beginner',
      maxDepth: 2,
      timeBudgetMs: 1000,
      seed: 123456,
    });
    expect(b1.bestMove).toEqual(b2.bestMove);
    expect(b1.score).toBe(b2.score);
  });

  it('trouve immédiatement le saut gagnant en 1 coup pour tous les niveaux', () => {
    // P0 en (2,4), P1 en (1,4) -> saut droit gagnant en (0,4)
    const snapP0: BoardSnapshot = {
      pawns: [
        { row: 2, col: 4 },
        { row: 1, col: 4 },
      ],
      wallsLeft: [5, 5],
      walls: [],
      turn: 0,
    };

    for (const level of LEVELS) {
      const board = fromSnapshot(snapP0);
      const result = findBestMove(board, {
        profile: 'strategist',
        level,
        seed: 7,
      });
      expect(result.bestMove).toEqual({ kind: 'pawn', to: { row: 0, col: 4 } });
      expect(result.score).toBe(WIN_SCORE - 1);
      expect(result.metrics.elapsedMs).toBeLessThan(1500);
    }
  });
});
