import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BUILTIN_PUZZLES,
  checkPuzzleSolution,
  createMistakePuzzleFromReview,
} from '../puzzles';
import { fromSnapshot } from '../board';
import { isCellInBounds } from '../coords';
import { hasPathToGoal } from '../pathfinding';
import { checkWallGeometry, isTerminal, validateMove } from '../rules';
import {
  clearMistakePuzzles,
  deleteMistakePuzzle,
  loadMistakePuzzles,
  loadSettings,
  markPuzzleSolved,
  MISTAKE_PUZZLES_STORAGE_KEY,
  saveMistakePuzzles,
  saveSettings,
  SETTINGS_STORAGE_KEY,
  upsertMistakePuzzlesFromReview,
} from '../../lib/storage';
import type {
  GameConfig,
  GameReviewReport,
  MistakePuzzle,
  Move,
  MoveQuality,
  ReviewedMove,
} from '../../types/game';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length(): number {
      return store.size;
    },
    clear(): void {
      store.clear();
    },
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    key(index: number): string | null {
      const keys = Array.from(store.keys());
      return keys[index] ?? null;
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
  };
}

function makeReviewedMove(
  ply: number,
  quality: MoveQuality,
  pawnRow: number,
  evalLoss: number,
): ReviewedMove {
  const snapshotBefore = {
    pawns: [
      { row: pawnRow, col: 4 },
      { row: 1, col: 4 },
    ] as const,
    wallsLeft: [8, 8] as const,
    walls: [],
    turn: 0 as const,
  };
  const playedMove: Move = { kind: 'pawn', to: { row: Math.min(8, pawnRow + 1), col: 4 } };
  const bestMove: Move = { kind: 'pawn', to: { row: Math.max(0, pawnRow - 1), col: 4 } };

  return {
    ply,
    player: 0,
    playedMove,
    bestMove,
    snapshotBefore,
    evalBefore: 1.5,
    evalAfterPlayed: 1.5 - evalLoss,
    evalLoss,
    advantageForHuman: 1.5 - evalLoss,
    quality,
    accuracy: 40,
    explanationFr: 'Explication de test.',
    metricsPlayed: {
      myDist: pawnRow + 1,
      oppDist: 7,
      myWallsLeft: 8,
      oppWallsLeft: 8,
      oppAltPaths: 3,
      jumpOpportunity: false,
    },
    metricsBest: {
      myDist: Math.max(0, pawnRow - 1),
      oppDist: 7,
      myWallsLeft: 8,
      oppWallsLeft: 8,
      oppAltPaths: 3,
      jumpOpportunity: false,
    },
  };
}

function makeSampleMistakePuzzle(index: number, overrides?: Partial<MistakePuzzle>): MistakePuzzle {
  return {
    id: `puzzle-${index}`,
    schemaVersion: 1,
    createdAtMs: 1_000_000 + index * 100,
    gameId: `game-${index}`,
    ply: index,
    signature: `sig-unique-${index}`,
    quality: 'mistake',
    evalLoss: 1.4,
    snapshot: {
      pawns: [
        { row: Math.min(8, (index % 7) + 1), col: 4 },
        { row: 0, col: index % 9 },
      ],
      wallsLeft: [8, 8],
      walls: [],
      turn: 0,
    },
    playerToMove: 0,
    blunderMove: { kind: 'pawn', to: { row: 8, col: 4 } },
    bestMove: { kind: 'pawn', to: { row: 6, col: 4 } },
    explanationFr: 'Test puzzle',
    solvedCount: 0,
    lastAttemptAtMs: null,
    source: 'personal',
    ...overrides,
  };
}

describe('puzzles', () => {
  it('garantit que les 5 puzzles BUILTIN_PUZZLES sont strictement légaux et cohérents', () => {
    expect(BUILTIN_PUZZLES).toHaveLength(5);

    for (const puzzle of BUILTIN_PUZZLES) {
      const { snapshot } = puzzle;
      const p0 = snapshot.pawns[0];
      const p1 = snapshot.pawns[1];

      // Pions dans les bornes et non superposés
      expect(isCellInBounds(p0.row, p0.col)).toBe(true);
      expect(isCellInBounds(p1.row, p1.col)).toBe(true);
      expect(p0.row === p1.row && p0.col === p1.col).toBe(false);
      expect(snapshot.turn).toBe(puzzle.playerToMove);

      // Reconstruit progressivement pour vérifier l'absence de murs superposés/croisés/chevauchants
      const incremental = fromSnapshot({
        pawns: snapshot.pawns,
        wallsLeft: snapshot.wallsLeft,
        walls: [],
        turn: snapshot.turn,
      });
      for (const wall of snapshot.walls) {
        expect(checkWallGeometry(incremental, wall).legal).toBe(true);
        const withWall = fromSnapshot({
          ...snapshot,
          walls: [
            ...snapshot.walls.slice(0, snapshot.walls.indexOf(wall) + 1),
          ],
        });
        incremental.walls.set(withWall.walls);
        incremental.hEdges.set(withWall.hEdges);
        incremental.vEdges.set(withWall.vEdges);
      }

      const board = fromSnapshot(snapshot);
      expect(isTerminal(board)).toBe(false);
      expect(hasPathToGoal(board, 0)).toBe(true);
      expect(hasPathToGoal(board, 1)).toBe(true);

      // bestMove et tous les acceptedMoves sont légaux et acceptés
      expect(validateMove(board, puzzle.bestMove).legal).toBe(true);
      expect(checkPuzzleSolution(puzzle, puzzle.bestMove)).toBe(true);

      expect(puzzle.acceptedMoves.length).toBeGreaterThan(0);
      for (const accepted of puzzle.acceptedMoves) {
        expect(validateMove(board, accepted).legal).toBe(true);
        expect(checkPuzzleSolution(puzzle, accepted)).toBe(true);
      }

      // Un mauvais coup est rejeté
      const wrongMove: Move =
        puzzle.bestMove.kind === 'pawn' && puzzle.bestMove.to.row === 0 && puzzle.bestMove.to.col === 4
          ? { kind: 'pawn', to: { row: 2, col: 3 } }
          : { kind: 'pawn', to: { row: 8, col: 8 } };
      expect(checkPuzzleSolution(puzzle, wrongMove)).toBe(false);
    }
  });

  it('filtre createMistakePuzzleFromReview selon la qualité du coup', () => {
    const ignoredQualities: readonly MoveQuality[] = ['best', 'good', 'inaccuracy'];
    for (const q of ignoredQualities) {
      expect(createMistakePuzzleFromReview('g1', makeReviewedMove(0, q, 6, 0.3))).toBeNull();
    }

    const mistake = createMistakePuzzleFromReview('g1', makeReviewedMove(2, 'mistake', 6, 1.5));
    expect(mistake).not.toBeNull();
    expect(mistake?.quality).toBe('mistake');
    expect(mistake?.source).toBe('personal');
    expect(mistake?.schemaVersion).toBe(1);
    expect(mistake?.signature.length).toBeGreaterThan(0);
    expect(checkPuzzleSolution(mistake!, mistake!.bestMove)).toBe(true);
    expect(checkPuzzleSolution(mistake!, mistake!.blunderMove)).toBe(false);

    const blunder = createMistakePuzzleFromReview('g1', makeReviewedMove(4, 'blunder', 5, 2.8));
    expect(blunder).not.toBeNull();
    expect(blunder?.quality).toBe('blunder');
  });
});

describe('storage (localStorage en mémoire)', () => {
  let memoryStorage: Storage;

  beforeEach(() => {
    memoryStorage = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: memoryStorage });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('gère le JSON corrompu et les entrées invalides sans lever d’exception', () => {
    memoryStorage.setItem(MISTAKE_PUZZLES_STORAGE_KEY, '{invalid json');
    expect(loadMistakePuzzles()).toEqual([]);

    memoryStorage.setItem(MISTAKE_PUZZLES_STORAGE_KEY, JSON.stringify({ not: 'an-array' }));
    expect(loadMistakePuzzles()).toEqual([]);

    const valid = makeSampleMistakePuzzle(1);
    memoryStorage.setItem(
      MISTAKE_PUZZLES_STORAGE_KEY,
      JSON.stringify([valid, { id: 'broken', schemaVersion: 99 }, null, 42]),
    );
    expect(loadMistakePuzzles()).toEqual([valid]);
  });

  it('déduplique par signature et applique le plafond LRU de 50 entrées', () => {
    const p1Old = makeSampleMistakePuzzle(1, {
      id: 'old-id',
      signature: 'dup-sig',
      createdAtMs: 1000,
    });
    const p1New = makeSampleMistakePuzzle(2, {
      id: 'new-id',
      signature: 'dup-sig',
      createdAtMs: 2000,
    });

    expect(saveMistakePuzzles([p1Old, p1New])).toBe(true);
    const deduped = loadMistakePuzzles();
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.id).toBe('new-id');

    // Insertion de 55 puzzles distincts -> plafond strict à 50 les plus récents
    const batch: MistakePuzzle[] = [];
    for (let i = 0; i < 55; i += 1) {
      batch.push(makeSampleMistakePuzzle(i, { createdAtMs: 10_000 + i }));
    }
    saveMistakePuzzles(batch);
    const loaded = loadMistakePuzzles();
    expect(loaded).toHaveLength(50);
    // Les 5 plus anciens (0..4) doivent être évincés
    expect(loaded.some((p) => p.id === 'puzzle-0')).toBe(false);
    expect(loaded.some((p) => p.id === 'puzzle-4')).toBe(false);
    expect(loaded.some((p) => p.id === 'puzzle-54')).toBe(true);
    expect(loaded.some((p) => p.id === 'puzzle-5')).toBe(true);
  });

  it('gère markPuzzleSolved, deleteMistakePuzzle, clearMistakePuzzles et upsertMistakePuzzlesFromReview', () => {
    const reviewMove = makeReviewedMove(4, 'blunder', 5, 2.5);
    const report: GameReviewReport = {
      gameId: 'g-review-1',
      humanPlayer: 0,
      botProfile: 'strategist',
      botLevel: 'intermediate',
      generatedAtMs: 1_700_000_000_000,
      summary: {
        totalHumanMoves: 2,
        accuracy: 65,
        counts: { best: 1, good: 0, inaccuracy: 0, mistake: 0, blunder: 1 },
      },
      moves: [makeReviewedMove(0, 'best', 7, 0), reviewMove],
      evalCurve: [],
    };

    const upserted = upsertMistakePuzzlesFromReview(report);
    expect(upserted).toHaveLength(1);
    const createdId = upserted[0]?.id ?? '';
    expect(createdId).toBe('mistake-g-review-1-p4');

    const solved = markPuzzleSolved(createdId);
    expect(solved[0]?.solvedCount).toBe(1);
    expect(solved[0]?.lastAttemptAtMs).not.toBeNull();

    // Un nouvel upsert sur la même position conserve solvedCount et id
    const reupserted = upsertMistakePuzzlesFromReview({ ...report, gameId: 'g-review-2' });
    expect(reupserted).toHaveLength(1);
    expect(reupserted[0]?.id).toBe(createdId);
    expect(reupserted[0]?.solvedCount).toBe(1);

    const extra = makeSampleMistakePuzzle(99);
    saveMistakePuzzles([...reupserted, extra]);
    expect(loadMistakePuzzles()).toHaveLength(2);

    const afterDelete = deleteMistakePuzzle(extra.id);
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0]?.id).toBe(createdId);

    clearMistakePuzzles();
    expect(loadMistakePuzzles()).toEqual([]);
  });

  it('charge et sauvegarde les réglages utilisateur avec validation stricte', () => {
    expect(loadSettings()).toBeNull();

    memoryStorage.setItem(SETTINGS_STORAGE_KEY, 'not-json');
    expect(loadSettings()).toBeNull();

    memoryStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({
        humanPlayer: 0,
        botProfile: 'invalid-profile',
        botLevel: 'master',
        clock: { type: 'unlimited' },
      }),
    );
    expect(loadSettings()).toBeNull();

    const validConfig: GameConfig = {
      humanPlayer: 1,
      botProfile: 'blocker',
      botLevel: 'master',
      clock: { type: 'bank', initialMs: 180_000 },
    };
    expect(saveSettings(validConfig)).toBe(true);
    expect(loadSettings()).toEqual(validConfig);
  });
});
