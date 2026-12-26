import React from 'react';
import { Bot, Clock } from 'lucide-react';
import type { BotLevel } from '../types/game';
import { formatClockMs } from '../hooks/useClock';

export const BOT_ELO_BY_LEVEL: Readonly<Record<BotLevel, number>> = {
  beginner: 950,
  intermediate: 1320,
  master: 1680,
};

export interface ClockBarProps {
  readonly variant: 'human' | 'ai';
  readonly label: string;
  readonly botLevel?: BotLevel;
  readonly isActive: boolean;
  readonly wallsLeft: number;
  readonly remainingMs: number;
  readonly isLowTime: boolean;
  readonly bfsDistance?: number | null;
  readonly statusMessage?: string | null;
  readonly statusIsError?: boolean;
}

const WALL_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export const ClockBar: React.FC<ClockBarProps> = ({
  variant,
  label,
  botLevel,
  isActive,
  wallsLeft,
  remainingMs,
  isLowTime,
  bfsDistance = null,
  statusMessage = null,
  statusIsError = false,
}) => {
  const isHuman = variant === 'human';
  const showUrgentPulse = isActive && isLowTime;
  const formattedTime = formatClockMs(remainingMs);
  const isUnlimited = !Number.isFinite(remainingMs);
  const elo = botLevel ? BOT_ELO_BY_LEVEL[botLevel] : null;

  const wallPills = (
    <div
      className="flex items-center gap-[3px]"
      aria-label={`${wallsLeft} murs restants`}
      title={`${wallsLeft} murs restants`}
    >
      {WALL_SLOTS.map((slot) => (
        <span
          key={slot}
          className={`w-[5px] h-[14px] rounded-[2px] transition-colors ${
            slot < wallsLeft ? 'bg-[#e8e2d5]' : 'bg-[#3a362f]/60'
          }`}
        />
      ))}
    </div>
  );

  const clockPill = !isUnlimited ? (
    <div
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-mono font-bold tabular-nums border ${
        showUrgentPulse
          ? 'bg-[#521f1b] border-[#e84a3f] text-[#ffaba1] animate-pulse'
          : isActive
            ? 'bg-[#26231e] border-[#4e4940] text-[#f3efe6]'
            : 'bg-[#1a1815] border-[#2e2b25] text-[#9c9588]'
      }`}
    >
      <Clock className="h-2.5 w-2.5 shrink-0 opacity-80" />
      <span>{formattedTime}</span>
    </div>
  ) : null;

  if (!isHuman) {
    // En-tête adversaire (IA) collé au-dessus de la grille
    return (
      <div
        className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 border transition-colors ${
          isActive
            ? 'bg-[#261d1b] border-[#e84a3f]/60'
            : 'bg-[#1e1c18] border-[#3a362f]'
        }`}
      >
        {/* Gauche : Avatar rond + nom + Elo + pill chrono + BFS */}
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`relative h-7 w-7 rounded-full flex items-center justify-center shrink-0 border ${
              isActive
                ? 'bg-[#e84a3f]/25 border-[#ff8a80] text-[#ffaba1]'
                : 'bg-[#2c2220] border-[#52332a] text-[#e84a3f]'
            }`}
          >
            <Bot className="h-4 w-4" />
            {isActive && (
              <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-[#e84a3f] animate-ping" />
            )}
          </div>

          <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
            <span className="truncate text-xs font-bold text-[#f3efe6]">
              {label}
            </span>
            {elo !== null && (
              <span className="rounded-md bg-[#26231e] border border-[#3a362f] px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[#cfc7b8]">
                {elo}
              </span>
            )}
            {clockPill}
            {bfsDistance !== null && bfsDistance >= 0 && (
              <span className="rounded-md bg-[#e84a3f]/15 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[#ff8a80]">
                {bfsDistance} c.
              </span>
            )}
          </div>
        </div>

        {/* Droite : 10 pastilles verticales crème */}
        <div className="shrink-0">{wallPills}</div>
      </div>
    );
  }

  // Pied de plateau humain collé juste sous la grille
  const wallWord = wallsLeft <= 1 ? 'restant' : 'restants';

  return (
    <div
      className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 border transition-colors ${
        statusIsError
          ? 'bg-[#2b1a18] border-[#e84a3f]/70'
          : isActive
            ? 'bg-[#1b2418] border-[#5fd43f]/55'
            : 'bg-[#1e1c18] border-[#3a362f]'
      }`}
    >
      {/* Gauche : 10 pastilles verticales crème + "{wallsLeft} restants" */}
      <div className="flex items-center gap-2 shrink-0">
        {wallPills}
        <span className="text-[11px] font-semibold tabular-nums text-[#cfc7b8]">
          {wallsLeft} {wallWord}
        </span>
      </div>

      {/* Droite : chrono + BFS + aide contextuelle concise ou raison erreur rouge */}
      <div className="flex items-center gap-1.5 min-w-0 justify-end">
        {bfsDistance !== null && bfsDistance >= 0 && (
          <span className="rounded-md bg-[#5fd43f]/15 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[#96f576] shrink-0">
            {bfsDistance} c.
          </span>
        )}
        {clockPill}
        {statusMessage && (
          <span
            role={statusIsError ? 'alert' : undefined}
            className={`truncate text-[11px] font-medium ${
              statusIsError ? 'text-[#ffaba1]' : 'text-[#a8a092]'
            }`}
          >
            {statusMessage}
          </span>
        )}
      </div>
    </div>
  );
};
