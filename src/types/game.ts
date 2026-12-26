// src/types/game.ts — Contrat partagé figé (strict: true, zéro any)

export type PlayerId = 0 | 1; // 0 = P1 (départ (8,4), but row=0), 1 = P2 (départ (0,4), but row=8)
export type WallOrientation = 'H' | 'V';

// Coordonnées canoniques (moteur, IA, review, localStorage, puzzles)
export interface CellCoord {
  readonly row: number; // 0..8
  readonly col: number; // 0..8
}

export interface WallPlacement {
  readonly row: number; // 0..7 (intersection 2x2)
  readonly col: number; // 0..7
  readonly orientation: WallOrientation;
  readonly owner?: PlayerId; // optionnel : coloration vert/rouge côté UI sans impacter le moteur pur
}

// Types nominatifs (branded) pour empêcher toute confusion Vue <-> Canonique à la compilation
declare const __brand: unique symbol;
export type ViewCellCoord = CellCoord & { readonly [__brand]: 'ViewCell' };
export type ViewWallPlacement = WallPlacement & { readonly [__brand]: 'ViewWall' };

export type Move =
  | { readonly kind: 'pawn'; readonly to: CellCoord }
  | { readonly kind: 'wall'; readonly wall: WallPlacement };

export type IllegalMoveReason =
  | 'OUT_OF_BOUNDS'
  | 'NOT_YOUR_TURN'
  | 'GAME_OVER'
  | 'NO_WALLS_LEFT'
  | 'WALL_OCCUPIED'
  | 'WALL_CROSSES'
  | 'WALL_OVERLAPS'
  | 'TRAPS_P1'
  | 'TRAPS_P2'
  | 'INVALID_PAWN_STEP';

export type MoveValidationResult =
  | { readonly legal: true }
  | { readonly legal: false; readonly reason: IllegalMoveReason; readonly messageFr: string };

/** Snapshot sérialisable échangé entre UI, Worker et localStorage */
export interface BoardSnapshot {
  readonly pawns: readonly [CellCoord, CellCoord];
  readonly wallsLeft: readonly [number, number];
  readonly walls: readonly WallPlacement[];
  readonly turn: PlayerId;
}

export interface MoveRecord {
  readonly ply: number; // 0-indexed
  readonly player: PlayerId;
  readonly move: Move;
  readonly before: BoardSnapshot;
  readonly after: BoardSnapshot;
  readonly timestampMs: number;
  readonly spentMs: number;
}

export type GameEndReason = 'GOAL_REACHED' | 'TIMEOUT' | 'RESIGNED';

export interface GameConfig {
  readonly humanPlayer: PlayerId;
  readonly botProfile: BotProfile;
  readonly botLevel: BotLevel;
  readonly clock: ClockConfig;
}

// ─── IA ──────────────────────────────────────────────────────────────────────

export type BotProfile = 'rusher' | 'blocker' | 'strategist';
export type BotLevel = 'beginner' | 'intermediate' | 'master';

export interface SearchOptions {
  readonly profile: BotProfile;
  readonly level: BotLevel;
  readonly timeBudgetMs?: number;
  readonly maxDepth?: number;
  readonly seed?: number;
}

export interface SearchMetrics {
  readonly depthReached: number;
  readonly nodesSearched: number;
  readonly ttHits: number;
  readonly elapsedMs: number;
}

export interface SearchResult {
  readonly bestMove: Move;
  /** Score en unités "cases BFS" du point de vue du joueur au trait */
  readonly score: number;
  readonly pv: readonly Move[];
  readonly metrics: SearchMetrics;
}

// ─── Chrono ──────────────────────────────────────────────────────────────────

export type BankPresetMs = 60_000 | 120_000 | 180_000 | 300_000;
export type PerMovePresetMs = 15_000 | 30_000;

export type ClockConfig =
  | { readonly type: 'unlimited' }
  | { readonly type: 'bank'; readonly initialMs: BankPresetMs }
  | { readonly type: 'per_move'; readonly moveMs: PerMovePresetMs };

export interface ClockState {
  readonly remainingMs: readonly [number, number]; // Infinity si unlimited
  readonly isLowTime: boolean; // < 5000ms pour le joueur actif
  readonly running: boolean;
}

// ─── Game Review ─────────────────────────────────────────────────────────────

export type MoveQuality = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

export interface TacticalMetrics {
  readonly myDist: number;
  readonly oppDist: number;
  readonly myWallsLeft: number;
  readonly oppWallsLeft: number;
  readonly oppAltPaths: number;
  readonly jumpOpportunity: boolean;
}

export interface ReviewedMove {
  readonly ply: number;
  readonly player: PlayerId;
  readonly playedMove: Move;
  readonly bestMove: Move;
  readonly snapshotBefore: BoardSnapshot;
  /** Évaluations exprimées du point de vue du joueur ayant joué ce coup */
  readonly evalBefore: number;
  readonly evalAfterPlayed: number;
  /** Perte >= 0 en unités "cases BFS" (evalBefore - evalAfterPlayed) */
  readonly evalLoss: number;
  /** Évaluation normalisée du point de vue de l'humain pour la courbe d'avantage */
  readonly advantageForHuman: number;
  readonly quality: MoveQuality;
  readonly accuracy: number; // 0..100
  readonly explanationFr: string;
  readonly metricsPlayed: TacticalMetrics;
  readonly metricsBest: TacticalMetrics;
}

export interface GameReviewSummary {
  readonly totalHumanMoves: number;
  readonly accuracy: number; // 0..100
  readonly counts: Readonly<Record<MoveQuality, number>>;
}

export interface GameReviewReport {
  readonly gameId: string;
  readonly humanPlayer: PlayerId;
  readonly botProfile: BotProfile;
  readonly botLevel: BotLevel;
  readonly generatedAtMs: number;
  readonly summary: GameReviewSummary;
  readonly moves: readonly ReviewedMove[];
  readonly evalCurve: readonly {
    readonly ply: number;
    readonly advantageForHuman: number;
    readonly quality?: MoveQuality;
  }[];
}

// ─── Puzzles & Carnet d'Erreurs ──────────────────────────────────────────────

export type PuzzleTheme =
  | 'winning_jump'
  | 'anti_rush_block'
  | 'detour_extension'
  | 'wall_economy'
  | 'trapping_defense'
  | 'blunder_replay';

export type PuzzleDifficulty = 'easy' | 'medium' | 'hard';

export interface TrainingPuzzle {
  readonly id: string;
  readonly titleFr: string;
  readonly theme: PuzzleTheme;
  readonly difficulty: PuzzleDifficulty;
  readonly snapshot: BoardSnapshot;
  readonly playerToMove: PlayerId;
  readonly acceptedMoves: readonly Move[];
  readonly bestMove: Move;
  readonly hintFr: string;
  readonly explanationFr: string;
  readonly source: 'builtin';
}

export interface MistakePuzzle {
  readonly id: string;
  readonly schemaVersion: 1;
  readonly createdAtMs: number;
  readonly gameId: string;
  readonly ply: number;
  readonly signature: string;
  readonly quality: Extract<MoveQuality, 'mistake' | 'blunder'>;
  readonly evalLoss: number;
  readonly snapshot: BoardSnapshot;
  readonly playerToMove: PlayerId;
  readonly blunderMove: Move;
  readonly bestMove: Move;
  readonly explanationFr: string;
  readonly solvedCount: number;
  readonly lastAttemptAtMs: number | null;
  readonly source: 'personal';
}

export type AnyPuzzle = TrainingPuzzle | MistakePuzzle;

// ─── États UI ────────────────────────────────────────────────────────────────

export type AppPhase =
  | 'loading'
  | 'empty'
  | 'error'
  | 'ready'
  | 'ai_thinking'
  | 'reviewing'
  | 'finished';

export interface GhostWallDraft {
  readonly viewWall: ViewWallPlacement;
  readonly canonicalWall: WallPlacement;
  readonly validation: MoveValidationResult;
}

export interface ReviewProgress {
  readonly completed: number;
  readonly total: number;
  readonly percent: number; // 0..100
}

export interface GameState {
  readonly gameId: string;
  readonly phase: AppPhase;
  readonly config: GameConfig;
  readonly snapshot: BoardSnapshot;
  readonly history: readonly MoveRecord[];
  readonly legalPawnMoves: readonly CellCoord[];
  readonly clock: ClockState;
  readonly winner: PlayerId | null;
  readonly endReason: GameEndReason | null;
  readonly errorMessage: string | null;
  readonly ghostWall: GhostWallDraft | null;
  readonly reviewProgress: ReviewProgress | null;
  readonly reviewReport: GameReviewReport | null;
}

// ─── RPC Web Worker (ES Module) ─────────────────────────────────────────────

export type WorkerRequest =
  | {
      readonly requestId: string;
      readonly type: 'COMPUTE_AI_MOVE';
      readonly snapshot: BoardSnapshot;
      readonly options: SearchOptions;
    }
  | {
      readonly requestId: string;
      readonly type: 'ANALYZE_GAME';
      readonly gameId: string;
      readonly humanPlayer: PlayerId;
      readonly botProfile: BotProfile;
      readonly botLevel: BotLevel;
      readonly history: readonly MoveRecord[];
      readonly depthCap?: number;
      readonly perMoveBudgetMs?: number;
    }
  | {
      readonly requestId: string;
      readonly type: 'VERIFY_PUZZLE';
      readonly snapshot: BoardSnapshot;
      readonly candidateMove: Move;
      readonly bestMove: Move;
    }
  | {
      readonly requestId: string;
      readonly type: 'CANCEL';
      readonly targetRequestId: string;
    };

export type WorkerErrorCode = 'INVALID_STATE' | 'CANCELLED' | 'INTERNAL_ERROR';

export type WorkerResponse =
  | {
      readonly requestId: string;
      readonly type: 'AI_MOVE_RESULT';
      readonly result: SearchResult;
    }
  | {
      readonly requestId: string;
      readonly type: 'REVIEW_PROGRESS';
      readonly progress: ReviewProgress;
    }
  | {
      readonly requestId: string;
      readonly type: 'REVIEW_RESULT';
      readonly report: GameReviewReport;
    }
  | {
      readonly requestId: string;
      readonly type: 'PUZZLE_VERIFIED';
      readonly isSolved: boolean;
      readonly bestScore: number;
      readonly candidateScore: number;
      readonly explanationFr: string;
    }
  | {
      readonly requestId: string;
      readonly type: 'CANCELLED';
    }
  | {
      readonly requestId: string;
      readonly type: 'ERROR';
      readonly code: WorkerErrorCode;
      readonly message: string;
    };
