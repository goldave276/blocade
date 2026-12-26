import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClockConfig, ClockState, PlayerId } from '../types/game';

export const LOW_TIME_THRESHOLD_MS = 5000;

export function getInitialClockTuple(config: ClockConfig): [number, number] {
  if (config.type === 'unlimited') {
    return [Infinity, Infinity];
  }
  if (config.type === 'bank') {
    return [config.initialMs, config.initialMs];
  }
  return [config.moveMs, config.moveMs];
}

export function formatClockMs(ms: number): string {
  if (!Number.isFinite(ms)) {
    return '∞';
  }
  const clamped = Math.max(0, ms);
  if (clamped < LOW_TIME_THRESHOLD_MS) {
    const tenths = Math.ceil(clamped / 100) / 10;
    return `${tenths.toFixed(1)}s`;
  }
  const totalSeconds = Math.ceil(clamped / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export interface UseClockParams {
  readonly config: ClockConfig;
  readonly activePlayer: PlayerId;
  readonly running: boolean;
  readonly onTimeout: (player: PlayerId) => void;
}

export interface UseClockReturn {
  readonly clockState: ClockState;
  readonly resetClock: (nextConfig?: ClockConfig) => void;
  readonly syncTurnClock: (nextPlayer: PlayerId, nextConfig?: ClockConfig) => void;
}

function computeIsLowTime(
  remaining: readonly [number, number],
  activePlayer: PlayerId,
  config: ClockConfig,
): boolean {
  if (config.type === 'unlimited') {
    return false;
  }
  const activeMs = remaining[activePlayer];
  return Number.isFinite(activeMs) && activeMs < LOW_TIME_THRESHOLD_MS;
}

/**
 * Horloge monotone basée sur `performance.now()` pour éviter la dérive
 * sur WebView Android et navigateurs mobiles.
 */
export function useClock({
  config,
  activePlayer,
  running,
  onTimeout,
}: UseClockParams): UseClockReturn {
  const remainingRef = useRef<[number, number]>(getInitialClockTuple(config));
  const lastTickRef = useRef<number>(0);
  const timedOutRef = useRef<boolean>(false);
  const configRef = useRef<ClockConfig>(config);
  configRef.current = config;

  const onTimeoutRef = useRef(onTimeout);
  onTimeoutRef.current = onTimeout;

  const [clockState, setClockState] = useState<ClockState>(() => ({
    remainingMs: getInitialClockTuple(config),
    isLowTime: false,
    running: false,
  }));

  const resetClock = useCallback(
    (nextConfig?: ClockConfig) => {
      const targetConfig = nextConfig ?? configRef.current;
      configRef.current = targetConfig;
      const initial = getInitialClockTuple(targetConfig);
      remainingRef.current = initial;
      lastTickRef.current = performance.now();
      timedOutRef.current = false;
      setClockState({
        remainingMs: [initial[0], initial[1]],
        isLowTime: false,
        running: false,
      });
    },
    [],
  );

  const syncTurnClock = useCallback(
    (nextPlayer: PlayerId, nextConfig?: ClockConfig) => {
      const targetConfig = nextConfig ?? configRef.current;
      configRef.current = targetConfig;
      lastTickRef.current = performance.now();
      timedOutRef.current = false;

      if (targetConfig.type === 'per_move') {
        const nextTuple: [number, number] = [
          remainingRef.current[0],
          remainingRef.current[1],
        ];
        nextTuple[nextPlayer] = targetConfig.moveMs;
        remainingRef.current = nextTuple;
      }

      const snap = remainingRef.current;
      setClockState({
        remainingMs: [snap[0], snap[1]],
        isLowTime: computeIsLowTime(snap, nextPlayer, targetConfig),
        running: targetConfig.type !== 'unlimited',
      });
    },
    [],
  );

  useEffect(() => {
    if (!running || config.type === 'unlimited') {
      const snap = remainingRef.current;
      setClockState({
        remainingMs: [snap[0], snap[1]],
        isLowTime: computeIsLowTime(snap, activePlayer, config),
        running: false,
      });
      return;
    }

    lastTickRef.current = performance.now();
    const snapOnStart = remainingRef.current;
    setClockState({
      remainingMs: [snapOnStart[0], snapOnStart[1]],
      isLowTime: computeIsLowTime(snapOnStart, activePlayer, config),
      running: true,
    });

    const intervalId = window.setInterval(() => {
      const now = performance.now();
      const elapsed = Math.max(0, now - lastTickRef.current);
      lastTickRef.current = now;

      const prevTuple = remainingRef.current;
      const currentMs = prevTuple[activePlayer];
      if (!Number.isFinite(currentMs)) {
        return;
      }

      const nextMs = Math.max(0, currentMs - elapsed);
      const nextTuple: [number, number] = [prevTuple[0], prevTuple[1]];
      nextTuple[activePlayer] = nextMs;
      remainingRef.current = nextTuple;

      if (nextMs <= 0 && !timedOutRef.current) {
        timedOutRef.current = true;
        setClockState({
          remainingMs: [nextTuple[0], nextTuple[1]],
          isLowTime: true,
          running: false,
        });
        window.clearInterval(intervalId);
        onTimeoutRef.current(activePlayer);
        return;
      }

      const prevDisplayed =
        currentMs < LOW_TIME_THRESHOLD_MS
          ? Math.ceil(currentMs / 100)
          : Math.ceil(currentMs / 1000);
      const nextDisplayed =
        nextMs < LOW_TIME_THRESHOLD_MS
          ? Math.ceil(nextMs / 100)
          : Math.ceil(nextMs / 1000);

      if (prevDisplayed !== nextDisplayed || nextMs < LOW_TIME_THRESHOLD_MS) {
        setClockState({
          remainingMs: [nextTuple[0], nextTuple[1]],
          isLowTime: computeIsLowTime(nextTuple, activePlayer, config),
          running: true,
        });
      }
    }, 80);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [running, activePlayer, config]);

  return {
    clockState,
    resetClock,
    syncTurnClock,
  };
}
