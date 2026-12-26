// src/engine/worker.ts — Web Worker ES Module (IA, Game Review, Vérification Puzzle, CANCEL)

/// <reference lib="webworker" />

import type { WorkerRequest, WorkerResponse } from '../types/game';
import { fromSnapshot, movesEqual } from './board';
import {
  createTranspositionTable,
  DEFAULT_TT_SIZE,
  evaluateFixedMove,
  findBestMove,
} from './ai';
import { analyzeGameAsync } from './review';
import { validateMove } from './rules';

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

const sharedTt = createTranspositionTable(DEFAULT_TT_SIZE);
const cancelledIds = new Set<string>();
let activeRequestId: string | null = null;

function post(message: WorkerResponse): void {
  workerScope.postMessage(message);
}

function isCancelled(requestId: string): boolean {
  return cancelledIds.has(requestId) || (activeRequestId !== null && activeRequestId !== requestId);
}

async function handleRequest(req: WorkerRequest): Promise<void> {
  if (req.type === 'CANCEL') {
    cancelledIds.add(req.targetRequestId);
    if (activeRequestId === req.targetRequestId) {
      activeRequestId = null;
    }
    post({ requestId: req.targetRequestId, type: 'CANCELLED' });
    return;
  }

  activeRequestId = req.requestId;
  cancelledIds.delete(req.requestId);

  try {
    switch (req.type) {
      case 'COMPUTE_AI_MOVE': {
        const board = fromSnapshot(req.snapshot);
        const result = findBestMove(board, req.options, sharedTt);
        if (isCancelled(req.requestId)) {
          post({ requestId: req.requestId, type: 'CANCELLED' });
          return;
        }
        post({
          requestId: req.requestId,
          type: 'AI_MOVE_RESULT',
          result,
        });
        return;
      }

      case 'ANALYZE_GAME': {
        const report = await analyzeGameAsync(
          {
            gameId: req.gameId,
            humanPlayer: req.humanPlayer,
            botProfile: req.botProfile,
            botLevel: req.botLevel,
            history: req.history,
            depthCap: req.depthCap,
            perMoveBudgetMs: req.perMoveBudgetMs,
          },
          (progress) => {
            if (!isCancelled(req.requestId)) {
              post({
                requestId: req.requestId,
                type: 'REVIEW_PROGRESS',
                progress,
              });
            }
          },
          () => isCancelled(req.requestId),
        );

        if (report === null || isCancelled(req.requestId)) {
          post({ requestId: req.requestId, type: 'CANCELLED' });
          return;
        }

        post({
          requestId: req.requestId,
          type: 'REVIEW_RESULT',
          report,
        });
        return;
      }

      case 'VERIFY_PUZZLE': {
        const board = fromSnapshot(req.snapshot);
        const validation = validateMove(board, req.candidateMove);
        if (!validation.legal) {
          post({
            requestId: req.requestId,
            type: 'PUZZLE_VERIFIED',
            isSolved: false,
            bestScore: 0,
            candidateScore: -1000,
            explanationFr: validation.messageFr,
          });
          return;
        }

        const bestScore = evaluateFixedMove(board, req.bestMove, 2, sharedTt);
        const isExactBest = movesEqual(req.candidateMove, req.bestMove);
        const candidateScore = isExactBest
          ? bestScore
          : evaluateFixedMove(board, req.candidateMove, 2, sharedTt);

        const isSolved = isExactBest || bestScore - candidateScore <= 0.15;
        const delta = Math.max(0, bestScore - candidateScore);
        const explanationFr = isSolved
          ? 'Exact ! Vous avez trouvé le coup optimal.'
          : `Pas tout à fait : ce coup perd environ ${delta.toFixed(2).replace('.', ',')} cases par rapport à la solution.`;

        if (isCancelled(req.requestId)) {
          post({ requestId: req.requestId, type: 'CANCELLED' });
          return;
        }

        post({
          requestId: req.requestId,
          type: 'PUZZLE_VERIFIED',
          isSolved,
          bestScore,
          candidateScore,
          explanationFr,
        });
        return;
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur interne du moteur.';
    post({
      requestId: req.requestId,
      type: 'ERROR',
      code: 'INTERNAL_ERROR',
      message,
    });
  } finally {
    if (activeRequestId === req.requestId) {
      activeRequestId = null;
    }
    cancelledIds.delete(req.requestId);
  }
}

workerScope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  void handleRequest(event.data);
};
