// src/lib/storage.ts — Stockage localStorage typé, validé par type-guards, LRU 50 entrées

import type {
  BankPresetMs,
  BoardSnapshot,
  BotLevel,
  BotProfile,
  CellCoord,
  ClockConfig,
  GameConfig,
  GameReviewReport,
  MistakePuzzle,
  Move,
  PerMovePresetMs,
  PlayerId,
  WallOrientation,
  WallPlacement,
} from '../types/game';
import { createMistakePuzzleFromReview } from '../engine/puzzles';

export const MISTAKE_PUZZLES_STORAGE_KEY = 'blocade:mistake-puzzles:v1';
export const SETTINGS_STORAGE_KEY = 'blocade:settings:v1';
const MAX_MISTAKE_PUZZLES = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPlayerId(value: unknown): value is PlayerId {
  return value === 0 || value === 1;
}

function isWallOrientation(value: unknown): value is WallOrientation {
  return value === 'H' || value === 'V';
}

function isCellCoord(value: unknown): value is CellCoord {
  if (!isRecord(value)) return false;
  const row = value['row'];
  const col = value['col'];
  return (
    typeof row === 'number' &&
    typeof col === 'number' &&
    Number.isInteger(row) &&
    Number.isInteger(col) &&
    row >= 0 &&
    row <= 8 &&
    col >= 0 &&
    col <= 8
  );
}

function isWallPlacement(value: unknown): value is WallPlacement {
  if (!isRecord(value)) return false;
  const row = value['row'];
  const col = value['col'];
  const orientation = value['orientation'];
  return (
    typeof row === 'number' &&
    typeof col === 'number' &&
    Number.isInteger(row) &&
    Number.isInteger(col) &&
    row >= 0 &&
    row <= 7 &&
    col >= 0 &&
    col <= 7 &&
    isWallOrientation(orientation)
  );
}

function isMove(value: unknown): value is Move {
  if (!isRecord(value)) return false;
  if (value['kind'] === 'pawn') {
    return isCellCoord(value['to']);
  }
  if (value['kind'] === 'wall') {
    return isWallPlacement(value['wall']);
  }
  return false;
}

function isBoardSnapshot(value: unknown): value is BoardSnapshot {
  if (!isRecord(value)) return false;
  const pawns = value['pawns'];
  const wallsLeft = value['wallsLeft'];
  const walls = value['walls'];
  const turn = value['turn'];

  if (!Array.isArray(pawns) || pawns.length !== 2) return false;
  if (!isCellCoord(pawns[0]) || !isCellCoord(pawns[1])) return false;
  if (pawns[0].row === pawns[1].row && pawns[0].col === pawns[1].col) return false;

  if (!Array.isArray(wallsLeft) || wallsLeft.length !== 2) return false;
  const w0 = wallsLeft[0];
  const w1 = wallsLeft[1];
  if (
    typeof w0 !== 'number' ||
    typeof w1 !== 'number' ||
    !Number.isInteger(w0) ||
    !Number.isInteger(w1) ||
    w0 < 0 ||
    w0 > 10 ||
    w1 < 0 ||
    w1 > 10
  ) {
    return false;
  }

  if (!Array.isArray(walls) || walls.length > 20) return false;
  const grid = new Uint8Array(64);
  for (const w of walls) {
    if (!isWallPlacement(w)) return false;
    const idx = w.row * 8 + w.col;
    if (grid[idx] !== 0) return false; // occupé ou croisé
    if (w.orientation === 'H') {
      if (w.col > 0 && grid[idx - 1] === 1) return false;
      if (w.col < 7 && grid[idx + 1] === 1) return false;
      grid[idx] = 1;
    } else {
      if (w.row > 0 && grid[idx - 8] === 2) return false;
      if (w.row < 7 && grid[idx + 8] === 2) return false;
      grid[idx] = 2;
    }
  }

  return isPlayerId(turn);
}

function isMistakePuzzle(value: unknown): value is MistakePuzzle {
  if (!isRecord(value)) return false;
  if (value['schemaVersion'] !== 1) return false;
  if (value['source'] !== 'personal') return false;
  const quality = value['quality'];
  if (quality !== 'mistake' && quality !== 'blunder') return false;

  const lastAttempt = value['lastAttemptAtMs'];
  if (lastAttempt !== null && !isFiniteNumber(lastAttempt)) return false;

  return (
    typeof value['id'] === 'string' &&
    value['id'].length > 0 &&
    isFiniteNumber(value['createdAtMs']) &&
    typeof value['gameId'] === 'string' &&
    typeof value['ply'] === 'number' &&
    Number.isInteger(value['ply']) &&
    value['ply'] >= 0 &&
    typeof value['signature'] === 'string' &&
    value['signature'].length > 0 &&
    isFiniteNumber(value['evalLoss']) &&
    isBoardSnapshot(value['snapshot']) &&
    isPlayerId(value['playerToMove']) &&
    isMove(value['blunderMove']) &&
    isMove(value['bestMove']) &&
    typeof value['explanationFr'] === 'string' &&
    typeof value['solvedCount'] === 'number' &&
    Number.isInteger(value['solvedCount']) &&
    value['solvedCount'] >= 0
  );
}

function isBotProfile(value: unknown): value is BotProfile {
  return value === 'rusher' || value === 'blocker' || value === 'strategist';
}

function isBotLevel(value: unknown): value is BotLevel {
  return value === 'beginner' || value === 'intermediate' || value === 'master';
}

function isBankPresetMs(value: unknown): value is BankPresetMs {
  return (
    value === 60_000 || value === 120_000 || value === 180_000 || value === 300_000
  );
}

function isPerMovePresetMs(value: unknown): value is PerMovePresetMs {
  return value === 15_000 || value === 30_000;
}

function isClockConfig(value: unknown): value is ClockConfig {
  if (!isRecord(value)) return false;
  if (value['type'] === 'unlimited') return true;
  if (value['type'] === 'bank') return isBankPresetMs(value['initialMs']);
  if (value['type'] === 'per_move') return isPerMovePresetMs(value['moveMs']);
  return false;
}

function isGameConfig(value: unknown): value is GameConfig {
  if (!isRecord(value)) return false;
  return (
    isPlayerId(value['humanPlayer']) &&
    isBotProfile(value['botProfile']) &&
    isBotLevel(value['botLevel']) &&
    isClockConfig(value['clock'])
  );
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

function sortAndTrimLru(list: readonly MistakePuzzle[]): MistakePuzzle[] {
  const bySignature = new Map<string, MistakePuzzle>();
  for (const item of list) {
    const existing = bySignature.get(item.signature);
    if (!existing || item.createdAtMs > existing.createdAtMs) {
      bySignature.set(item.signature, item);
    }
  }
  const unique = Array.from(bySignature.values());
  unique.sort((a, b) => {
    const aRecency = Math.max(a.createdAtMs, a.lastAttemptAtMs ?? 0);
    const bRecency = Math.max(b.createdAtMs, b.lastAttemptAtMs ?? 0);
    return bRecency - aRecency;
  });
  return unique.slice(0, MAX_MISTAKE_PUZZLES);
}

/** Charge et valide défensivement le carnet d'erreurs depuis localStorage. */
export function loadMistakePuzzles(): MistakePuzzle[] {
  const storage = getSafeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(MISTAKE_PUZZLES_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: MistakePuzzle[] = [];
    for (const item of parsed) {
      if (isMistakePuzzle(item)) {
        valid.push(item);
      }
    }
    return sortAndTrimLru(valid);
  } catch {
    return [];
  }
}

/** Persiste la liste (dédupliquée et plafonnée LRU à 50 entrées). */
export function saveMistakePuzzles(list: readonly MistakePuzzle[]): boolean {
  const storage = getSafeStorage();
  if (!storage) return false;
  try {
    const trimmed = sortAndTrimLru(list);
    storage.setItem(MISTAKE_PUZZLES_STORAGE_KEY, JSON.stringify(trimmed));
    return true;
  } catch {
    return false;
  }
}

/** Extrait et ajoute les erreurs/gaffes d'un rapport de partie au carnet (dédup par signature). */
export function upsertMistakePuzzlesFromReview(report: GameReviewReport): MistakePuzzle[] {
  const existing = loadMistakePuzzles();
  const bySignature = new Map<string, MistakePuzzle>();
  for (const item of existing) {
    bySignature.set(item.signature, item);
  }

  for (const reviewedMove of report.moves) {
    const puzzle = createMistakePuzzleFromReview(report.gameId, reviewedMove);
    if (!puzzle) continue;
    const prev = bySignature.get(puzzle.signature);
    if (prev) {
      // Conserve l'historique de résolution si la même position revient
      bySignature.set(puzzle.signature, {
        ...puzzle,
        id: prev.id,
        solvedCount: prev.solvedCount,
        lastAttemptAtMs: prev.lastAttemptAtMs,
      });
    } else {
      bySignature.set(puzzle.signature, puzzle);
    }
  }

  const next = sortAndTrimLru(Array.from(bySignature.values()));
  saveMistakePuzzles(next);
  return next;
}

/** Incrémente le compteur de réussite d'un puzzle personnel et met à jour son horodatage. */
export function markPuzzleSolved(id: string): MistakePuzzle[] {
  const current = loadMistakePuzzles();
  const now = Date.now();
  const next = current.map((item) =>
    item.id === id
      ? {
          ...item,
          solvedCount: item.solvedCount + 1,
          lastAttemptAtMs: now,
        }
      : item,
  );
  saveMistakePuzzles(next);
  return next;
}

/** Supprime un puzzle personnel par son identifiant. */
export function deleteMistakePuzzle(id: string): MistakePuzzle[] {
  const next = loadMistakePuzzles().filter((item) => item.id !== id);
  saveMistakePuzzles(next);
  return next;
}

/** Vide intégralement le carnet d'erreurs. */
export function clearMistakePuzzles(): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.removeItem(MISTAKE_PUZZLES_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/** Charge les derniers réglages utilisateur validés. */
export function loadSettings(): GameConfig | null {
  const storage = getSafeStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isGameConfig(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Sauvegarde les réglages utilisateur. */
export function saveSettings(config: GameConfig): boolean {
  const storage = getSafeStorage();
  if (!storage) return false;
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(config));
    return true;
  } catch {
    return false;
  }
}
