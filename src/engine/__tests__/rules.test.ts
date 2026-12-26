import { describe, expect, it } from 'vitest';
import {
  applyMove,
  computeBoardSignature,
  createInitialBoard,
  decodeMove,
  encodeMove,
  fromSnapshot,
  toSnapshot,
  undoMove,
} from '../board';
import {
  getAllLegalMoves,
  getLegalPawnMoves,
  getWinner,
  hasJumpOpportunity,
  isTerminal,
  validateMove,
  validateWallPlacement,
} from '../rules';
import type { Move, WallPlacement } from '../../types/game';

describe('rules & board', () => {
  it('initialise correctement le plateau standard', () => {
    const board = createInitialBoard();
    const snap = toSnapshot(board);

    expect(snap.pawns).toEqual([
      { row: 8, col: 4 },
      { row: 0, col: 4 },
    ]);
    expect(snap.wallsLeft).toEqual([10, 10]);
    expect(snap.walls).toEqual([]);
    expect(snap.turn).toBe(0);
    expect(getWinner(board)).toBeNull();
    expect(isTerminal(board)).toBe(false);
  });

  it('maintient une symétrie stricte applyMove/undoMove sur plateau, Zobrist (hashLo, hashHi) et signature', () => {
    const board = createInitialBoard();
    const initialSnap = toSnapshot(board);
    const initialHashLo = board.hashLo;
    const initialHashHi = board.hashHi;
    const initialSig = computeBoardSignature(board);

    const sequence: readonly Move[] = [
      { kind: 'pawn', to: { row: 7, col: 4 } },
      { kind: 'wall', wall: { row: 5, col: 3, orientation: 'H' } },
      { kind: 'pawn', to: { row: 6, col: 4 } },
      { kind: 'wall', wall: { row: 3, col: 4, orientation: 'V' } },
    ];

    const undoStack: { move: Move; prevPawn: number; snapBefore: ReturnType<typeof toSnapshot>; hashLo: number; hashHi: number; sig: string }[] = [];

    for (const move of sequence) {
      const encoded = encodeMove(move);
      expect(decodeMove(encoded)).toEqual(move);

      undoStack.push({
        move,
        prevPawn: -1,
        snapBefore: toSnapshot(board),
        hashLo: board.hashLo,
        hashHi: board.hashHi,
        sig: computeBoardSignature(board),
      });

      const prevPawn = applyMove(board, move);
      const last = undoStack[undoStack.length - 1];
      if (last) {
        last.prevPawn = prevPawn;
      }

      // Vérifie que la reconstruction depuis snapshot donne exactement les mêmes hash Zobrist
      const rebuilt = fromSnapshot(toSnapshot(board));
      expect(board.hashLo).toBe(rebuilt.hashLo);
      expect(board.hashHi).toBe(rebuilt.hashHi);
      expect(computeBoardSignature(board)).toBe(computeBoardSignature(rebuilt));
    }

    for (let i = undoStack.length - 1; i >= 0; i -= 1) {
      const entry = undoStack[i];
      if (!entry) continue;
      undoMove(board, entry.move, entry.prevPawn);
      expect(toSnapshot(board)).toEqual(entry.snapBefore);
      expect(board.hashLo).toBe(entry.hashLo);
      expect(board.hashHi).toBe(entry.hashHi);
      expect(computeBoardSignature(board)).toBe(entry.sig);
    }

    expect(toSnapshot(board)).toEqual(initialSnap);
    expect(board.hashLo).toBe(initialHashLo);
    expect(board.hashHi).toBe(initialHashHi);
    expect(computeBoardSignature(board)).toBe(initialSig);
  });

  it('gère les déplacements orthogonaux et le blocage par murs H et V', () => {
    const board = fromSnapshot({
      pawns: [
        { row: 4, col: 4 },
        { row: 0, col: 4 },
      ],
      wallsLeft: [10, 10],
      walls: [
        { row: 3, col: 4, orientation: 'H' }, // bloque haut (3,4)
        { row: 4, col: 3, orientation: 'V' }, // bloque gauche (4,3)
      ],
      turn: 0,
    });

    const legal = getLegalPawnMoves(board, 0);
    expect(legal).toHaveLength(2);
    expect(legal).toContainEqual({ row: 5, col: 4 });
    expect(legal).toContainEqual({ row: 4, col: 5 });
    expect(legal).not.toContainEqual({ row: 3, col: 4 });
    expect(legal).not.toContainEqual({ row: 4, col: 3 });

    expect(validateMove(board, { kind: 'pawn', to: { row: 3, col: 4 } }).legal).toBe(false);
    expect(validateMove(board, { kind: 'pawn', to: { row: 4, col: 3 } }).legal).toBe(false);
  });

  it('autorise le saut droit par-dessus l’adversaire quand la case derrière est libre', () => {
    const board = fromSnapshot({
      pawns: [
        { row: 5, col: 4 },
        { row: 4, col: 4 },
      ],
      wallsLeft: [10, 10],
      walls: [],
      turn: 0,
    });

    const legal = getLegalPawnMoves(board, 0);
    expect(legal).toContainEqual({ row: 3, col: 4 });
    expect(legal).toContainEqual({ row: 6, col: 4 });
    expect(legal).toContainEqual({ row: 5, col: 3 });
    expect(legal).toContainEqual({ row: 5, col: 5 });
    expect(legal).not.toContainEqual({ row: 4, col: 4 });
    expect(hasJumpOpportunity(board, 0)).toBe(true);
  });

  it('autorise les sauts diagonaux gauche et droit quand un mur est derrière l’adversaire', () => {
    const board = fromSnapshot({
      pawns: [
        { row: 5, col: 4 },
        { row: 4, col: 4 },
      ],
      wallsLeft: [10, 10],
      walls: [{ row: 3, col: 4, orientation: 'H' }], // mur derrière (4,4) entre (3,4) et (4,4)
      turn: 0,
    });

    const legal = getLegalPawnMoves(board, 0);
    expect(legal).not.toContainEqual({ row: 3, col: 4 });
    expect(legal).toContainEqual({ row: 4, col: 3 });
    expect(legal).toContainEqual({ row: 4, col: 5 });
    expect(hasJumpOpportunity(board, 0)).toBe(true);
  });

  it('autorise les sauts diagonaux gauche et droit quand l’adversaire est au bord du plateau', () => {
    const board = fromSnapshot({
      pawns: [
        { row: 1, col: 4 },
        { row: 0, col: 4 },
      ],
      wallsLeft: [10, 10],
      walls: [],
      turn: 0,
    });

    const legal = getLegalPawnMoves(board, 0);
    expect(legal).toContainEqual({ row: 0, col: 3 });
    expect(legal).toContainEqual({ row: 0, col: 5 });
    expect(legal).toContainEqual({ row: 2, col: 4 });
    expect(legal).toContainEqual({ row: 1, col: 3 });
    expect(legal).toContainEqual({ row: 1, col: 5 });
    expect(hasJumpOpportunity(board, 0)).toBe(true);
  });

  it('rejette un saut diagonal si un mur latéral bloque entre l’adversaire et la case diagonale', () => {
    const board = fromSnapshot({
      pawns: [
        { row: 5, col: 4 },
        { row: 4, col: 4 },
      ],
      wallsLeft: [10, 10],
      walls: [
        { row: 3, col: 4, orientation: 'H' }, // bloque le saut droit (3,4)
        { row: 4, col: 3, orientation: 'V' }, // bloque la diagonale gauche (4,4) <-> (4,3)
      ],
      turn: 0,
    });

    const legal = getLegalPawnMoves(board, 0);
    expect(legal).not.toContainEqual({ row: 3, col: 4 });
    expect(legal).not.toContainEqual({ row: 4, col: 3 });
    expect(legal).toContainEqual({ row: 4, col: 5 });
  });

  it('rejette les coups de pion invalides et hors plateau', () => {
    const board = createInitialBoard();

    const oob = validateMove(board, { kind: 'pawn', to: { row: 9, col: 4 } });
    expect(oob.legal).toBe(false);
    if (!oob.legal) {
      expect(oob.reason).toBe('OUT_OF_BOUNDS');
    }

    const far = validateMove(board, { kind: 'pawn', to: { row: 6, col: 4 } });
    expect(far.legal).toBe(false);
    if (!far.legal) {
      expect(far.reason).toBe('INVALID_PAWN_STEP');
    }
  });

  it('valide toutes les règles de pose de murs (bornes, stock, partie finie, collision, croisement, chevauchement, enfermement)', () => {
    // 1. OUT_OF_BOUNDS
    const base = createInitialBoard();
    const outOfBoundsCases: readonly WallPlacement[] = [
      { row: -1, col: 0, orientation: 'H' },
      { row: 8, col: 0, orientation: 'H' },
      { row: 0, col: -1, orientation: 'V' },
      { row: 0, col: 8, orientation: 'V' },
    ];
    for (const wall of outOfBoundsCases) {
      const res = validateWallPlacement(base, wall);
      expect(res.legal).toBe(false);
      if (!res.legal) expect(res.reason).toBe('OUT_OF_BOUNDS');
    }

    // 2. NO_WALLS_LEFT
    const noWallsBoard = fromSnapshot({
      pawns: [
        { row: 8, col: 4 },
        { row: 0, col: 4 },
      ],
      wallsLeft: [0, 5],
      walls: [],
      turn: 0,
    });
    const noWallsRes = validateWallPlacement(noWallsBoard, { row: 4, col: 4, orientation: 'H' });
    expect(noWallsRes.legal).toBe(false);
    if (!noWallsRes.legal) expect(noWallsRes.reason).toBe('NO_WALLS_LEFT');

    // 3. GAME_OVER
    const finishedBoard = fromSnapshot({
      pawns: [
        { row: 0, col: 4 },
        { row: 2, col: 4 },
      ],
      wallsLeft: [5, 5],
      walls: [],
      turn: 1,
    });
    expect(getWinner(finishedBoard)).toBe(0);
    expect(isTerminal(finishedBoard)).toBe(true);
    expect(getAllLegalMoves(finishedBoard)).toEqual([]);
    const gameOverRes = validateWallPlacement(finishedBoard, { row: 4, col: 4, orientation: 'H' });
    expect(gameOverRes.legal).toBe(false);
    if (!gameOverRes.legal) expect(gameOverRes.reason).toBe('GAME_OVER');

    // 4. WALL_OCCUPIED, WALL_CROSSES, WALL_OVERLAPS (H gauche/droite, V haut/bas)
    const wallsBoard = fromSnapshot({
      pawns: [
        { row: 8, col: 4 },
        { row: 0, col: 4 },
      ],
      wallsLeft: [8, 8],
      walls: [
        { row: 3, col: 3, orientation: 'H' },
        { row: 5, col: 5, orientation: 'V' },
      ],
      turn: 0,
    });

    const occupied = validateWallPlacement(wallsBoard, { row: 3, col: 3, orientation: 'H' });
    expect(occupied.legal).toBe(false);
    if (!occupied.legal) expect(occupied.reason).toBe('WALL_OCCUPIED');

    const crosses = validateWallPlacement(wallsBoard, { row: 3, col: 3, orientation: 'V' });
    expect(crosses.legal).toBe(false);
    if (!crosses.legal) expect(crosses.reason).toBe('WALL_CROSSES');

    const overlapHLeft = validateWallPlacement(wallsBoard, { row: 3, col: 2, orientation: 'H' });
    expect(overlapHLeft.legal).toBe(false);
    if (!overlapHLeft.legal) expect(overlapHLeft.reason).toBe('WALL_OVERLAPS');

    const overlapHRight = validateWallPlacement(wallsBoard, { row: 3, col: 4, orientation: 'H' });
    expect(overlapHRight.legal).toBe(false);
    if (!overlapHRight.legal) expect(overlapHRight.reason).toBe('WALL_OVERLAPS');

    const overlapVTop = validateWallPlacement(wallsBoard, { row: 4, col: 5, orientation: 'V' });
    expect(overlapVTop.legal).toBe(false);
    if (!overlapVTop.legal) expect(overlapVTop.reason).toBe('WALL_OVERLAPS');

    const overlapVBottom = validateWallPlacement(wallsBoard, { row: 6, col: 5, orientation: 'V' });
    expect(overlapVBottom.legal).toBe(false);
    if (!overlapVBottom.legal) expect(overlapVBottom.reason).toBe('WALL_OVERLAPS');

    // 5. TRAPS_P1
    const trapP1Board = fromSnapshot({
      pawns: [
        { row: 8, col: 0 },
        { row: 0, col: 4 },
      ],
      wallsLeft: [5, 5],
      walls: [{ row: 7, col: 0, orientation: 'V' }],
      turn: 1,
    });
    const trapsP1Res = validateWallPlacement(trapP1Board, { row: 6, col: 0, orientation: 'H' });
    expect(trapsP1Res.legal).toBe(false);
    if (!trapsP1Res.legal) expect(trapsP1Res.reason).toBe('TRAPS_P1');

    // 6. TRAPS_P2
    const trapP2Board = fromSnapshot({
      pawns: [
        { row: 8, col: 4 },
        { row: 0, col: 0 },
      ],
      wallsLeft: [5, 5],
      walls: [{ row: 0, col: 0, orientation: 'V' }],
      turn: 0,
    });
    const trapsP2Res = validateWallPlacement(trapP2Board, { row: 1, col: 0, orientation: 'H' });
    expect(trapsP2Res.legal).toBe(false);
    if (!trapsP2Res.legal) expect(trapsP2Res.reason).toBe('TRAPS_P2');
  });
});
