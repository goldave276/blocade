import React, { useRef, useState } from 'react';
import { Check, RotateCw, X } from 'lucide-react';
import type {
  GhostWallDraft,
  PlayerId,
  ViewWallPlacement,
  WallOrientation,
  WallPlacement,
} from '../types/game';
import { hapticTap } from '../lib/haptics';
import { resolveViewWallToCanonical, snapClientToViewWall } from './Board';

export interface WallActionBarProps {
  readonly boardSvgRef: React.RefObject<SVGSVGElement | null>;
  readonly humanPlayer: PlayerId;
  readonly wallsLeft: number;
  readonly interactive: boolean;
  readonly ghostWall: GhostWallDraft | null;
  readonly leadingSlot?: React.ReactNode;
  readonly trailingSlot?: React.ReactNode;
  readonly onPreviewWall: (viewWall: ViewWallPlacement) => void;
  readonly onPlaceWallDirect: (wall: WallPlacement) => boolean;
  readonly onRotate: () => void;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly onDragStatusChange?: (
    isDragging: boolean,
    offBoardHint: string | null,
  ) => void;
}

interface DragSession {
  readonly pointerId: number;
  readonly orientation: WallOrientation;
  readonly startX: number;
  readonly startY: number;
  readonly isTouch: boolean;
  hasMoved: boolean;
  lastViewWall: ViewWallPlacement | null;
}

export const WallActionBar: React.FC<WallActionBarProps> = ({
  boardSvgRef,
  humanPlayer,
  wallsLeft,
  interactive,
  ghostWall,
  leadingSlot,
  trailingSlot,
  onPreviewWall,
  onPlaceWallDirect,
  onRotate,
  onConfirm,
  onCancel,
  onDragStatusChange,
}) => {
  const dragRef = useRef<DragSession | null>(null);
  const [draggingOrient, setDraggingOrient] = useState<WallOrientation | null>(null);
  const [floatingPos, setFloatingPos] = useState<{
    readonly x: number;
    readonly y: number;
  } | null>(null);

  const canPlaceWall = interactive && wallsLeft > 0;

  const handleTilePointerDown = (
    orientation: WallOrientation,
    e: React.PointerEvent<HTMLButtonElement>,
  ) => {
    if (!canPlaceWall) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic capture failures
    }

    hapticTap();
    dragRef.current = {
      pointerId: e.pointerId,
      orientation,
      startX: e.clientX,
      startY: e.clientY,
      isTouch: e.pointerType === 'touch',
      hasMoved: false,
      lastViewWall: null,
    };
    setDraggingOrient(orientation);
    setFloatingPos(null);
  };

  const handleTilePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const session = dragRef.current;
    if (!session || session.pointerId !== e.pointerId) return;

    const travel = Math.hypot(
      e.clientX - session.startX,
      e.clientY - session.startY,
    );
    if (!session.hasMoved && travel < 8) {
      return;
    }
    session.hasMoved = true;

    const effY = session.isTouch ? e.clientY - 52 : e.clientY;
    const svgEl = boardSvgRef.current;
    const viewWall = svgEl
      ? snapClientToViewWall(svgEl, e.clientX, effY, session.orientation, 28)
      : null;

    if (viewWall !== null) {
      setFloatingPos(null);
      onDragStatusChange?.(true, null);

      const prev = session.lastViewWall;
      if (
        !prev ||
        prev.row !== viewWall.row ||
        prev.col !== viewWall.col ||
        prev.orientation !== viewWall.orientation
      ) {
        session.lastViewWall = viewWall;
        onPreviewWall(viewWall);
      }
    } else {
      if (session.lastViewWall !== null) {
        session.lastViewWall = null;
        onCancel();
      }
      setFloatingPos({ x: e.clientX, y: effY });
      onDragStatusChange?.(true, 'Glissez sur la grille');
    }
  };

  const finishDragCleanup = (e: React.PointerEvent<HTMLButtonElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
    setDraggingOrient(null);
    setFloatingPos(null);
    onDragStatusChange?.(false, null);
  };

  const handleTilePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const session = dragRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    dragRef.current = null;
    finishDragCleanup(e);

    if (!session.hasMoved) {
      // Tap simple (< 8px) : active le mode prévisualisation classique
      onPreviewWall({
        row: 3,
        col: 3,
        orientation: session.orientation,
      } as ViewWallPlacement);
      return;
    }

    const effY = session.isTouch ? e.clientY - 52 : e.clientY;
    const svgEl = boardSvgRef.current;
    const viewWall = svgEl
      ? snapClientToViewWall(svgEl, e.clientX, effY, session.orientation, 28)
      : null;

    if (viewWall === null) {
      onCancel();
      return;
    }

    const canonical = resolveViewWallToCanonical(viewWall, humanPlayer);
    const placed = onPlaceWallDirect(canonical);
    if (!placed) {
      onCancel();
    }
  };

  const handleTilePointerCancel = (e: React.PointerEvent<HTMLButtonElement>) => {
    const session = dragRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    dragRef.current = null;
    finishDragCleanup(e);
    onCancel();
  };

  // Mode prévisualisation tap-tap (quand un mur fantôme est posé hors glisser-déposer actif)
  if (ghostWall !== null && draggingOrient === null) {
    const isLegal = ghostWall.validation.legal;
    const orientation = ghostWall.viewWall.orientation;

    return (
      <div className="w-full rounded-xl bg-[#1e1c18] border border-[#3a362f] p-2 shadow-lg">
        {!isLegal && (
          <div
            role="alert"
            className="mb-2 rounded-lg bg-[#381b18] border border-[#e84a3f]/50 px-2.5 py-1.5 text-xs font-medium text-[#ffaba1] leading-snug"
          >
            {ghostWall.validation.messageFr}
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={onRotate}
            className="min-h-[48px] flex items-center justify-center gap-1.5 rounded-xl bg-[#26231e] hover:bg-[#33302b] active:scale-[0.98] border border-[#3a362f] px-2 text-xs font-semibold text-[#f3efe6] transition"
            aria-label="Pivoter le mur horizontal ou vertical"
          >
            <RotateCw className="h-4 w-4 text-[#e8e2d5] shrink-0" />
            <span>Pivoter</span>
            <span className="rounded bg-[#14130f] px-1.5 py-0.5 text-[10px] font-bold text-[#96f576]">
              {orientation === 'H' ? 'H↔V' : 'V↔H'}
            </span>
          </button>

          <button
            type="button"
            onClick={onConfirm}
            disabled={!isLegal}
            className="min-h-[48px] flex items-center justify-center gap-1.5 rounded-xl bg-[#52b74a] hover:bg-[#5fd43f] active:scale-[0.98] disabled:bg-[#26231e] disabled:text-[#6e685d] disabled:border disabled:border-[#3a362f] px-2 text-sm font-extrabold text-[#0c1a0a] shadow-md transition"
          >
            <Check className="h-4 w-4 shrink-0" />
            <span>Valider</span>
          </button>

          <button
            type="button"
            onClick={onCancel}
            className="min-h-[48px] flex items-center justify-center gap-1.5 rounded-xl bg-[#26231e] hover:bg-[#33302b] active:scale-[0.98] border border-[#3a362f] px-2 text-xs font-semibold text-[#cfc7b8] transition"
          >
            <X className="h-4 w-4 text-[#e84a3f] shrink-0" />
            <span>Annuler</span>
          </button>
        </div>
      </div>
    );
  }

  // Les 2 tuiles iconiques [ — ] et [ | ] en glisser-déposer (+ slots optionnels Retour / Hint)
  return (
    <div className="w-full flex items-center justify-center gap-2.5 py-0.5">
      {leadingSlot && <div className="flex-1 flex justify-start">{leadingSlot}</div>}

      <div className="flex items-center justify-center gap-3 shrink-0">
        <button
          type="button"
          disabled={!canPlaceWall}
          aria-label="Glisser ou toucher pour poser un mur horizontal"
          onPointerDown={(e) => handleTilePointerDown('H', e)}
          onPointerMove={handleTilePointerMove}
          onPointerUp={handleTilePointerUp}
          onPointerCancel={handleTilePointerCancel}
          className={`board-touch-surface w-[72px] h-[56px] rounded-xl border flex items-center justify-center transition ${
            !canPlaceWall
              ? 'bg-[#1c1a16] border-[#2d2a24] opacity-40 cursor-not-allowed'
              : draggingOrient === 'H'
                ? 'bg-[#2a2f26] border-[#5fd43f] scale-95 shadow-inner'
                : 'bg-[#24211d] hover:bg-[#2c2924] active:scale-95 border-[#3c3832] shadow-md'
          }`}
        >
          <span
            className={`block w-10 h-[7px] rounded-full transition ${
              canPlaceWall
                ? 'bg-[#5fd43f] border-t border-[#96f576] shadow-[0_0_10px_rgba(95,212,63,0.45)]'
                : 'bg-[#6e685d]'
            }`}
          />
        </button>

        <button
          type="button"
          disabled={!canPlaceWall}
          aria-label="Glisser ou toucher pour poser un mur vertical"
          onPointerDown={(e) => handleTilePointerDown('V', e)}
          onPointerMove={handleTilePointerMove}
          onPointerUp={handleTilePointerUp}
          onPointerCancel={handleTilePointerCancel}
          className={`board-touch-surface w-[72px] h-[56px] rounded-xl border flex items-center justify-center transition ${
            !canPlaceWall
              ? 'bg-[#1c1a16] border-[#2d2a24] opacity-40 cursor-not-allowed'
              : draggingOrient === 'V'
                ? 'bg-[#2a2f26] border-[#5fd43f] scale-95 shadow-inner'
                : 'bg-[#24211d] hover:bg-[#2c2924] active:scale-95 border-[#3c3832] shadow-md'
          }`}
        >
          <span
            className={`block w-[7px] h-10 rounded-full transition ${
              canPlaceWall
                ? 'bg-[#5fd43f] border-l border-[#96f576] shadow-[0_0_10px_rgba(95,212,63,0.45)]'
                : 'bg-[#6e685d]'
            }`}
          />
        </button>
      </div>

      {trailingSlot && <div className="flex-1 flex justify-end">{trailingSlot}</div>}

      {/* Fantôme flottant tant que le doigt n'a pas atteint la grille */}
      {floatingPos && draggingOrient && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-1/2"
          style={{ left: floatingPos.x, top: floatingPos.y }}
        >
          {draggingOrient === 'H' ? (
            <div className="w-16 h-2.5 rounded-full bg-[#5fd43f]/80 border border-[#96f576] shadow-[0_0_14px_rgba(95,212,63,0.65)]" />
          ) : (
            <div className="w-2.5 h-16 rounded-full bg-[#5fd43f]/80 border border-[#96f576] shadow-[0_0_14px_rgba(95,212,63,0.65)]" />
          )}
        </div>
      )}
    </div>
  );
};
