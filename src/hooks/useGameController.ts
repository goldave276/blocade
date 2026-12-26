import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BoardSnapshot,
  CellCoord,
  GameConfig,
  GameState,
  Move,
  MoveRecord,
  PlayerId,
  ReviewedMove,
  ViewWallPlacement,
  WallPlacement,
} from '../types/game';
import {
  applyMove,
  createInitialBoard,
  fromSnapshot,
  toSnapshot,
} from '../engine/board';
import { shouldFlipBoard, viewToCanonicalWall } from '../engine/coords';
import {
  getLegalPawnMoves,
  getWinner,
  validateMove,
  validateWallPlacement,
} from '../engine/rules';
import {
  hapticInvalid,
  hapticPlaceWall,
  hapticTap,
  hapticVictory,
} from '../lib/haptics';
import {
  loadMistakePuzzles,
  loadSettings,
  saveSettings,
  upsertMistakePuzzlesFromReview,
} from '../lib/storage';
import { EngineWorkerClient, WorkerRequestError } from '../lib/workerClient';
import { getInitialClockTuple, useClock } from './useClock';

export const DEFAULT_GAME_CONFIG: GameConfig = {
  humanPlayer: 0,
  botProfile: 'strategist',
  botLevel: 'intermediate',
  clock: { type: 'bank', initialMs: 180_000 },
};

function createGameId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `game-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function createInitialEmptyState(config: GameConfig): GameState {
  const board = createInitialBoard();
  const snapshot = toSnapshot(board);
  return {
    gameId: createGameId(),
    phase: 'empty',
    config,
    snapshot,
    history: [],
    legalPawnMoves: getLegalPawnMoves(board, board.turn),
    clock: {
      remainingMs: getInitialClockTuple(config.clock),
      isLowTime: false,
      running: false,
    },
    winner: null,
    endReason: null,
    errorMessage: null,
    ghostWall: null,
    reviewProgress: null,
    reviewReport: null,
  };
}

export function buildWallOwnersFromHistory(
  history: readonly MoveRecord[],
): ReadonlyMap<string, PlayerId> {
  const map = new Map<string, PlayerId>();
  for (const record of history) {
    if (record.move.kind === 'wall') {
      const w = record.move.wall;
      map.set(`${w.row}:${w.col}:${w.orientation}`, record.player);
    }
  }
  return map;
}

export const MAX_HINTS_PER_GAME = 3;
export const MAX_UNDOS_PER_GAME = 3;

export interface UseGameControllerReturn {
  readonly state: GameState;
  readonly wallOwners: ReadonlyMap<string, PlayerId>;
  readonly mistakeCount: number;
  readonly hintsLeft: number;
  readonly undosLeft: number;
  readonly isHintLoading: boolean;
  readonly hintMove: Move | null;
  readonly hintMessageFr: string | null;
  readonly canUndo: boolean;
  readonly startGame: (config: GameConfig) => void;
  readonly resetToSetup: () => void;
  readonly movePawn: (to: CellCoord) => void;
  readonly previewWallAtView: (viewWall: ViewWallPlacement) => void;
  readonly placeWallDirect: (wall: WallPlacement) => boolean;
  readonly rotateGhostWall: () => void;
  readonly confirmGhostWall: () => void;
  readonly cancelGhostWall: () => void;
  readonly requestHint: () => void;
  readonly undoLastTurn: () => void;
  readonly resignGame: () => void;
  readonly triggerReview: () => void;
  readonly cancelReview: () => void;
  readonly replayFromReviewMove: (reviewedMove: ReviewedMove) => void;
  readonly retryOnError: () => void;
  readonly refreshMistakeCount: () => void;
}

export function useGameController(): UseGameControllerReturn {
  const [state, setState] = useState<GameState>(() => {
    const saved = loadSettings();
    return createInitialEmptyState(saved ?? DEFAULT_GAME_CONFIG);
  });

  const [mistakeCount, setMistakeCount] = useState<number>(
    () => loadMistakePuzzles().length,
  );
  const [hintsLeft, setHintsLeft] = useState<number>(MAX_HINTS_PER_GAME);
  const [undosLeft, setUndosLeft] = useState<number>(MAX_UNDOS_PER_GAME);
  const [isHintLoading, setIsHintLoading] = useState<boolean>(false);
  const [hintMove, setHintMove] = useState<Move | null>(null);
  const [hintMessageFr, setHintMessageFr] = useState<string | null>(null);
  const hintPlyRef = useRef<number | null>(null);
  const hintSessionRef = useRef<number>(0);

  const workerRef = useRef<EngineWorkerClient | null>(null);
  const gameSessionRef = useRef<number>(0);
  const reviewSessionRef = useRef<number>(0);
  const turnStartPerfRef = useRef<number>(performance.now());
  const stateRef = useRef<GameState>(state);
  stateRef.current = state;

  const getWorker = useCallback((): EngineWorkerClient => {
    if (workerRef.current === null) {
      workerRef.current = new EngineWorkerClient();
    }
    return workerRef.current;
  }, []);

  useEffect(() => {
    return () => {
      workerRef.current?.dispose();
      workerRef.current = null;
    };
  }, []);

  const refreshMistakeCount = useCallback(() => {
    setMistakeCount(loadMistakePuzzles().length);
  }, []);

  const handleTimeout = useCallback((timedOutPlayer: PlayerId) => {
    setState((prev) => {
      if (prev.phase !== 'ready' && prev.phase !== 'ai_thinking') {
        return prev;
      }
      gameSessionRef.current += 1;
      workerRef.current?.cancel();
      const winner: PlayerId = timedOutPlayer === 0 ? 1 : 0;
      if (winner === prev.config.humanPlayer) {
        hapticVictory();
      } else {
        hapticInvalid();
      }
      return {
        ...prev,
        phase: 'finished',
        winner,
        endReason: 'TIMEOUT',
        ghostWall: null,
      };
    });
  }, []);

  const clockRunning =
    (state.phase === 'ready' || state.phase === 'ai_thinking') &&
    state.config.clock.type !== 'unlimited';

  const { clockState, resetClock, syncTurnClock } = useClock({
    config: state.config.clock,
    activePlayer: state.snapshot.turn,
    running: clockRunning,
    onTimeout: handleTimeout,
  });

  const applyValidatedMove = useCallback(
    (move: Move) => {
      const current = stateRef.current;
      const board = fromSnapshot(current.snapshot);
      const validation = validateMove(board, move);
      if (!validation.legal) {
        hapticInvalid();
        setState((prev) => ({
          ...prev,
          errorMessage: validation.messageFr,
        }));
        return;
      }

      const mover = current.snapshot.turn;
      const nowPerf = performance.now();
      const spentMs = Math.max(0, Math.round(nowPerf - turnStartPerfRef.current));
      turnStartPerfRef.current = nowPerf;

      applyMove(board, move);
      const afterSnapshot = toSnapshot(board);
      const winner = getWinner(board);

      const record: MoveRecord = {
        ply: current.history.length,
        player: mover,
        move,
        before: current.snapshot,
        after: afterSnapshot,
        timestampMs: Date.now(),
        spentMs,
      };

      const nextHistory = [...current.history, record];
      hintSessionRef.current += 1;
      hintPlyRef.current = null;
      setIsHintLoading(false);
      setHintMove(null);
      setHintMessageFr(null);

      if (winner !== null) {
        if (winner === current.config.humanPlayer) {
          hapticVictory();
        } else {
          hapticInvalid();
        }
        setState((prev) => ({
          ...prev,
          phase: 'finished',
          snapshot: afterSnapshot,
          history: nextHistory,
          legalPawnMoves: [],
          winner,
          endReason: 'GOAL_REACHED',
          errorMessage: null,
          ghostWall: null,
        }));
        return;
      }

      const nextTurn = afterSnapshot.turn;
      const isHumanTurn = nextTurn === current.config.humanPlayer;
      syncTurnClock(nextTurn, current.config.clock);

      setState((prev) => ({
        ...prev,
        phase: isHumanTurn ? 'ready' : 'ai_thinking',
        snapshot: afterSnapshot,
        history: nextHistory,
        legalPawnMoves: isHumanTurn ? getLegalPawnMoves(board, nextTurn) : [],
        errorMessage: null,
        ghostWall: null,
      }));
    },
    [syncTurnClock],
  );

  const startGame = useCallback(
    (config: GameConfig) => {
      saveSettings(config);
      gameSessionRef.current += 1;
      reviewSessionRef.current += 1;
      workerRef.current?.cancel();

      const board = createInitialBoard();
      const snapshot = toSnapshot(board);
      const isHumanFirst = config.humanPlayer === 0;

      turnStartPerfRef.current = performance.now();
      resetClock(config.clock);
      hintSessionRef.current += 1;
      hintPlyRef.current = null;
      setHintsLeft(MAX_HINTS_PER_GAME);
      setUndosLeft(MAX_UNDOS_PER_GAME);
      setIsHintLoading(false);
      setHintMove(null);
      setHintMessageFr(null);

      setState({
        gameId: createGameId(),
        phase: isHumanFirst ? 'ready' : 'ai_thinking',
        config,
        snapshot,
        history: [],
        legalPawnMoves: isHumanFirst ? getLegalPawnMoves(board, 0) : [],
        clock: {
          remainingMs: getInitialClockTuple(config.clock),
          isLowTime: false,
          running: config.clock.type !== 'unlimited',
        },
        winner: null,
        endReason: null,
        errorMessage: null,
        ghostWall: null,
        reviewProgress: null,
        reviewReport: null,
      });
    },
    [resetClock],
  );

  const resetToSetup = useCallback(() => {
    gameSessionRef.current += 1;
    reviewSessionRef.current += 1;
    hintSessionRef.current += 1;
    hintPlyRef.current = null;
    workerRef.current?.cancel();
    const config = stateRef.current.config;
    resetClock(config.clock);
    setHintsLeft(MAX_HINTS_PER_GAME);
    setUndosLeft(MAX_UNDOS_PER_GAME);
    setIsHintLoading(false);
    setHintMove(null);
    setHintMessageFr(null);
    setState(createInitialEmptyState(config));
  }, [resetClock]);

  const movePawn = useCallback(
    (to: CellCoord) => {
      const current = stateRef.current;
      if (
        current.phase !== 'ready' ||
        current.snapshot.turn !== current.config.humanPlayer
      ) {
        return;
      }
      const move: Move = { kind: 'pawn', to };
      const board = fromSnapshot(current.snapshot);
      const validation = validateMove(board, move);
      if (!validation.legal) {
        hapticInvalid();
        setState((prev) => ({
          ...prev,
          errorMessage: validation.messageFr,
          ghostWall: null,
        }));
        return;
      }
      hapticTap();
      applyValidatedMove(move);
    },
    [applyValidatedMove],
  );

  const previewWallAtView = useCallback((viewWall: ViewWallPlacement) => {
    setState((prev) => {
      if (
        prev.phase !== 'ready' ||
        prev.snapshot.turn !== prev.config.humanPlayer
      ) {
        return prev;
      }
      const flip = shouldFlipBoard(prev.config.humanPlayer);
      const canonicalWall = viewToCanonicalWall(viewWall, flip);
      const board = fromSnapshot(prev.snapshot);
      const validation = validateWallPlacement(board, canonicalWall);
      return {
        ...prev,
        errorMessage: null,
        ghostWall: {
          viewWall,
          canonicalWall,
          validation,
        },
      };
    });
  }, []);

  const placeWallDirect = useCallback(
    (wall: WallPlacement): boolean => {
      const current = stateRef.current;
      if (
        current.phase !== 'ready' ||
        current.snapshot.turn !== current.config.humanPlayer
      ) {
        return false;
      }
      const board = fromSnapshot(current.snapshot);
      const validation = validateWallPlacement(board, wall);
      if (!validation.legal) {
        hapticInvalid();
        setState((prev) => ({
          ...prev,
          errorMessage: validation.messageFr,
          ghostWall: null,
        }));
        return false;
      }
      hapticPlaceWall();
      applyValidatedMove({ kind: 'wall', wall });
      return true;
    },
    [applyValidatedMove],
  );

  const rotateGhostWall = useCallback(() => {
    const current = stateRef.current;
    if (current.phase !== 'ready' || current.ghostWall === null) {
      return;
    }
    const nextOrientation =
      current.ghostWall.viewWall.orientation === 'H' ? 'V' : 'H';
    const nextViewWall = {
      row: current.ghostWall.viewWall.row,
      col: current.ghostWall.viewWall.col,
      orientation: nextOrientation,
    } as ViewWallPlacement;
    hapticTap();
    previewWallAtView(nextViewWall);
  }, [previewWallAtView]);

  const confirmGhostWall = useCallback(() => {
    const current = stateRef.current;
    if (
      current.phase !== 'ready' ||
      current.snapshot.turn !== current.config.humanPlayer ||
      current.ghostWall === null
    ) {
      return;
    }
    if (!current.ghostWall.validation.legal) {
      hapticInvalid();
      return;
    }
    hapticPlaceWall();
    applyValidatedMove({
      kind: 'wall',
      wall: current.ghostWall.canonicalWall,
    });
  }, [applyValidatedMove]);

  const cancelGhostWall = useCallback(() => {
    setState((prev) => {
      if (prev.ghostWall === null) return prev;
      return { ...prev, ghostWall: null, errorMessage: null };
    });
  }, []);

  const requestHint = useCallback(() => {
    const current = stateRef.current;
    if (
      current.phase !== 'ready' ||
      current.snapshot.turn !== current.config.humanPlayer ||
      isHintLoading ||
      hintsLeft <= 0
    ) {
      return;
    }

    const ply = current.history.length;
    if (hintPlyRef.current === ply && hintMove !== null) {
      // Évite de consommer un second indice sur le même coup
      hapticTap();
      return;
    }

    const sessionId = gameSessionRef.current;
    const hintSession = hintSessionRef.current + 1;
    hintSessionRef.current = hintSession;
    setIsHintLoading(true);
    setHintMessageFr('Calcul de l’indice…');
    hapticTap();

    const client = getWorker();
    void client
      .computeAiMove(current.snapshot, {
        profile: 'strategist',
        level: 'master',
      })
      .then((result) => {
        if (
          gameSessionRef.current !== sessionId ||
          hintSessionRef.current !== hintSession
        ) {
          return;
        }
        hintPlyRef.current = ply;
        setHintMove(result.bestMove);
        setHintsLeft((prev) => Math.max(0, prev - 1));
        setIsHintLoading(false);
        const msg =
          result.bestMove.kind === 'pawn'
            ? 'Indice : avancez sur la case dorée'
            : result.bestMove.wall.orientation === 'H'
              ? 'Indice : mur horizontal doré conseillé'
              : 'Indice : mur vertical doré conseillé';
        setHintMessageFr(msg);
      })
      .catch((err: unknown) => {
        if (
          gameSessionRef.current !== sessionId ||
          hintSessionRef.current !== hintSession
        ) {
          return;
        }
        setIsHintLoading(false);
        if (err instanceof WorkerRequestError && err.code === 'CANCELLED') {
          setHintMessageFr(null);
          return;
        }
        setHintMessageFr('Indice indisponible pour ce coup');
      });
  }, [getWorker, hintMove, hintsLeft, isHintLoading]);

  const undoLastTurn = useCallback(() => {
    const current = stateRef.current;
    if (
      current.phase !== 'ready' ||
      current.snapshot.turn !== current.config.humanPlayer ||
      undosLeft <= 0
    ) {
      return;
    }

    const humanPlayer = current.config.humanPlayer;
    let lastHumanIdx = -1;
    for (let i = current.history.length - 1; i >= 0; i -= 1) {
      const rec = current.history[i];
      if (rec && rec.player === humanPlayer) {
        lastHumanIdx = i;
        break;
      }
    }
    if (lastHumanIdx === -1) {
      return;
    }

    const targetRecord = current.history[lastHumanIdx];
    if (!targetRecord) {
      return;
    }

    gameSessionRef.current += 1;
    hintSessionRef.current += 1;
    hintPlyRef.current = null;
    workerRef.current?.cancel();

    const restoredSnapshot: BoardSnapshot = {
      ...targetRecord.before,
      turn: humanPlayer,
    };
    const board = fromSnapshot(restoredSnapshot);
    const legalPawnMoves = getLegalPawnMoves(board, humanPlayer);
    const truncatedHistory = current.history.slice(0, lastHumanIdx);

    turnStartPerfRef.current = performance.now();
    if (current.config.clock.type === 'per_move') {
      syncTurnClock(humanPlayer, current.config.clock);
    }

    setUndosLeft((prev) => Math.max(0, prev - 1));
    setIsHintLoading(false);
    setHintMove(null);
    setHintMessageFr(null);
    hapticTap();

    setState((prev) => ({
      ...prev,
      phase: 'ready',
      snapshot: restoredSnapshot,
      history: truncatedHistory,
      legalPawnMoves,
      winner: null,
      endReason: null,
      errorMessage: null,
      ghostWall: null,
    }));
  }, [syncTurnClock, undosLeft]);

  const resignGame = useCallback(() => {
    setState((prev) => {
      if (prev.phase !== 'ready' && prev.phase !== 'ai_thinking') {
        return prev;
      }
      gameSessionRef.current += 1;
      workerRef.current?.cancel();
      hapticInvalid();
      const aiPlayer: PlayerId = prev.config.humanPlayer === 0 ? 1 : 0;
      return {
        ...prev,
        phase: 'finished',
        winner: aiPlayer,
        endReason: 'RESIGNED',
        ghostWall: null,
        errorMessage: null,
      };
    });
  }, []);

  // Effet déclenchant le calcul IA quand c'est au tour du bot
  useEffect(() => {
    if (state.phase !== 'ai_thinking') {
      return;
    }

    const sessionId = gameSessionRef.current;
    const snapshot = state.snapshot;
    const config = state.config;
    const client = getWorker();

    let active = true;

    void client
      .computeAiMove(snapshot, {
        profile: config.botProfile,
        level: config.botLevel,
      })
      .then((result) => {
        if (!active || gameSessionRef.current !== sessionId) {
          return;
        }
        applyValidatedMove(result.bestMove);
      })
      .catch((err: unknown) => {
        if (!active || gameSessionRef.current !== sessionId) {
          return;
        }
        if (err instanceof WorkerRequestError && err.code === 'CANCELLED') {
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Erreur lors du calcul du coup de l’IA.';
        setState((prev) => ({
          ...prev,
          phase: 'error',
          errorMessage: message,
        }));
      });

    return () => {
      active = false;
    };
  }, [
    state.phase,
    state.gameId,
    state.history.length,
    state.snapshot,
    state.config,
    getWorker,
    applyValidatedMove,
  ]);

  const triggerReview = useCallback(() => {
    const current = stateRef.current;
    if (current.history.length === 0 || current.phase === 'reviewing') {
      return;
    }

    const reviewSession = reviewSessionRef.current + 1;
    reviewSessionRef.current = reviewSession;

    const totalHumanMoves = current.history.filter(
      (r) => r.player === current.config.humanPlayer,
    ).length;

    setState((prev) => ({
      ...prev,
      phase: 'reviewing',
      errorMessage: null,
      ghostWall: null,
      reviewProgress: {
        completed: 0,
        total: totalHumanMoves,
        percent: totalHumanMoves === 0 ? 100 : 0,
      },
    }));

    const client = getWorker();

    void client
      .analyzeGame(
        {
          gameId: current.gameId,
          humanPlayer: current.config.humanPlayer,
          botProfile: current.config.botProfile,
          botLevel: current.config.botLevel,
          history: current.history,
        },
        (progress) => {
          if (reviewSessionRef.current !== reviewSession) return;
          setState((prev) => {
            if (prev.phase !== 'reviewing') return prev;
            return {
              ...prev,
              reviewProgress: progress,
            };
          });
        },
      )
      .then((report) => {
        if (reviewSessionRef.current !== reviewSession) return;
        const updatedMistakes = upsertMistakePuzzlesFromReview(report);
        setMistakeCount(updatedMistakes.length);
        setState((prev) => ({
          ...prev,
          phase: prev.winner !== null ? 'finished' : 'ready',
          reviewProgress: null,
          reviewReport: report,
        }));
      })
      .catch((err: unknown) => {
        if (reviewSessionRef.current !== reviewSession) return;
        if (err instanceof WorkerRequestError && err.code === 'CANCELLED') {
          setState((prev) => ({
            ...prev,
            phase: prev.winner !== null ? 'finished' : 'ready',
            reviewProgress: null,
          }));
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Impossible de terminer l’analyse de partie.';
        setState((prev) => ({
          ...prev,
          phase: 'error',
          reviewProgress: null,
          errorMessage: message,
        }));
      });
  }, [getWorker]);

  const cancelReview = useCallback(() => {
    reviewSessionRef.current += 1;
    workerRef.current?.cancel();
    setState((prev) => {
      if (prev.phase !== 'reviewing') return prev;
      return {
        ...prev,
        phase: prev.winner !== null ? 'finished' : 'ready',
        reviewProgress: null,
      };
    });
  }, []);

  const replayFromReviewMove = useCallback(
    (reviewedMove: ReviewedMove) => {
      gameSessionRef.current += 1;
      reviewSessionRef.current += 1;
      workerRef.current?.cancel();

      const current = stateRef.current;
      const report = current.reviewReport;
      const humanPlayer = report?.humanPlayer ?? current.config.humanPlayer;
      const nextConfig: GameConfig = {
        humanPlayer,
        botProfile: report?.botProfile ?? current.config.botProfile,
        botLevel: report?.botLevel ?? current.config.botLevel,
        clock: current.config.clock,
      };

      const nextSnapshot: BoardSnapshot = {
        ...reviewedMove.snapshotBefore,
        turn: humanPlayer,
      };
      const board = fromSnapshot(nextSnapshot);
      const legalPawnMoves = getLegalPawnMoves(board, humanPlayer);

      const isSameGame = report !== null && report.gameId === current.gameId;
      const truncatedHistory = isSameGame
        ? current.history.slice(0, reviewedMove.ply)
        : [];

      turnStartPerfRef.current = performance.now();
      resetClock(nextConfig.clock);
      hintSessionRef.current += 1;
      hintPlyRef.current = null;
      setHintsLeft(MAX_HINTS_PER_GAME);
      setUndosLeft(MAX_UNDOS_PER_GAME);
      setIsHintLoading(false);
      setHintMove(null);
      setHintMessageFr(null);
      hapticTap();

      setState((prev) => ({
        ...prev,
        gameId: createGameId(),
        phase: 'ready',
        config: nextConfig,
        snapshot: nextSnapshot,
        history: truncatedHistory,
        legalPawnMoves,
        winner: null,
        endReason: null,
        errorMessage: null,
        ghostWall: null,
        reviewProgress: null,
        reviewReport: prev.reviewReport,
      }));
    },
    [resetClock],
  );

  const retryOnError = useCallback(() => {
    setState((prev) => {
      if (prev.phase !== 'error') return prev;
      if (prev.winner !== null) {
        return { ...prev, phase: 'finished', errorMessage: null };
      }
      const isHumanTurn = prev.snapshot.turn === prev.config.humanPlayer;
      const board = fromSnapshot(prev.snapshot);
      return {
        ...prev,
        phase: isHumanTurn ? 'ready' : 'ai_thinking',
        legalPawnMoves: isHumanTurn
          ? getLegalPawnMoves(board, prev.snapshot.turn)
          : [],
        errorMessage: null,
      };
    });
  }, []);

  const mergedState = useMemo<GameState>(
    () => ({
      ...state,
      clock: clockState,
    }),
    [state, clockState],
  );

  const wallOwners = useMemo(
    () => buildWallOwnersFromHistory(state.history),
    [state.history],
  );

  const canUndo = useMemo(() => {
    if (
      state.phase !== 'ready' ||
      state.snapshot.turn !== state.config.humanPlayer ||
      undosLeft <= 0
    ) {
      return false;
    }
    return state.history.some((r) => r.player === state.config.humanPlayer);
  }, [state.phase, state.snapshot.turn, state.config.humanPlayer, state.history, undosLeft]);

  return {
    state: mergedState,
    wallOwners,
    mistakeCount,
    hintsLeft,
    undosLeft,
    isHintLoading,
    hintMove,
    hintMessageFr,
    canUndo,
    startGame,
    resetToSetup,
    movePawn,
    previewWallAtView,
    placeWallDirect,
    rotateGhostWall,
    confirmGhostWall,
    cancelGhostWall,
    requestHint,
    undoLastTurn,
    resignGame,
    triggerReview,
    cancelReview,
    replayFromReviewMove,
    retryOnError,
    refreshMistakeCount,
  };
}
