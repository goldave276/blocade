import { describe, expect, it } from 'vitest';
import {
  analyzeGameAsync,
  buildExplanationFr,
  classifyEvalLoss,
  computeMoveAccuracy,
  computeTacticalMetricsAfter,
} from '../review';
import { applyMove, createInitialBoard, fromSnapshot, toSnapshot } from '../board';
import type { Move, MoveRecord, ReviewProgress } from '../../types/game';

function buildHistory(moves: readonly Move[]): MoveRecord[] {
  const board = createInitialBoard();
  const records: MoveRecord[] = [];

  for (let ply = 0; ply < moves.length; ply += 1) {
    const move = moves[ply];
    if (!move) continue;
    const player = board.turn;
    const before = toSnapshot(board);
    applyMove(board, move);
    const after = toSnapshot(board);
    records.push({
      ply,
      player,
      move,
      before,
      after,
      timestampMs: 1_700_000_000_000 + ply * 1000,
      spentMs: 800,
    });
  }

  return records;
}

describe('review', () => {
  it('classe correctement les pertes aux frontières exactes de classifyEvalLoss', () => {
    expect(classifyEvalLoss(0, false)).toBe('best');
    expect(classifyEvalLoss(0.12, false)).toBe('best');
    expect(classifyEvalLoss(0.121, false)).toBe('good');
    expect(classifyEvalLoss(0.45, false)).toBe('good');
    expect(classifyEvalLoss(0.451, false)).toBe('inaccuracy');
    expect(classifyEvalLoss(1.0, false)).toBe('inaccuracy');
    expect(classifyEvalLoss(1.001, false)).toBe('mistake');
    expect(classifyEvalLoss(2.0, false)).toBe('mistake');
    expect(classifyEvalLoss(2.001, false)).toBe('blunder');
    expect(classifyEvalLoss(2.5, false)).toBe('blunder');

    // Même avec perte numérique résiduelle, isBestMove=true retourne 'best'
    expect(classifyEvalLoss(0.9, true)).toBe('best');
  });

  it('calcule computeMoveAccuracy borné dans [0, 100] et décroissant', () => {
    expect(computeMoveAccuracy(-1)).toBe(100);
    expect(computeMoveAccuracy(0)).toBe(100);
    expect(computeMoveAccuracy(1000)).toBe(0);

    const losses = [0, 0.12, 0.45, 1.0, 2.0, 4.0, 8.0];
    let prev = 101;
    for (const loss of losses) {
      const acc = computeMoveAccuracy(loss);
      expect(acc).toBeGreaterThanOrEqual(0);
      expect(acc).toBeLessThanOrEqual(100);
      expect(acc).toBeLessThanOrEqual(prev);
      prev = acc;
    }
    expect(computeMoveAccuracy(2.0)).toBeLessThan(computeMoveAccuracy(0.12));
  });

  it('génère des explications françaises riches et chiffrées avec buildExplanationFr', () => {
    // Cas 1 : saut gagnant / saut manqué
    const jumpBoard = fromSnapshot({
      pawns: [
        { row: 4, col: 4 },
        { row: 3, col: 4 },
      ],
      wallsLeft: [5, 5],
      walls: [],
      turn: 0,
    });
    const jumpMove: Move = { kind: 'pawn', to: { row: 2, col: 4 } };
    const slowMove: Move = { kind: 'pawn', to: { row: 4, col: 3 } };

    const metricsJump = computeTacticalMetricsAfter(jumpBoard, jumpMove, 0);
    const metricsSlow = computeTacticalMetricsAfter(jumpBoard, slowMove, 0);

    const bestJumpText = buildExplanationFr({
      playedMove: jumpMove,
      bestMove: jumpMove,
      quality: 'best',
      evalLoss: 0,
      metricsBeforeOppDist: 5,
      metricsBeforeMyDist: 4,
      metricsPlayed: metricsJump,
      metricsBest: metricsJump,
    });
    expect(bestJumpText.length).toBeGreaterThan(15);
    expect(bestJumpText.toLowerCase()).toContain('saut');

    const missedJumpText = buildExplanationFr({
      playedMove: slowMove,
      bestMove: jumpMove,
      quality: 'blunder',
      evalLoss: 2.35,
      metricsBeforeOppDist: 5,
      metricsBeforeMyDist: 4,
      metricsPlayed: metricsSlow,
      metricsBest: metricsJump,
    });
    expect(missedJumpText.toLowerCase()).toContain('saut');
    expect(missedJumpText).toContain('2,35');

    // Cas 2 : mur peu rentable (gaspillage)
    const openBoard = createInitialBoard();
    const wastedWall: Move = { kind: 'wall', wall: { row: 7, col: 0, orientation: 'H' } };
    const advanceMove: Move = { kind: 'pawn', to: { row: 7, col: 4 } };

    const wastedWallText = buildExplanationFr({
      playedMove: wastedWall,
      bestMove: advanceMove,
      quality: 'mistake',
      evalLoss: 1.45,
      metricsBeforeOppDist: 8,
      metricsBeforeMyDist: 8,
      metricsPlayed: computeTacticalMetricsAfter(openBoard, wastedWall, 0),
      metricsBest: computeTacticalMetricsAfter(openBoard, advanceMove, 0),
    });
    expect(wastedWallText.toLowerCase()).toContain('mur');
    expect(wastedWallText).toContain('1,45');
  });

  it('produit un rapport cohérent avec progression jusqu’à 100% via analyzeGameAsync', async () => {
    const history = buildHistory([
      { kind: 'pawn', to: { row: 7, col: 4 } },
      { kind: 'pawn', to: { row: 1, col: 4 } },
      { kind: 'pawn', to: { row: 8, col: 4 } }, // recul sous-optimal
      { kind: 'pawn', to: { row: 2, col: 4 } },
    ]);

    const progressEvents: ReviewProgress[] = [];

    const report = await analyzeGameAsync(
      {
        gameId: 'test-game-1',
        humanPlayer: 0,
        botProfile: 'strategist',
        botLevel: 'intermediate',
        history,
        depthCap: 2,
        perMoveBudgetMs: 120,
      },
      (progress) => {
        progressEvents.push(progress);
      },
    );

    expect(report).not.toBeNull();
    if (!report) return;

    expect(report.gameId).toBe('test-game-1');
    expect(report.humanPlayer).toBe(0);
    expect(report.summary.totalHumanMoves).toBe(2);
    expect(report.summary.accuracy).toBeGreaterThanOrEqual(0);
    expect(report.summary.accuracy).toBeLessThanOrEqual(100);
    expect(report.moves).toHaveLength(2);
    expect(report.evalCurve).toHaveLength(4);

    // Vérifie la cohérence du décompte des qualités
    const totalCounted =
      report.summary.counts.best +
      report.summary.counts.good +
      report.summary.counts.inaccuracy +
      report.summary.counts.mistake +
      report.summary.counts.blunder;
    expect(totalCounted).toBe(2);

    // Vérifie la progression jusqu'à 100%
    expect(progressEvents).toHaveLength(2);
    expect(progressEvents[0]?.percent).toBe(50);
    expect(progressEvents[1]?.completed).toBe(2);
    expect(progressEvents[1]?.total).toBe(2);
    expect(progressEvents[1]?.percent).toBe(100);

    for (const m of report.moves) {
      expect(m.explanationFr.trim().length).toBeGreaterThan(0);
      expect(m.accuracy).toBeGreaterThanOrEqual(0);
      expect(m.accuracy).toBeLessThanOrEqual(100);
      expect(m.evalLoss).toBeGreaterThanOrEqual(0);
    }
  });

  it('respecte isCancelled() => true et retourne null immédiatement ou en cours d’analyse', async () => {
    const history = buildHistory([
      { kind: 'pawn', to: { row: 7, col: 4 } },
      { kind: 'pawn', to: { row: 1, col: 4 } },
      { kind: 'pawn', to: { row: 6, col: 4 } },
      { kind: 'pawn', to: { row: 2, col: 4 } },
    ]);

    const immediateCancel = await analyzeGameAsync(
      {
        gameId: 'cancel-1',
        humanPlayer: 0,
        botProfile: 'rusher',
        botLevel: 'beginner',
        history,
        depthCap: 2,
        perMoveBudgetMs: 80,
      },
      undefined,
      () => true,
    );
    expect(immediateCancel).toBeNull();

    let checks = 0;
    const midCancel = await analyzeGameAsync(
      {
        gameId: 'cancel-2',
        humanPlayer: 0,
        botProfile: 'rusher',
        botLevel: 'beginner',
        history,
        depthCap: 2,
        perMoveBudgetMs: 80,
      },
      undefined,
      () => {
        checks += 1;
        return checks >= 3;
      },
    );
    expect(midCancel).toBeNull();
  });
});
