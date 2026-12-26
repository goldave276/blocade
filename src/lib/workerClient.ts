// src/lib/workerClient.ts — Client RPC typé pour le Web Worker moteur Blocade

import type {
  BoardSnapshot,
  BotLevel,
  BotProfile,
  GameReviewReport,
  Move,
  MoveRecord,
  PlayerId,
  ReviewProgress,
  SearchOptions,
  SearchResult,
  WorkerRequest,
  WorkerResponse,
} from '../types/game';

export interface PuzzleVerifyResult {
  readonly isSolved: boolean;
  readonly bestScore: number;
  readonly candidateScore: number;
  readonly explanationFr: string;
}

export class WorkerRequestError extends Error {
  readonly code: 'INVALID_STATE' | 'CANCELLED' | 'INTERNAL_ERROR';

  constructor(code: 'INVALID_STATE' | 'CANCELLED' | 'INTERNAL_ERROR', message: string) {
    super(message);
    this.name = 'WorkerRequestError';
    this.code = code;
  }
}

interface PendingEntry {
  readonly resolve: (response: WorkerResponse) => void;
  readonly reject: (err: Error) => void;
  readonly onProgress?: (progress: ReviewProgress) => void;
}

export class EngineWorkerClient {
  private worker: Worker | null = null;
  private readonly pending = new Map<string, PendingEntry>();
  private reqCounter = 0;
  private latestAiRequestId: string | null = null;
  private latestReviewRequestId: string | null = null;
  private disposed = false;

  private ensureWorker(): Worker {
    if (this.disposed) {
      throw new WorkerRequestError('INVALID_STATE', 'Le client worker a été détruit.');
    }
    if (this.worker !== null) {
      return this.worker;
    }

    const worker = new Worker(new URL('../engine/worker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const entry = this.pending.get(msg.requestId);
      if (!entry) {
        return;
      }

      if (msg.type === 'REVIEW_PROGRESS') {
        entry.onProgress?.(msg.progress);
        return;
      }

      this.pending.delete(msg.requestId);

      if (msg.type === 'CANCELLED') {
        entry.reject(new WorkerRequestError('CANCELLED', 'Requête annulée.'));
        return;
      }
      if (msg.type === 'ERROR') {
        entry.reject(new WorkerRequestError(msg.code, msg.message));
        return;
      }

      entry.resolve(msg);
    };

    worker.onerror = (event: ErrorEvent) => {
      const err = new WorkerRequestError(
        'INTERNAL_ERROR',
        event.message || 'Erreur inattendue du Web Worker.',
      );
      for (const [, entry] of this.pending) {
        entry.reject(err);
      }
      this.pending.clear();
    };

    this.worker = worker;
    return worker;
  }

  private nextRequestId(prefix: string): string {
    this.reqCounter += 1;
    return `${prefix}-${Date.now()}-${this.reqCounter}`;
  }

  private sendRequest(
    request: WorkerRequest,
    onProgress?: (progress: ReviewProgress) => void,
  ): Promise<WorkerResponse> {
    const worker = this.ensureWorker();
    return new Promise<WorkerResponse>((resolve, reject) => {
      this.pending.set(request.requestId, { resolve, reject, onProgress });
      worker.postMessage(request);
    });
  }

  /** Calcule le meilleur coup de l'IA. Annule toute requête IA précédente obsolète. */
  async computeAiMove(snapshot: BoardSnapshot, options: SearchOptions): Promise<SearchResult> {
    if (this.latestAiRequestId !== null) {
      this.cancel(this.latestAiRequestId);
    }
    const requestId = this.nextRequestId('ai');
    this.latestAiRequestId = requestId;

    const response = await this.sendRequest({
      requestId,
      type: 'COMPUTE_AI_MOVE',
      snapshot,
      options,
    });

    if (this.latestAiRequestId === requestId) {
      this.latestAiRequestId = null;
    }

    if (response.type !== 'AI_MOVE_RESULT') {
      throw new WorkerRequestError('INTERNAL_ERROR', 'Réponse IA inattendue.');
    }
    return response.result;
  }

  /** Analyse une partie complète avec suivi de progression coopératif. */
  async analyzeGame(
    params: {
      readonly gameId: string;
      readonly humanPlayer: PlayerId;
      readonly botProfile: BotProfile;
      readonly botLevel: BotLevel;
      readonly history: readonly MoveRecord[];
      readonly depthCap?: number;
      readonly perMoveBudgetMs?: number;
    },
    onProgress?: (progress: ReviewProgress) => void,
  ): Promise<GameReviewReport> {
    if (this.latestReviewRequestId !== null) {
      this.cancel(this.latestReviewRequestId);
    }
    const requestId = this.nextRequestId('review');
    this.latestReviewRequestId = requestId;

    const response = await this.sendRequest(
      {
        requestId,
        type: 'ANALYZE_GAME',
        gameId: params.gameId,
        humanPlayer: params.humanPlayer,
        botProfile: params.botProfile,
        botLevel: params.botLevel,
        history: params.history,
        depthCap: params.depthCap,
        perMoveBudgetMs: params.perMoveBudgetMs,
      },
      onProgress,
    );

    if (this.latestReviewRequestId === requestId) {
      this.latestReviewRequestId = null;
    }

    if (response.type !== 'REVIEW_RESULT') {
      throw new WorkerRequestError('INTERNAL_ERROR', 'Réponse d’analyse inattendue.');
    }
    return response.report;
  }

  /** Vérifie un coup candidat sur un puzzle via le moteur. */
  async verifyPuzzle(
    snapshot: BoardSnapshot,
    candidateMove: Move,
    bestMove: Move,
  ): Promise<PuzzleVerifyResult> {
    const requestId = this.nextRequestId('puzzle');
    const response = await this.sendRequest({
      requestId,
      type: 'VERIFY_PUZZLE',
      snapshot,
      candidateMove,
      bestMove,
    });

    if (response.type !== 'PUZZLE_VERIFIED') {
      throw new WorkerRequestError('INTERNAL_ERROR', 'Réponse de puzzle inattendue.');
    }
    return {
      isSolved: response.isSolved,
      bestScore: response.bestScore,
      candidateScore: response.candidateScore,
      explanationFr: response.explanationFr,
    };
  }

  /** Annule une requête spécifique ou toutes les requêtes en cours. */
  cancel(targetRequestId?: string): void {
    const ids = targetRequestId ? [targetRequestId] : Array.from(this.pending.keys());
    for (const id of ids) {
      const entry = this.pending.get(id);
      if (entry) {
        this.pending.delete(id);
        entry.reject(new WorkerRequestError('CANCELLED', 'Requête annulée.'));
      }
      if (this.worker !== null) {
        const cancelMsg: WorkerRequest = {
          requestId: this.nextRequestId('cancel'),
          type: 'CANCEL',
          targetRequestId: id,
        };
        this.worker.postMessage(cancelMsg);
      }
      if (this.latestAiRequestId === id) this.latestAiRequestId = null;
      if (this.latestReviewRequestId === id) this.latestReviewRequestId = null;
    }
  }

  /** Libère proprement le Web Worker et rejette les promesses en attente. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const err = new WorkerRequestError('CANCELLED', 'Le client worker a été fermé.');
    for (const [, entry] of this.pending) {
      entry.reject(err);
    }
    this.pending.clear();
    if (this.worker !== null) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
