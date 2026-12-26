// src/engine/board.ts — État compact du plateau, Zobrist 2x32 bits, encodage des coups

import type {
  BoardSnapshot,
  Move,
  PlayerId,
  WallOrientation,
  WallPlacement,
} from '../types/game';

/** Constantes de codage d'un coup dans un entier 32 bits (zéro allocation). */
const MOVE_WALL_FLAG = 0x100;
const MOVE_ORIENT_SHIFT = 6;
const MOVE_INDEX_MASK = 0x3f;

/** État interne compact et mutable pour les recherches Alpha-Beta rapides. */
export interface CompactBoard {
  /** [r0, c0, r1, c1] */
  readonly pawns: Uint8Array;
  /** [wallsLeftP0, wallsLeftP1] */
  readonly wallsLeft: Uint8Array;
  /** 64 intersections (row * 8 + col) : 0 = libre, 1 = H, 2 = V */
  readonly walls: Uint8Array;
  /** hEdges[r] bit c = mur bloquant entre (r, c) et (r + 1, c), r in 0..7, c in 0..8 */
  readonly hEdges: Uint16Array;
  /** vEdges[r] bit c = mur bloquant entre (r, c) et (r, c + 1), r in 0..8, c in 0..7 */
  readonly vEdges: Uint16Array;
  turn: PlayerId;
  hashLo: number;
  hashHi: number;
}

/** PRNG déterministe Mulberry32 pour tables Zobrist et reproductibilité. */
function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

const nextRand = createMulberry32(0xb10cade1);

const Z_PAWN_LO = new Uint32Array(2 * 81);
const Z_PAWN_HI = new Uint32Array(2 * 81);
const Z_WALL_LO = new Uint32Array(64 * 2);
const Z_WALL_HI = new Uint32Array(64 * 2);
const Z_WALLS_LEFT_LO = new Uint32Array(2 * 11);
const Z_WALLS_LEFT_HI = new Uint32Array(2 * 11);

for (let i = 0; i < Z_PAWN_LO.length; i += 1) {
  Z_PAWN_LO[i] = nextRand();
  Z_PAWN_HI[i] = nextRand();
}
for (let i = 0; i < Z_WALL_LO.length; i += 1) {
  Z_WALL_LO[i] = nextRand();
  Z_WALL_HI[i] = nextRand();
}
for (let i = 0; i < Z_WALLS_LEFT_LO.length; i += 1) {
  Z_WALLS_LEFT_LO[i] = nextRand();
  Z_WALLS_LEFT_HI[i] = nextRand();
}
const Z_TURN_LO = nextRand();
const Z_TURN_HI = nextRand();

function xorPawn(board: CompactBoard, player: PlayerId, row: number, col: number): void {
  const idx = player * 81 + row * 9 + col;
  board.hashLo = (board.hashLo ^ (Z_PAWN_LO[idx] ?? 0)) >>> 0;
  board.hashHi = (board.hashHi ^ (Z_PAWN_HI[idx] ?? 0)) >>> 0;
}

function xorWall(
  board: CompactBoard,
  row: number,
  col: number,
  orientation: WallOrientation,
): void {
  const oIdx = orientation === 'H' ? 0 : 1;
  const idx = (row * 8 + col) * 2 + oIdx;
  board.hashLo = (board.hashLo ^ (Z_WALL_LO[idx] ?? 0)) >>> 0;
  board.hashHi = (board.hashHi ^ (Z_WALL_HI[idx] ?? 0)) >>> 0;
}

function xorWallsLeft(board: CompactBoard, player: PlayerId, count: number): void {
  const clamped = count < 0 ? 0 : count > 10 ? 10 : count;
  const idx = player * 11 + clamped;
  board.hashLo = (board.hashLo ^ (Z_WALLS_LEFT_LO[idx] ?? 0)) >>> 0;
  board.hashHi = (board.hashHi ^ (Z_WALLS_LEFT_HI[idx] ?? 0)) >>> 0;
}

function xorTurn(board: CompactBoard): void {
  board.hashLo = (board.hashLo ^ Z_TURN_LO) >>> 0;
  board.hashHi = (board.hashHi ^ Z_TURN_HI) >>> 0;
}

/** Recomputes full Zobrist hash from scratch. */
export function recomputeHash(board: CompactBoard): void {
  board.hashLo = 0;
  board.hashHi = 0;
  xorPawn(board, 0, board.pawns[0] ?? 8, board.pawns[1] ?? 4);
  xorPawn(board, 1, board.pawns[2] ?? 0, board.pawns[3] ?? 4);
  xorWallsLeft(board, 0, board.wallsLeft[0] ?? 0);
  xorWallsLeft(board, 1, board.wallsLeft[1] ?? 0);
  for (let i = 0; i < 64; i += 1) {
    const val = board.walls[i] ?? 0;
    if (val === 1 || val === 2) {
      const r = i >> 3;
      const c = i & 7;
      xorWall(board, r, c, val === 1 ? 'H' : 'V');
    }
  }
  if (board.turn === 1) {
    xorTurn(board);
  }
}

/** Crée le plateau initial standard (P0 en (8,4), P1 en (0,4), 10 murs chacun). */
export function createInitialBoard(): CompactBoard {
  const board: CompactBoard = {
    pawns: new Uint8Array([8, 4, 0, 4]),
    wallsLeft: new Uint8Array([10, 10]),
    walls: new Uint8Array(64),
    hEdges: new Uint16Array(8),
    vEdges: new Uint16Array(9),
    turn: 0,
    hashLo: 0,
    hashHi: 0,
  };
  recomputeHash(board);
  return board;
}

/** Reconstruit un plateau compact à partir d'un snapshot sérialisable. */
export function fromSnapshot(snapshot: BoardSnapshot): CompactBoard {
  const p0 = snapshot.pawns[0];
  const p1 = snapshot.pawns[1];
  const board: CompactBoard = {
    pawns: new Uint8Array([p0.row, p0.col, p1.row, p1.col]),
    wallsLeft: new Uint8Array([snapshot.wallsLeft[0], snapshot.wallsLeft[1]]),
    walls: new Uint8Array(64),
    hEdges: new Uint16Array(8),
    vEdges: new Uint16Array(9),
    turn: snapshot.turn,
    hashLo: 0,
    hashHi: 0,
  };

  for (const w of snapshot.walls) {
    if (w.row < 0 || w.row > 7 || w.col < 0 || w.col > 7) {
      continue;
    }
    const idx = (w.row << 3) | w.col;
    if (w.orientation === 'H') {
      board.walls[idx] = 1;
      board.hEdges[w.row] = (board.hEdges[w.row] ?? 0) | (1 << w.col) | (1 << (w.col + 1));
    } else {
      board.walls[idx] = 2;
      board.vEdges[w.row] = (board.vEdges[w.row] ?? 0) | (1 << w.col);
      board.vEdges[w.row + 1] = (board.vEdges[w.row + 1] ?? 0) | (1 << w.col);
    }
  }

  recomputeHash(board);
  return board;
}

/** Convertit un plateau compact en snapshot sérialisable immuable. */
export function toSnapshot(board: CompactBoard): BoardSnapshot {
  const walls: WallPlacement[] = [];
  for (let i = 0; i < 64; i += 1) {
    const val = board.walls[i] ?? 0;
    if (val === 1 || val === 2) {
      walls.push({
        row: i >> 3,
        col: i & 7,
        orientation: val === 1 ? 'H' : 'V',
      });
    }
  }
  return {
    pawns: [
      { row: board.pawns[0] ?? 0, col: board.pawns[1] ?? 0 },
      { row: board.pawns[2] ?? 0, col: board.pawns[3] ?? 0 },
    ],
    wallsLeft: [board.wallsLeft[0] ?? 0, board.wallsLeft[1] ?? 0],
    walls,
    turn: board.turn,
  };
}

/** Clone profond d'un plateau compact. */
export function cloneBoard(board: CompactBoard): CompactBoard {
  return {
    pawns: new Uint8Array(board.pawns),
    wallsLeft: new Uint8Array(board.wallsLeft),
    walls: new Uint8Array(board.walls),
    hEdges: new Uint16Array(board.hEdges),
    vEdges: new Uint16Array(board.vEdges),
    turn: board.turn,
    hashLo: board.hashLo,
    hashHi: board.hashHi,
  };
}

/**
 * Indique si l'arête entre deux cases orthogonalement adjacentes est bloquée
 * par un mur ou hors plateau.
 */
export function isEdgeBlocked(
  board: CompactBoard,
  r1: number,
  c1: number,
  r2: number,
  c2: number,
): boolean {
  if (r1 < 0 || r1 > 8 || c1 < 0 || c1 > 8 || r2 < 0 || r2 > 8 || c2 < 0 || c2 > 8) {
    return true;
  }
  if (c1 === c2) {
    const dr = r2 - r1;
    if (dr === 1) {
      return ((board.hEdges[r1] ?? 0) & (1 << c1)) !== 0;
    }
    if (dr === -1) {
      return ((board.hEdges[r2] ?? 0) & (1 << c1)) !== 0;
    }
  } else if (r1 === r2) {
    const dc = c2 - c1;
    if (dc === 1) {
      return ((board.vEdges[r1] ?? 0) & (1 << c1)) !== 0;
    }
    if (dc === -1) {
      return ((board.vEdges[r1] ?? 0) & (1 << c2)) !== 0;
    }
  }
  return true;
}

/** Encode un coup typé en entier compact (0..80 pour pion, 256..383 pour mur). */
export function encodeMove(move: Move): number {
  if (move.kind === 'pawn') {
    return move.to.row * 9 + move.to.col;
  }
  const oBit = move.wall.orientation === 'H' ? 0 : 1;
  return MOVE_WALL_FLAG | (oBit << MOVE_ORIENT_SHIFT) | ((move.wall.row << 3) | move.wall.col);
}

/** Décode un coup entier compact en objet Move. */
export function decodeMove(encoded: number): Move {
  if ((encoded & MOVE_WALL_FLAG) === 0) {
    const row = Math.floor(encoded / 9);
    const col = encoded % 9;
    return { kind: 'pawn', to: { row, col } };
  }
  const idx = encoded & MOVE_INDEX_MASK;
  const orientation: WallOrientation = ((encoded >> MOVE_ORIENT_SHIFT) & 1) === 0 ? 'H' : 'V';
  return {
    kind: 'wall',
    wall: {
      row: idx >> 3,
      col: idx & 7,
      orientation,
    },
  };
}

/**
 * Applique un coup encodé sur le plateau (mutation en place) et retourne
 * la position précédente du pion (si déplacement de pion) pour `undoMove`.
 */
export function applyEncodedMove(board: CompactBoard, encoded: number): number {
  const player = board.turn;
  let prevPawn = -1;

  if ((encoded & MOVE_WALL_FLAG) === 0) {
    const pOffset = player * 2;
    const oldR = board.pawns[pOffset] ?? 0;
    const oldC = board.pawns[pOffset + 1] ?? 0;
    prevPawn = oldR * 9 + oldC;

    const newR = Math.floor(encoded / 9);
    const newC = encoded % 9;

    xorPawn(board, player, oldR, oldC);
    board.pawns[pOffset] = newR;
    board.pawns[pOffset + 1] = newC;
    xorPawn(board, player, newR, newC);
  } else {
    const idx = encoded & MOVE_INDEX_MASK;
    const r = idx >> 3;
    const c = idx & 7;
    const isH = ((encoded >> MOVE_ORIENT_SHIFT) & 1) === 0;
    const oldLeft = board.wallsLeft[player] ?? 0;

    xorWallsLeft(board, player, oldLeft);
    const newLeft = oldLeft > 0 ? oldLeft - 1 : 0;
    board.wallsLeft[player] = newLeft;
    xorWallsLeft(board, player, newLeft);

    if (isH) {
      board.walls[idx] = 1;
      board.hEdges[r] = (board.hEdges[r] ?? 0) | (1 << c) | (1 << (c + 1));
      xorWall(board, r, c, 'H');
    } else {
      board.walls[idx] = 2;
      board.vEdges[r] = (board.vEdges[r] ?? 0) | (1 << c);
      board.vEdges[r + 1] = (board.vEdges[r + 1] ?? 0) | (1 << c);
      xorWall(board, r, c, 'V');
    }
  }

  board.turn = player === 0 ? 1 : 0;
  xorTurn(board);
  return prevPawn;
}

/** Annule un coup encodé (symétrie stricte avec `applyEncodedMove`). */
export function undoEncodedMove(board: CompactBoard, encoded: number, prevPawn: number): void {
  xorTurn(board);
  const player: PlayerId = board.turn === 0 ? 1 : 0;
  board.turn = player;

  if ((encoded & MOVE_WALL_FLAG) === 0) {
    const pOffset = player * 2;
    const curR = board.pawns[pOffset] ?? 0;
    const curC = board.pawns[pOffset + 1] ?? 0;
    const oldR = Math.floor(prevPawn / 9);
    const oldC = prevPawn % 9;

    xorPawn(board, player, curR, curC);
    board.pawns[pOffset] = oldR;
    board.pawns[pOffset + 1] = oldC;
    xorPawn(board, player, oldR, oldC);
  } else {
    const idx = encoded & MOVE_INDEX_MASK;
    const r = idx >> 3;
    const c = idx & 7;
    const isH = ((encoded >> MOVE_ORIENT_SHIFT) & 1) === 0;
    const curLeft = board.wallsLeft[player] ?? 0;

    xorWallsLeft(board, player, curLeft);
    const oldLeft = curLeft + 1;
    board.wallsLeft[player] = oldLeft;
    xorWallsLeft(board, player, oldLeft);

    if (isH) {
      board.walls[idx] = 0;
      const mask = ~((1 << c) | (1 << (c + 1)));
      board.hEdges[r] = (board.hEdges[r] ?? 0) & mask;
      xorWall(board, r, c, 'H');
    } else {
      board.walls[idx] = 0;
      const mask = ~(1 << c);
      board.vEdges[r] = (board.vEdges[r] ?? 0) & mask;
      board.vEdges[r + 1] = (board.vEdges[r + 1] ?? 0) & mask;
      xorWall(board, r, c, 'V');
    }
  }
}

/** Applique un coup Move typé en place et retourne prevPawn si déplacement de pion. */
export function applyMove(board: CompactBoard, move: Move): number {
  return applyEncodedMove(board, encodeMove(move));
}

/** Annule un coup Move typé en place (symétrie stricte avec `applyMove`). */
export function undoMove(board: CompactBoard, move: Move, prevPawn = -1): void {
  undoEncodedMove(board, encodeMove(move), prevPawn);
}

/** Signature canonique stable de la position pour déduplication des puzzles. */
export function computeBoardSignature(board: CompactBoard): string {
  const p0r = board.pawns[0] ?? 0;
  const p0c = board.pawns[1] ?? 0;
  const p1r = board.pawns[2] ?? 0;
  const p1c = board.pawns[3] ?? 0;
  const w0 = board.wallsLeft[0] ?? 0;
  const w1 = board.wallsLeft[1] ?? 0;
  const wallTokens: string[] = [];
  for (let i = 0; i < 64; i += 1) {
    const val = board.walls[i] ?? 0;
    if (val === 1) {
      wallTokens.push(`H${i >> 3}${i & 7}`);
    } else if (val === 2) {
      wallTokens.push(`V${i >> 3}${i & 7}`);
    }
  }
  return `t${board.turn}|p${p0r}${p0c}-${p1r}${p1c}|w${w0}-${w1}|${wallTokens.join(',')}`;
}

/** Vérifie si deux coups sont strictement identiques. */
export function movesEqual(a: Move, b: Move): boolean {
  if (a.kind !== b.kind) {
    return false;
  }
  if (a.kind === 'pawn' && b.kind === 'pawn') {
    return a.to.row === b.to.row && a.to.col === b.to.col;
  }
  if (a.kind === 'wall' && b.kind === 'wall') {
    return (
      a.wall.row === b.wall.row &&
      a.wall.col === b.wall.col &&
      a.wall.orientation === b.wall.orientation
    );
  }
  return false;
}
