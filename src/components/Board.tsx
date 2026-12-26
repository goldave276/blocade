import React, { useCallback, useMemo, useRef } from 'react';
import type {
  BoardSnapshot,
  CellCoord,
  GhostWallDraft,
  Move,
  MoveQuality,
  PlayerId,
  ViewCellCoord,
  ViewWallPlacement,
  WallOrientation,
  WallPlacement,
} from '../types/game';
import { fromSnapshot, movesEqual } from '../engine/board';
import {
  canonicalToViewCell,
  canonicalToViewWall,
  shouldFlipBoard,
  viewToCanonicalCell,
  viewToCanonicalWall,
} from '../engine/coords';
import { getShortestPathCells } from '../engine/pathfinding';

// Géométrie SVG avec marge anti edge-back (Android/iOS)
const CELL = 38;
const GAP = 8;
const STEP = CELL + GAP; // 46
const GRID_SIZE = 9 * CELL + 8 * GAP; // 406
const PAD = 14;
const VIEWBOX_SIZE = GRID_SIZE + PAD * 2; // 434

export interface ReviewBoardOverlay {
  readonly playedMove: Move;
  readonly bestMove: Move;
  readonly quality: MoveQuality;
  readonly mover: PlayerId;
}

export interface BoardProps {
  readonly snapshot: BoardSnapshot;
  readonly humanPlayer: PlayerId;
  readonly legalPawnMoves?: readonly CellCoord[];
  readonly ghostWall?: GhostWallDraft | null;
  readonly hintMove?: Move | null;
  readonly wallOwners?: ReadonlyMap<string, PlayerId>;
  readonly winner?: PlayerId | null;
  readonly interactive?: boolean;
  readonly wallMode?: boolean;
  readonly showXRay?: boolean;
  readonly reviewOverlay?: ReviewBoardOverlay | null;
  readonly svgRef?: React.RefObject<SVGSVGElement | null>;
  readonly onMovePawn?: (to: CellCoord) => void;
  readonly onPreviewWall?: (viewWall: ViewWallPlacement) => void;
}

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

function cellOrigin(index: number): number {
  return PAD + index * STEP;
}

function cellCenter(index: number): number {
  return PAD + index * STEP + CELL / 2;
}

function wallRect(wall: WallPlacement): {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly cx: number;
  readonly cy: number;
} {
  if (wall.orientation === 'H') {
    const x = PAD + wall.col * STEP + 1;
    const y = PAD + wall.row * STEP + CELL + 1;
    const width = 2 * CELL + GAP - 2;
    const height = GAP - 2;
    return {
      x,
      y,
      width,
      height,
      cx: x + width / 2,
      cy: y + height / 2,
    };
  }
  const x = PAD + wall.col * STEP + CELL + 1;
  const y = PAD + wall.row * STEP + 1;
  const width = GAP - 2;
  const height = 2 * CELL + GAP - 2;
  return {
    x,
    y,
    width,
    height,
    cx: x + width / 2,
    cy: y + height / 2,
  };
}

function snapSvgToViewWall(
  svgX: number,
  svgY: number,
  fixedOrientation?: WallOrientation,
): ViewWallPlacement {
  const rowFloat = (svgY - PAD - CELL - GAP / 2) / STEP;
  const colFloat = (svgX - PAD - CELL - GAP / 2) / STEP;

  const row = clamp(Math.round(rowFloat), 0, 7);
  const col = clamp(Math.round(colFloat), 0, 7);

  if (fixedOrientation) {
    return { row, col, orientation: fixedOrientation } as ViewWallPlacement;
  }

  const grooveY = PAD + row * STEP + CELL + GAP / 2;
  const grooveX = PAD + col * STEP + CELL + GAP / 2;

  const distToH = Math.abs(svgY - grooveY);
  const distToV = Math.abs(svgX - grooveX);

  const orientation = distToH <= distToV ? 'H' : 'V';
  return { row, col, orientation } as ViewWallPlacement;
}

/**
 * Aimante un point écran (clientX, clientY) sur l'intersection (0..7, 0..7)
 * la plus proche du plateau SVG. Retourne null si hors de la tolérance.
 */
export function snapClientToViewWall(
  svgEl: SVGSVGElement,
  clientX: number,
  clientY: number,
  fixedOrientation?: WallOrientation,
  tolerancePx = 28,
): ViewWallPlacement | null {
  const rect = svgEl.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;

  if (
    clientX < rect.left - tolerancePx ||
    clientX > rect.right + tolerancePx ||
    clientY < rect.top - tolerancePx ||
    clientY > rect.bottom + tolerancePx
  ) {
    return null;
  }

  const rawX = ((clientX - rect.left) / rect.width) * VIEWBOX_SIZE;
  const rawY = ((clientY - rect.top) / rect.height) * VIEWBOX_SIZE;
  const svgX = clamp(rawX, PAD, PAD + GRID_SIZE);
  const svgY = clamp(rawY, PAD, PAD + GRID_SIZE);

  return snapSvgToViewWall(svgX, svgY, fixedOrientation);
}

/** Convertit un mur en coordonnées vue vers le repère canonique pour `placeWallDirect`. */
export function resolveViewWallToCanonical(
  viewWall: ViewWallPlacement,
  humanPlayer: PlayerId,
): WallPlacement {
  return viewToCanonicalWall(viewWall, shouldFlipBoard(humanPlayer));
}

function viewWallsEqual(a: ViewWallPlacement | null, b: ViewWallPlacement): boolean {
  return (
    a !== null &&
    a.row === b.row &&
    a.col === b.col &&
    a.orientation === b.orientation
  );
}

interface PointerSession {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  mode: 'pending_pawn' | 'wall';
  pendingPawnCell: CellCoord | null;
  lastViewWall: ViewWallPlacement | null;
}

const GRID_INDICES = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

interface WallPalette {
  readonly fill: string;
  readonly highlight: string;
  readonly shadow: string;
  readonly halo: string;
}

function getWallPalette(
  owner: PlayerId | undefined,
  humanPlayer: PlayerId,
): WallPalette {
  if (owner === undefined) {
    return {
      fill: '#cfc7b8',
      highlight: '#ebe5d8',
      shadow: '#7c7568',
      halo: '#cfc7b8',
    };
  }
  if (owner === humanPlayer) {
    return {
      fill: '#5fd43f',
      highlight: '#96f576',
      shadow: '#296818',
      halo: '#5fd43f',
    };
  }
  return {
    fill: '#e84a3f',
    highlight: '#ff8a80',
    shadow: '#7c1e18',
    halo: '#e84a3f',
  };
}

export const Board: React.FC<BoardProps> = ({
  snapshot,
  humanPlayer,
  legalPawnMoves = [],
  ghostWall = null,
  hintMove = null,
  wallOwners,
  winner = null,
  interactive = true,
  wallMode = false,
  showXRay = false,
  reviewOverlay = null,
  svgRef: externalSvgRef,
  onMovePawn,
  onPreviewWall,
}) => {
  const internalSvgRef = useRef<SVGSVGElement | null>(null);
  const pointerSessionRef = useRef<PointerSession | null>(null);

  const setCombinedRef = useCallback(
    (node: SVGSVGElement | null) => {
      internalSvgRef.current = node;
      if (externalSvgRef) {
        externalSvgRef.current = node;
      }
    },
    [externalSvgRef],
  );

  const flip = shouldFlipBoard(humanPlayer);
  const aiPlayer: PlayerId = humanPlayer === 0 ? 1 : 0;
  const humanWallsLeft = snapshot.wallsLeft[humanPlayer];

  const humanViewCell = canonicalToViewCell(snapshot.pawns[humanPlayer], flip);
  const aiViewCell = canonicalToViewCell(snapshot.pawns[aiPlayer], flip);

  const legalViewCells = useMemo(() => {
    const map = new Map<
      string,
      {
        readonly canonical: CellCoord;
        readonly view: ViewCellCoord;
        readonly isJump: boolean;
      }
    >();
    const humanCanon = snapshot.pawns[humanPlayer];
    for (const cell of legalPawnMoves) {
      const view = canonicalToViewCell(cell, flip);
      const manhattan =
        Math.abs(cell.row - humanCanon.row) + Math.abs(cell.col - humanCanon.col);
      map.set(`${view.row},${view.col}`, {
        canonical: cell,
        view,
        isJump: manhattan >= 2,
      });
    }
    return map;
  }, [legalPawnMoves, snapshot.pawns, humanPlayer, flip]);

  const placedWalls = useMemo(
    () =>
      snapshot.walls.map((w) => {
        const key = `${w.row}:${w.col}:${w.orientation}`;
        const owner = wallOwners?.get(key) ?? w.owner;
        return {
          key,
          viewWall: canonicalToViewWall(w, flip),
          owner,
        };
      }),
    [snapshot.walls, wallOwners, flip],
  );

  const xRayPaths = useMemo(() => {
    if (!showXRay) return null;
    const board = fromSnapshot(snapshot);
    const humanPath = getShortestPathCells(board, humanPlayer).map((c) =>
      canonicalToViewCell(c, flip),
    );
    const aiPath = getShortestPathCells(board, aiPlayer).map((c) =>
      canonicalToViewCell(c, flip),
    );
    const toPoints = (cells: readonly ViewCellCoord[]): string =>
      cells.map((c) => `${cellCenter(c.col)},${cellCenter(c.row)}`).join(' ');

    return {
      humanPoints: toPoints(humanPath),
      aiPoints: toPoints(aiPath),
    };
  }, [showXRay, snapshot, humanPlayer, aiPlayer, flip]);

  const clientToSvg = useCallback((clientX: number, clientY: number) => {
    const svg = internalSvgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = ((clientX - rect.left) / rect.width) * VIEWBOX_SIZE;
    const y = ((clientY - rect.top) / rect.height) * VIEWBOX_SIZE;
    return { x, y };
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!interactive) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;

      const coords = clientToSvg(e.clientX, e.clientY);
      if (!coords) return;

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failure on synthetic pointer events
      }

      if (wallMode) {
        if (humanWallsLeft <= 0 || !onPreviewWall) return;
        const viewWall = snapSvgToViewWall(coords.x, coords.y);
        pointerSessionRef.current = {
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          mode: 'wall',
          pendingPawnCell: null,
          lastViewWall: viewWall,
        };
        onPreviewWall(viewWall);
        return;
      }

      const vr = clamp(Math.floor((coords.y - PAD + GAP / 2) / STEP), 0, 8);
      const vc = clamp(Math.floor((coords.x - PAD + GAP / 2) / STEP), 0, 8);
      const dx = Math.abs(coords.x - cellCenter(vc));
      const dy = Math.abs(coords.y - cellCenter(vr));
      const legalTarget = legalViewCells.get(`${vr},${vc}`);

      const insideCellCore = dx <= CELL * 0.44 && dy <= CELL * 0.44;
      if (legalTarget && insideCellCore && onMovePawn) {
        const canonical = viewToCanonicalCell(legalTarget.view, flip);
        pointerSessionRef.current = {
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          mode: 'pending_pawn',
          pendingPawnCell: canonical,
          lastViewWall: null,
        };
        return;
      }

      if (humanWallsLeft > 0 && onPreviewWall) {
        const viewWall = snapSvgToViewWall(coords.x, coords.y);
        pointerSessionRef.current = {
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          mode: 'wall',
          pendingPawnCell: null,
          lastViewWall: viewWall,
        };
        onPreviewWall(viewWall);
      }
    },
    [
      interactive,
      clientToSvg,
      wallMode,
      humanWallsLeft,
      onPreviewWall,
      legalViewCells,
      onMovePawn,
      flip,
    ],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const session = pointerSessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;
      if (!interactive || humanWallsLeft <= 0 || !onPreviewWall) return;

      const travelSq =
        (e.clientX - session.startClientX) ** 2 +
        (e.clientY - session.startClientY) ** 2;

      if (session.mode === 'pending_pawn') {
        if (travelSq < 64) return;
        session.mode = 'wall';
        session.pendingPawnCell = null;
      }

      const coords = clientToSvg(e.clientX, e.clientY);
      if (!coords) return;
      const viewWall = snapSvgToViewWall(coords.x, coords.y);
      if (!viewWallsEqual(session.lastViewWall, viewWall)) {
        session.lastViewWall = viewWall;
        onPreviewWall(viewWall);
      }
    },
    [interactive, humanWallsLeft, onPreviewWall, clientToSvg],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const session = pointerSessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;
      pointerSessionRef.current = null;

      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }

      if (session.mode === 'pending_pawn' && session.pendingPawnCell && onMovePawn) {
        onMovePawn(session.pendingPawnCell);
      }
    },
    [onMovePawn],
  );

  const handlePointerCancel = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    const session = pointerSessionRef.current;
    if (session && session.pointerId === e.pointerId) {
      pointerSessionRef.current = null;
    }
  }, []);

  const isHumanTurn = snapshot.turn === humanPlayer;

  const renderBeveledWall = (
    key: string,
    wall: ViewWallPlacement,
    palette: WallPalette,
  ): React.ReactNode => {
    const rect = wallRect(wall);
    const isH = wall.orientation === 'H';
    return (
      <g key={key} className="pointer-events-none">
        {/* Halo doux */}
        <rect
          x={rect.x - 1.5}
          y={rect.y - 1.5}
          width={rect.width + 3}
          height={rect.height + 3}
          rx={4.5}
          fill={palette.halo}
          fillOpacity={0.22}
        />
        {/* Ombre portée basse */}
        <rect
          x={rect.x}
          y={rect.y + 1.2}
          width={rect.width}
          height={rect.height}
          rx={3}
          fill={palette.shadow}
        />
        {/* Corps du mur */}
        <rect
          x={rect.x}
          y={rect.y}
          width={rect.width}
          height={rect.height}
          rx={3}
          fill={palette.fill}
          stroke={palette.shadow}
          strokeWidth={0.75}
        />
        {/* Arête lumineuse 3D */}
        {isH ? (
          <line
            x1={rect.x + 2}
            y1={rect.y + 1.3}
            x2={rect.x + rect.width - 2}
            y2={rect.y + 1.3}
            stroke={palette.highlight}
            strokeWidth={1.3}
            strokeLinecap="round"
          />
        ) : (
          <line
            x1={rect.x + 1.3}
            y1={rect.y + 2}
            x2={rect.x + 1.3}
            y2={rect.y + rect.height - 2}
            stroke={palette.highlight}
            strokeWidth={1.3}
            strokeLinecap="round"
          />
        )}
      </g>
    );
  };

  const renderCrown = (): React.ReactNode => (
    <g transform="translate(0, -19)" className="pointer-events-none">
      <path
        d="M -8 4 L -10 -4 L -4 0 L 0 -6 L 4 0 L 10 -4 L 8 4 Z"
        fill="#fbbf24"
        stroke="#78350f"
        strokeWidth={1.1}
        strokeLinejoin="round"
      />
      <rect
        x={-8}
        y={4}
        width={16}
        height={2.5}
        rx={1}
        fill="#f59e0b"
        stroke="#78350f"
        strokeWidth={0.8}
      />
      <circle cx={0} cy={-6} r={1.3} fill="#fef3c7" />
      <circle cx={-10} cy={-4} r={1.1} fill="#fef3c7" />
      <circle cx={10} cy={-4} r={1.1} fill="#fef3c7" />
    </g>
  );

  const renderReviewMove = (
    move: Move,
    mover: PlayerId,
    variant: 'best' | 'played',
    quality?: MoveQuality,
  ): React.ReactNode => {
    const isBest = variant === 'best';
    const color = isBest
      ? '#5fd43f'
      : quality === 'inaccuracy'
        ? '#f59e0b'
        : '#e84a3f';
    const lightStroke = isBest
      ? '#b8ff8c'
      : quality === 'inaccuracy'
        ? '#fde68a'
        : '#ffaba1';

    if (move.kind === 'pawn') {
      const fromView = canonicalToViewCell(snapshot.pawns[mover], flip);
      const toView = canonicalToViewCell(move.to, flip);
      const x1 = cellCenter(fromView.col);
      const y1 = cellCenter(fromView.row);
      const x2 = cellCenter(toView.col);
      const y2 = cellCenter(toView.row);
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy) || 1;
      const shrink = 10;
      const ex = x2 - (dx / len) * shrink;
      const ey = y2 - (dy / len) * shrink;

      return (
        <g key={`rev-${variant}`} className="pointer-events-none">
          <circle
            cx={x2}
            cy={y2}
            r={CELL * 0.38}
            fill={color}
            fillOpacity={isBest ? 0.25 : 0.18}
            stroke={color}
            strokeWidth={isBest ? 2.5 : 2}
            strokeDasharray={isBest ? undefined : '4 3'}
          />
          <line
            x1={x1}
            y1={y1}
            x2={ex}
            y2={ey}
            stroke={color}
            strokeWidth={isBest ? 3.5 : 2.5}
            strokeLinecap="round"
            strokeDasharray={isBest ? undefined : '5 4'}
            markerEnd={
              isBest
                ? 'url(#blocade-arrow-best)'
                : quality === 'inaccuracy'
                  ? 'url(#blocade-arrow-inaccuracy)'
                  : 'url(#blocade-arrow-played)'
            }
          />
          <circle cx={x2} cy={y2} r={5} fill={lightStroke} />
        </g>
      );
    }

    const viewWall = canonicalToViewWall(move.wall, flip);
    const rect = wallRect(viewWall);
    return (
      <g key={`rev-${variant}`} className="pointer-events-none">
        <rect
          x={rect.x}
          y={rect.y}
          width={rect.width}
          height={rect.height}
          rx={3}
          fill={color}
          fillOpacity={isBest ? 0.78 : 0.58}
          stroke={lightStroke}
          strokeWidth={2}
          strokeDasharray={isBest ? undefined : '4 3'}
        />
        <circle
          cx={rect.cx}
          cy={rect.cy}
          r={8}
          fill="#14130f"
          stroke={color}
          strokeWidth={2}
        />
        <text
          x={rect.cx}
          y={rect.cy + 3.5}
          textAnchor="middle"
          fontSize="10"
          fontWeight="700"
          fill={lightStroke}
        >
          {isBest ? '✓' : '✕'}
        </text>
      </g>
    );
  };

  return (
    <div className="relative w-full aspect-square select-none">
      <svg
        ref={setCombinedRef}
        viewBox={`0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`}
        role="img"
        aria-label="Plateau Blocade 9 par 9"
        className="board-touch-surface w-full h-full rounded-2xl shadow-2xl shadow-black/70"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
      >
        <defs>
          {/* Gradients sphériques 3D des pions */}
          <radialGradient id="pawn-grad-human" cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#b8ff8c" />
            <stop offset="55%" stopColor="#49c42f" />
            <stop offset="100%" stopColor="#1e6612" />
          </radialGradient>
          <radialGradient id="pawn-grad-ai" cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#ffaba1" />
            <stop offset="55%" stopColor="#e03c31" />
            <stop offset="100%" stopColor="#7a1a14" />
          </radialGradient>

          <marker
            id="blocade-arrow-best"
            viewBox="0 0 10 10"
            refX="7"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#5fd43f" />
          </marker>
          <marker
            id="blocade-arrow-played"
            viewBox="0 0 10 10"
            refX="7"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#e84a3f" />
          </marker>
          <marker
            id="blocade-arrow-inaccuracy"
            viewBox="0 0 10 10"
            refX="7"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b" />
          </marker>
        </defs>

        {/* Cadre & rainures charbon chaud mat */}
        <rect
          x={0}
          y={0}
          width={VIEWBOX_SIZE}
          height={VIEWBOX_SIZE}
          rx={18}
          fill="#211f1b"
          stroke="#3a362f"
          strokeWidth={1.5}
        />

        {/* Lignes d'arrivée (Haut = objectif humain vert olive, Bas = objectif IA brique) */}
        <line
          x1={PAD + 4}
          y1={PAD - 5}
          x2={PAD + GRID_SIZE - 4}
          y2={PAD - 5}
          stroke="#537345"
          strokeWidth={2.5}
          strokeLinecap="round"
        />
        <line
          x1={PAD + 4}
          y1={PAD + GRID_SIZE + 5}
          x2={PAD + GRID_SIZE - 4}
          y2={PAD + GRID_SIZE + 5}
          stroke="#7a4437"
          strokeWidth={2.5}
          strokeLinecap="round"
        />

        {/* Grille 9x9 mate */}
        {GRID_INDICES.map((vr) =>
          GRID_INDICES.map((vc) => {
            const x = cellOrigin(vc);
            const y = cellOrigin(vr);
            const legal = interactive ? legalViewCells.get(`${vr},${vc}`) : undefined;

            const baseFill =
              vr === 0 ? '#3b4f32' : vr === 8 ? '#52332a' : '#33302b';
            const innerStroke =
              vr === 0 ? '#537345' : vr === 8 ? '#7a4437' : '#3f3b35';

            return (
              <g key={`c-${vr}-${vc}`}>
                <rect
                  x={x}
                  y={y}
                  width={CELL}
                  height={CELL}
                  rx={6}
                  fill={baseFill}
                  stroke={innerStroke}
                  strokeOpacity={0.65}
                  strokeWidth={0.9}
                />
                {/* Léger biseau supérieur */}
                <line
                  x1={x + 5}
                  y1={y + 1.2}
                  x2={x + CELL - 5}
                  y2={y + 1.2}
                  stroke="#ffffff"
                  strokeOpacity={0.07}
                  strokeWidth={1}
                  strokeLinecap="round"
                />
                {legal && (
                  <g className="pointer-events-none">
                    {legal.isJump ? (
                      <>
                        <circle
                          cx={x + CELL / 2}
                          cy={y + CELL / 2}
                          r={10}
                          fill="none"
                          stroke="#96f576"
                          strokeWidth={1.8}
                          strokeDasharray="3 2"
                        />
                        <circle
                          cx={x + CELL / 2}
                          cy={y + CELL / 2}
                          r={5}
                          fill="#96f576"
                        />
                      </>
                    ) : (
                      <circle
                        cx={x + CELL / 2}
                        cy={y + CELL / 2}
                        r={6}
                        fill="#5fd43f"
                        fillOpacity={0.95}
                      />
                    )}
                  </g>
                )}
              </g>
            );
          }),
        )}

        {/* Rayon X (option d'entraînement : plus courts chemins BFS) */}
        {xRayPaths && (
          <g className="pointer-events-none">
            {xRayPaths.aiPoints.length > 0 && (
              <polyline
                points={xRayPaths.aiPoints}
                fill="none"
                stroke="#e84a3f"
                strokeWidth={2}
                strokeOpacity={0.65}
                strokeDasharray="4 4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {xRayPaths.humanPoints.length > 0 && (
              <polyline
                points={xRayPaths.humanPoints}
                fill="none"
                stroke="#5fd43f"
                strokeWidth={2.5}
                strokeOpacity={0.8}
                strokeDasharray="4 4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </g>
        )}

        {/* Murs posés 3D biseautés par propriétaire */}
        {placedWalls.map(({ key, viewWall, owner }) =>
          renderBeveledWall(
            `w-${key}`,
            viewWall,
            getWallPalette(owner, humanPlayer),
          ),
        )}

        {/* Overlay Game Review : coup joué vs meilleur coup */}
        {reviewOverlay && (
          <g>
            {!movesEqual(reviewOverlay.playedMove, reviewOverlay.bestMove) &&
              renderReviewMove(
                reviewOverlay.playedMove,
                reviewOverlay.mover,
                'played',
                reviewOverlay.quality,
              )}
            {renderReviewMove(
              reviewOverlay.bestMove,
              reviewOverlay.mover,
              'best',
            )}
          </g>
        )}

        {/* Indice (Hint) doré sans texte */}
        {hintMove && !ghostWall && (() => {
          if (hintMove.kind === 'pawn') {
            const target = canonicalToViewCell(hintMove.to, flip);
            const x1 = cellCenter(humanViewCell.col);
            const y1 = cellCenter(humanViewCell.row);
            const x2 = cellCenter(target.col);
            const y2 = cellCenter(target.row);
            return (
              <g className="pointer-events-none">
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="#facc15"
                  strokeWidth={3}
                  strokeLinecap="round"
                  strokeDasharray="5 4"
                  opacity={0.9}
                />
                <circle
                  cx={x2}
                  cy={y2}
                  r={11.5}
                  fill="#facc15"
                  fillOpacity={0.22}
                  stroke="#fde047"
                  strokeWidth={2}
                />
                <circle cx={x2} cy={y2} r={5} fill="#fde047" />
              </g>
            );
          }

          const viewHintWall = canonicalToViewWall(hintMove.wall, flip);
          const rect = wallRect(viewHintWall);
          return (
            <g className="pointer-events-none">
              <rect
                x={rect.x - 2}
                y={rect.y - 2}
                width={rect.width + 4}
                height={rect.height + 4}
                rx={5}
                fill="#facc15"
                fillOpacity={0.22}
              />
              <rect
                x={rect.x}
                y={rect.y}
                width={rect.width}
                height={rect.height}
                rx={3}
                fill="#facc15"
                fillOpacity={0.78}
                stroke="#fef08a"
                strokeWidth={1.75}
                strokeDasharray="4 3"
              />
            </g>
          );
        })()}

        {/* Mur fantôme 3D interactif */}
        {ghostWall && (() => {
          const rect = wallRect(ghostWall.viewWall);
          const isLegal = ghostWall.validation.legal;
          const fill = isLegal ? '#5fd43f' : '#e84a3f';
          const stroke = isLegal ? '#96f576' : '#ffaba1';
          const shadow = isLegal ? '#296818' : '#7c1e18';
          return (
            <g className="pointer-events-none">
              <rect
                x={rect.x - 2}
                y={rect.y - 2}
                width={rect.width + 4}
                height={rect.height + 4}
                rx={5}
                fill={fill}
                fillOpacity={isLegal ? 0.25 : 0.22}
              />
              <rect
                x={rect.x}
                y={rect.y}
                width={rect.width}
                height={rect.height}
                rx={3}
                fill={fill}
                fillOpacity={isLegal ? 0.78 : 0.62}
                stroke={stroke}
                strokeWidth={1.75}
                strokeDasharray={isLegal ? undefined : '4 3'}
              />
              {!isLegal && (
                <>
                  <circle
                    cx={rect.cx}
                    cy={rect.cy}
                    r={8.5}
                    fill="#14130f"
                    stroke={shadow}
                    strokeWidth={1.75}
                  />
                  <text
                    x={rect.cx}
                    y={rect.cy + 3.5}
                    textAnchor="middle"
                    fontSize="9.5"
                    fontWeight="800"
                    fill={stroke}
                  >
                    ✕
                  </text>
                </>
              )}
            </g>
          );
        })()}

        {/* Pion IA sphérique 3D rouge-corail */}
        <g
          className="pointer-events-none"
          style={{
            transform: `translate(${cellCenter(aiViewCell.col)}px, ${cellCenter(aiViewCell.row)}px)`,
            transition: 'transform 210ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {!isHumanTurn && winner === null && (
            <circle
              cx={0}
              cy={0}
              r={16}
              fill="none"
              stroke="#ff8a80"
              strokeOpacity={0.6}
              strokeWidth={1.5}
            />
          )}
          <ellipse cx={0} cy={4} rx={12.5} ry={10.5} fill="#0a0907" fillOpacity={0.55} />
          <circle
            cx={0}
            cy={0}
            r={13}
            fill="url(#pawn-grad-ai)"
            stroke="#5a120e"
            strokeWidth={1.25}
          />
          <ellipse
            cx={-4}
            cy={-4.5}
            rx={4}
            ry={2.4}
            transform="rotate(-25 -4 -4.5)"
            fill="#ffffff"
            fillOpacity={0.5}
          />
          {winner === aiPlayer && renderCrown()}
        </g>

        {/* Pion Humain sphérique 3D vert-citron */}
        <g
          className="pointer-events-none"
          style={{
            transform: `translate(${cellCenter(humanViewCell.col)}px, ${cellCenter(humanViewCell.row)}px)`,
            transition: 'transform 210ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {isHumanTurn && interactive && winner === null && (
            <circle
              cx={0}
              cy={0}
              r={16.5}
              fill="none"
              stroke="#96f576"
              strokeOpacity={0.75}
              strokeWidth={1.8}
            />
          )}
          <ellipse cx={0} cy={4} rx={12.5} ry={10.5} fill="#0a0907" fillOpacity={0.55} />
          <circle
            cx={0}
            cy={0}
            r={13}
            fill="url(#pawn-grad-human)"
            stroke="#16490d"
            strokeWidth={1.25}
          />
          <ellipse
            cx={-4}
            cy={-4.5}
            rx={4}
            ry={2.4}
            transform="rotate(-25 -4 -4.5)"
            fill="#ffffff"
            fillOpacity={0.55}
          />
          {winner === humanPlayer && renderCrown()}
        </g>
      </svg>
    </div>
  );
};
