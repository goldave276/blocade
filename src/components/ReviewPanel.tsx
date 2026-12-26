import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import type {
  GameReviewReport,
  MoveQuality,
  PlayerId,
  ReviewProgress,
  ReviewedMove,
} from '../types/game';
import { Board } from './Board';

export interface ReviewPanelProps {
  readonly isAnalyzing: boolean;
  readonly progress: ReviewProgress | null;
  readonly report: GameReviewReport | null;
  readonly hasHistory: boolean;
  readonly showXRay: boolean;
  readonly onTriggerReview: () => void;
  readonly onCancelReview: () => void;
  readonly onReplayFromMove: (reviewedMove: ReviewedMove) => void;
  readonly onGoToPlay: () => void;
}

const QUALITY_META: Readonly<
  Record<
    MoveQuality,
    {
      readonly label: string;
      readonly badgeClass: string;
      readonly dotColor: string;
    }
  >
> = {
  best: {
    label: 'Meilleur',
    badgeClass: 'bg-[#5fd43f]/15 text-[#96f576] border-[#5fd43f]/45',
    dotColor: '#5fd43f',
  },
  good: {
    label: 'Bon',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
    dotColor: '#38bdf8',
  },
  inaccuracy: {
    label: 'Imprécision',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    dotColor: '#f59e0b',
  },
  mistake: {
    label: 'Erreur',
    badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/40',
    dotColor: '#f97316',
  },
  blunder: {
    label: 'Gaffe',
    badgeClass: 'bg-[#e84a3f]/20 text-[#ffaba1] border-[#e84a3f]/50',
    dotColor: '#e84a3f',
  },
};

const QUALITY_ORDER: readonly MoveQuality[] = [
  'best',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
];

function clampAdvantage(val: number): number {
  return Math.max(-8, Math.min(8, val));
}

export const ReviewPanel: React.FC<ReviewPanelProps> = ({
  isAnalyzing,
  progress,
  report,
  hasHistory,
  showXRay,
  onTriggerReview,
  onCancelReview,
  onReplayFromMove,
  onGoToPlay,
}) => {
  const [selectedIndex, setSelectedIndex] = useState<number>(0);

  useEffect(() => {
    if (!report || report.moves.length === 0) {
      setSelectedIndex(0);
      return;
    }
    const firstKeyErrorIdx = report.moves.findIndex(
      (m) => m.quality === 'blunder' || m.quality === 'mistake',
    );
    setSelectedIndex(firstKeyErrorIdx >= 0 ? firstKeyErrorIdx : 0);
  }, [report]);

  const plyToMoveIndex = useMemo(() => {
    const map = new Map<number, number>();
    if (!report) return map;
    report.moves.forEach((m, idx) => {
      map.set(m.ply, idx);
    });
    return map;
  }, [report]);

  // Déduit les propriétaires des murs pour colorer vert (humain) vs rouge (IA)
  const reviewWallOwners = useMemo(() => {
    const map = new Map<string, PlayerId>();
    if (!report) return map;
    const aiPlayer: PlayerId = report.humanPlayer === 0 ? 1 : 0;
    const humanWallKeys = new Set<string>();
    for (const m of report.moves) {
      if (m.playedMove.kind === 'wall') {
        const w = m.playedMove.wall;
        humanWallKeys.add(`${w.row}:${w.col}:${w.orientation}`);
      }
    }
    for (const m of report.moves) {
      for (const w of m.snapshotBefore.walls) {
        const key = `${w.row}:${w.col}:${w.orientation}`;
        if (!map.has(key)) {
          map.set(
            key,
            humanWallKeys.has(key) ? report.humanPlayer : aiPlayer,
          );
        }
      }
    }
    return map;
  }, [report]);

  // État 1 : Analyse en cours
  if (isAnalyzing) {
    const percent = progress?.percent ?? 0;
    const completed = progress?.completed ?? 0;
    const total = progress?.total ?? 0;

    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-2xl bg-[#1e1c18] border border-[#3a362f] p-5 text-center space-y-4 shadow-xl">
          <div className="mx-auto h-11 w-11 rounded-full bg-[#5fd43f]/15 border border-[#5fd43f]/40 flex items-center justify-center">
            <BarChart3 className="h-5 w-5 text-[#5fd43f] animate-pulse" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#f3efe6]">
              Analyse tactique en cours…
            </h2>
            <p className="text-xs text-[#a8a092] mt-1">
              {completed} / {total} coups évalués par le moteur
            </p>
          </div>

          <div className="w-full h-3 rounded-full bg-[#26231e] overflow-hidden border border-[#3a362f]">
            <div
              className="h-full bg-[#52b74a] transition-all duration-200"
              style={{ width: `${percent}%` }}
            />
          </div>
          <div className="text-xs font-bold tabular-nums text-[#96f576]">
            {percent}%
          </div>

          <button
            type="button"
            onClick={onCancelReview}
            className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-[#26231e] hover:bg-[#33302b] border border-[#3a362f] text-xs font-semibold text-[#f3efe6] transition"
          >
            <X className="h-4 w-4 text-[#e84a3f]" />
            <span>Annuler l’analyse</span>
          </button>
        </div>
      </div>
    );
  }

  // État 2 : Aucun rapport disponible
  if (!report) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-2xl bg-[#1e1c18] border border-[#3a362f] p-5 text-center space-y-3">
          <div className="mx-auto h-11 w-11 rounded-full bg-[#26231e] border border-[#3a362f] flex items-center justify-center">
            <BarChart3 className="h-5 w-5 text-[#a8a092]" />
          </div>
          <h2 className="text-sm font-bold text-[#f3efe6]">
            Game Review tactique
          </h2>
          <p className="text-xs text-[#a8a092] leading-relaxed">
            {hasHistory
              ? 'Évaluez chaque coup joué, visualisez vos imprécisions sur la courbe d’avantage et rejouez vos erreurs clés.'
              : 'Jouez une partie pour débloquer l’analyse coup par coup.'}
          </p>
          {hasHistory ? (
            <button
              type="button"
              onClick={onTriggerReview}
              className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-full bg-[#52b74a] hover:bg-[#5fd43f] text-sm font-extrabold text-[#0c1a0a] transition"
            >
              <BarChart3 className="h-4 w-4" />
              <span>Analyser la partie</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onGoToPlay}
              className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-[#26231e] hover:bg-[#33302b] border border-[#3a362f] text-xs font-bold text-[#f3efe6] transition"
            >
              <Play className="h-4 w-4 text-[#5fd43f]" />
              <span>Aller jouer</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  // État 3 : Rapport sans coups humains
  if (report.moves.length === 0) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-2xl bg-[#1e1c18] border border-[#3a362f] p-5 text-center space-y-3">
          <h2 className="text-sm font-bold text-[#f3efe6]">
            Aucun coup humain à analyser
          </h2>
          <p className="text-xs text-[#a8a092]">
            Jouez au moins un coup pour obtenir votre score de précision et votre courbe d’avantage.
          </p>
          <button
            type="button"
            onClick={onGoToPlay}
            className="w-full min-h-[48px] rounded-full bg-[#52b74a] hover:bg-[#5fd43f] text-sm font-extrabold text-[#0c1a0a] transition"
          >
            Retour au plateau
          </button>
        </div>
      </div>
    );
  }

  const clampedIndex = Math.max(0, Math.min(selectedIndex, report.moves.length - 1));
  const selectedMove = report.moves[clampedIndex];
  if (!selectedMove) {
    return null;
  }

  const qualityMeta = QUALITY_META[selectedMove.quality];

  const curveW = 320;
  const curveH = 72;
  const padX = 10;
  const padY = 8;
  const innerW = curveW - padX * 2;
  const innerH = curveH - padY * 2;
  const midY = padY + innerH / 2;
  const curveCount = report.evalCurve.length;

  const curvePoints = report.evalCurve.map((pt, idx) => {
    const x =
      curveCount <= 1 ? padX + innerW / 2 : padX + (idx / (curveCount - 1)) * innerW;
    const norm = clampAdvantage(pt.advantageForHuman) / 8;
    const y = midY - norm * (innerH / 2);
    return { ...pt, x, y };
  });

  const polylinePts = curvePoints
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    curvePoints.length > 0
      ? `M ${curvePoints[0]?.x.toFixed(1) ?? padX} ${midY} ` +
        curvePoints.map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') +
        ` L ${curvePoints[curvePoints.length - 1]?.x.toFixed(1) ?? padX} ${midY} Z`
      : '';

  const activeCurvePoint = curvePoints.find((p) => p.ply === selectedMove.ply);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-3 py-2.5 space-y-2.5">
      {/* En-tête précision + badges qualité */}
      <section className="rounded-2xl bg-[#1e1c18] border border-[#3a362f] p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#a8a092]">
              Précision globale
            </div>
            <div className="text-2xl font-extrabold tabular-nums text-[#5fd43f]">
              {report.summary.accuracy}%
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-1.5">
            {QUALITY_ORDER.map((q) => {
              const count = report.summary.counts[q];
              const meta = QUALITY_META[q];
              return (
                <span
                  key={q}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}
                >
                  <span>{count}</span>
                  <span className="font-medium opacity-90">{meta.label}</span>
                </span>
              );
            })}
          </div>
        </div>

        {/* Courbe d'avantage SVG cliquable */}
        {curvePoints.length > 0 && (
          <div className="mt-2.5 rounded-xl bg-[#14130f] border border-[#3a362f] p-1.5">
            <svg
              viewBox={`0 0 ${curveW} ${curveH}`}
              className="w-full h-16 overflow-visible"
              role="img"
              aria-label="Courbe d’avantage de la partie"
            >
              <line
                x1={padX}
                y1={midY}
                x2={curveW - padX}
                y2={midY}
                stroke="#3a362f"
                strokeDasharray="3 3"
                strokeWidth={1}
              />
              {areaPath && (
                <path d={areaPath} fill="#5fd43f" fillOpacity={0.14} />
              )}
              {polylinePts && (
                <polyline
                  points={polylinePts}
                  fill="none"
                  stroke="#a8a092"
                  strokeWidth={1.75}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}
              {activeCurvePoint && (
                <line
                  x1={activeCurvePoint.x}
                  y1={padY - 2}
                  x2={activeCurvePoint.x}
                  y2={curveH - padY + 2}
                  stroke="#e8e2d5"
                  strokeOpacity={0.55}
                  strokeWidth={1.5}
                />
              )}
              {curvePoints.map((pt) => {
                const targetIdx = plyToMoveIndex.get(pt.ply);
                if (targetIdx === undefined || !pt.quality) {
                  return null;
                }
                const isSelected = pt.ply === selectedMove.ply;
                const dotColor = QUALITY_META[pt.quality].dotColor;
                return (
                  <g key={`pt-${pt.ply}`}>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isSelected ? 5 : 3.5}
                      fill={dotColor}
                      stroke={isSelected ? '#f3efe6' : '#14130f'}
                      strokeWidth={isSelected ? 2 : 1.2}
                    />
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={12}
                      fill="transparent"
                      className="cursor-pointer"
                      onClick={() => setSelectedIndex(targetIdx)}
                    />
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </section>

      {/* Plateau synchronisé avec murs colorés par propriétaire */}
      <section className="mx-auto w-full max-w-[300px]">
        <Board
          snapshot={selectedMove.snapshotBefore}
          humanPlayer={report.humanPlayer}
          wallOwners={reviewWallOwners}
          interactive={false}
          showXRay={showXRay}
          reviewOverlay={{
            playedMove: selectedMove.playedMove,
            bestMove: selectedMove.bestMove,
            quality: selectedMove.quality,
            mover: selectedMove.player,
          }}
        />
        <div className="mt-1.5 flex items-center justify-center gap-4 text-[11px] text-[#a8a092]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#5fd43f]" />
            Meilleur coup
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#e84a3f]" />
            Coup joué
          </span>
        </div>
      </section>

      {/* Navigation |< < > >| */}
      <div className="grid grid-cols-5 items-center gap-1.5">
        <button
          type="button"
          onClick={() => setSelectedIndex(0)}
          disabled={clampedIndex === 0}
          aria-label="Premier coup"
          className="min-h-[44px] flex items-center justify-center rounded-xl bg-[#1e1c18] border border-[#3a362f] text-[#f3efe6] disabled:opacity-40"
        >
          <ChevronFirst className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setSelectedIndex((i) => Math.max(0, i - 1))}
          disabled={clampedIndex === 0}
          aria-label="Coup précédent"
          className="min-h-[44px] flex items-center justify-center rounded-xl bg-[#1e1c18] border border-[#3a362f] text-[#f3efe6] disabled:opacity-40"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <div className="text-center text-xs font-bold tabular-nums text-[#cfc7b8]">
          {clampedIndex + 1} / {report.moves.length}
        </div>
        <button
          type="button"
          onClick={() =>
            setSelectedIndex((i) => Math.min(report.moves.length - 1, i + 1))
          }
          disabled={clampedIndex >= report.moves.length - 1}
          aria-label="Coup suivant"
          className="min-h-[44px] flex items-center justify-center rounded-xl bg-[#1e1c18] border border-[#3a362f] text-[#f3efe6] disabled:opacity-40"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setSelectedIndex(report.moves.length - 1)}
          disabled={clampedIndex >= report.moves.length - 1}
          aria-label="Dernier coup"
          className="min-h-[44px] flex items-center justify-center rounded-xl bg-[#1e1c18] border border-[#3a362f] text-[#f3efe6] disabled:opacity-40"
        >
          <ChevronLast className="h-4 w-4" />
        </button>
      </div>

      {/* Explication pédagogique & métriques comparées */}
      <section className="rounded-2xl bg-[#1e1c18] border border-[#3a362f] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span
            className={`inline-flex items-center rounded-lg border px-2.5 py-0.5 text-xs font-bold ${qualityMeta.badgeClass}`}
          >
            {qualityMeta.label}
          </span>
          <span className="text-xs font-semibold tabular-nums text-[#cfc7b8]">
            Perte : {selectedMove.evalLoss.toFixed(2)} c. · Précision{' '}
            {selectedMove.accuracy}%
          </span>
        </div>

        <p className="text-xs text-[#f3efe6] leading-relaxed">
          {selectedMove.explanationFr}
        </p>

        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-xl bg-[#14130f] border border-[#3a362f] p-2 space-y-1">
            <div className="font-bold text-[#cfc7b8]">Coup joué</div>
            <div className="flex justify-between text-[#9c9588]">
              <span>Votre dist.</span>
              <span className="font-semibold text-[#f3efe6]">
                {selectedMove.metricsPlayed.myDist} c.
              </span>
            </div>
            <div className="flex justify-between text-[#9c9588]">
              <span>Dist. IA</span>
              <span className="font-semibold text-[#f3efe6]">
                {selectedMove.metricsPlayed.oppDist} c.
              </span>
            </div>
            <div className="flex justify-between text-[#9c9588]">
              <span>Fuites IA</span>
              <span className="font-semibold text-[#f3efe6]">
                {selectedMove.metricsPlayed.oppAltPaths}
              </span>
            </div>
          </div>

          <div className="rounded-xl bg-[#1b2418] border border-[#5fd43f]/35 p-2 space-y-1">
            <div className="font-bold text-[#96f576]">Meilleur coup</div>
            <div className="flex justify-between text-[#a8a092]">
              <span>Votre dist.</span>
              <span className="font-semibold text-[#f3efe6]">
                {selectedMove.metricsBest.myDist} c.
              </span>
            </div>
            <div className="flex justify-between text-[#a8a092]">
              <span>Dist. IA</span>
              <span className="font-semibold text-[#f3efe6]">
                {selectedMove.metricsBest.oppDist} c.
              </span>
            </div>
            <div className="flex justify-between text-[#a8a092]">
              <span>Fuites IA</span>
              <span className="font-semibold text-[#f3efe6]">
                {selectedMove.metricsBest.oppAltPaths}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onReplayFromMove(selectedMove)}
          className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-full bg-[#52b74a] hover:bg-[#5fd43f] active:scale-[0.99] text-sm font-extrabold text-[#0c1a0a] shadow-md transition"
        >
          <RotateCcw className="h-4 w-4" />
          <span>Rejouer depuis cette erreur</span>
        </button>
      </section>
    </div>
  );
};
