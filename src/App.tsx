import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Eye,
  EyeOff,
  Flag,
  Gamepad2,
  Lightbulb,
  Menu,
  Puzzle,
  RotateCcw,
  Settings2,
  Sparkles,
  Trophy,
  Undo2,
  X,
} from 'lucide-react';
import type {
  BotLevel,
  BotProfile,
  GameEndReason,
  ReviewedMove,
} from './types/game';
import { fromSnapshot } from './engine/board';
import { bfsDistance } from './engine/pathfinding';
import { useGameController } from './hooks/useGameController';
import { Board } from './components/Board';
import { ClockBar } from './components/ClockBar';
import { PuzzlePanel } from './components/PuzzlePanel';
import { ReviewPanel } from './components/ReviewPanel';
import { SetupPanel } from './components/SetupPanel';
import { WallActionBar } from './components/WallActionBar';

type NavTab = 'play' | 'analyse' | 'puzzles';

const PROFILE_LABELS: Readonly<Record<BotProfile, string>> = {
  rusher: 'Rusher',
  blocker: 'Bloqueur',
  strategist: 'Stratège',
};

const LEVEL_LABELS: Readonly<Record<BotLevel, string>> = {
  beginner: 'Débutant',
  intermediate: 'Intermédiaire',
  master: 'Maître',
};

function formatEndReason(reason: GameEndReason | null): string {
  switch (reason) {
    case 'GOAL_REACHED':
      return 'Ligne d’arrivée atteinte';
    case 'TIMEOUT':
      return 'Temps écoulé';
    case 'RESIGNED':
      return 'Abandon';
    default:
      return 'Partie terminée';
  }
}

export function App(): React.ReactElement {
  const {
    state,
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
  } = useGameController();

  const [activeTab, setActiveTab] = useState<NavTab>('play');
  const [showXRay, setShowXRay] = useState<boolean>(false);
  const [endModalDismissed, setEndModalDismissed] = useState<boolean>(false);
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const [isDraggingWall, setIsDraggingWall] = useState<boolean>(false);
  const [dragOffBoardHint, setDragOffBoardHint] = useState<string | null>(null);

  const boardSvgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (state.phase !== 'finished') {
      setEndModalDismissed(false);
    }
  }, [state.phase, state.gameId]);

  const humanPlayer = state.config.humanPlayer;
  const aiPlayer = humanPlayer === 0 ? 1 : 0;

  const humanWallsLeft = state.snapshot.wallsLeft[humanPlayer];
  const aiWallsLeft = state.snapshot.wallsLeft[aiPlayer];
  const isHumanTurn =
    state.phase === 'ready' && state.snapshot.turn === humanPlayer;
  const isAiTurn =
    state.phase === 'ai_thinking' && state.snapshot.turn === aiPlayer;

  const bfsDistances = useMemo(() => {
    if (!showXRay || state.phase === 'empty') {
      return { human: null, ai: null };
    }
    const board = fromSnapshot(state.snapshot);
    return {
      human: bfsDistance(board, humanPlayer),
      ai: bfsDistance(board, aiPlayer),
    };
  }, [showXRay, state.phase, state.snapshot, humanPlayer, aiPlayer]);

  const handleLaunchReview = () => {
    triggerReview();
    setActiveTab('analyse');
  };

  const handleReplayFromReview = (reviewedMove: ReviewedMove) => {
    replayFromReviewMove(reviewedMove);
    setEndModalDismissed(false);
    setActiveTab('play');
  };

  const isGameInProgress =
    state.phase === 'ready' || state.phase === 'ai_thinking';

  const humanWon = state.winner === humanPlayer;

  // Statut contextuel du pied de plateau humain
  let humanStatusMessage: string | null = null;
  let humanStatusIsError = false;
  if (isDraggingWall && state.ghostWall && !state.ghostWall.validation.legal) {
    humanStatusMessage = state.ghostWall.validation.messageFr;
    humanStatusIsError = true;
  } else if (isDraggingWall && dragOffBoardHint) {
    humanStatusMessage = dragOffBoardHint;
  } else if (isDraggingWall && state.ghostWall?.validation.legal) {
    humanStatusMessage = 'Relâchez pour poser';
  } else if (state.errorMessage) {
    humanStatusMessage = state.errorMessage;
    humanStatusIsError = true;
  } else if (hintMessageFr && isHumanTurn) {
    humanStatusMessage = hintMessageFr;
  } else if (isHumanTurn) {
    humanStatusMessage =
      humanWallsLeft > 0 ? 'Glisser un mur sur la grille' : 'Déplacez votre pion';
  } else if (isAiTurn) {
    humanStatusMessage = 'L’IA réfléchit…';
  }

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-[#14130f] text-[#f3efe6] overflow-hidden">
      {/* Barre supérieure ultra-compacte */}
      <header className="safe-top shrink-0 flex items-center justify-between gap-2 px-3 pb-1.5 border-b border-[#26231e] bg-[#14130f]">
        <div className="flex items-center gap-2 min-w-0">
          <div className="h-7 w-7 rounded-lg bg-[#202d1c] border border-[#5fd43f]/40 flex items-center justify-center shrink-0">
            <span className="h-3 w-3 rounded-full bg-gradient-to-br from-[#b8ff8c] to-[#1e6612]" />
          </div>
          <div className="min-w-0 leading-tight">
            <h1 className="text-sm font-extrabold tracking-tight text-[#f3efe6] truncate">
              Blocade
            </h1>
            <p className="text-[10px] text-[#9c9588] truncate">
              {activeTab === 'play'
                ? state.phase === 'empty'
                  ? 'Entraînement tactique'
                  : `${PROFILE_LABELS[state.config.botProfile]} · ${LEVEL_LABELS[state.config.botLevel]}`
                : activeTab === 'analyse'
                  ? 'Game Review & Précision'
                  : 'Puzzles & Carnet d’erreurs'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowXRay((v) => !v)}
            aria-pressed={showXRay}
            aria-label="Activer ou désactiver Rayon X"
            className={`min-h-[36px] inline-flex items-center gap-1 rounded-lg px-2 text-[11px] font-semibold border transition ${
              showXRay
                ? 'bg-[#202d1c] border-[#5fd43f]/60 text-[#96f576]'
                : 'bg-[#1e1c18] border-[#3a362f] text-[#a8a092] hover:text-[#f3efe6]'
            }`}
          >
            {showXRay ? (
              <Eye className="h-3.5 w-3.5" />
            ) : (
              <EyeOff className="h-3.5 w-3.5" />
            )}
            <span className="hidden min-[350px]:inline">Rayon X</span>
          </button>

          {activeTab === 'play' && isGameInProgress && (
            <button
              type="button"
              onClick={resignGame}
              aria-label="Abandonner la partie"
              className="min-h-[36px] inline-flex items-center gap-1 rounded-lg bg-[#1e1c18] hover:bg-[#381b18] border border-[#3a362f] hover:border-[#e84a3f]/50 px-2 text-[11px] font-semibold text-[#cfc7b8] hover:text-[#ffaba1] transition"
            >
              <Flag className="h-3.5 w-3.5" />
              <span className="hidden min-[380px]:inline">Abandon</span>
            </button>
          )}

          {activeTab === 'play' && state.phase === 'finished' && (
            <button
              type="button"
              onClick={resetToSetup}
              aria-label="Nouvelle configuration"
              className="min-h-[36px] inline-flex items-center gap-1 rounded-lg bg-[#1e1c18] border border-[#3a362f] px-2 text-[11px] font-semibold text-[#cfc7b8] transition"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>Config</span>
            </button>
          )}
        </div>
      </header>

      {/* Contenu principal par onglet */}
      <main className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
        {activeTab === 'play' && (
          <>
            {state.phase === 'empty' && (
              <SetupPanel
                initialConfig={state.config}
                onStartGame={startGame}
              />
            )}

            {state.phase === 'error' && (
              <div className="flex-1 min-h-0 flex items-center justify-center p-4">
                <div className="w-full max-w-sm rounded-2xl bg-[#1e1c18] border border-[#e84a3f]/50 p-5 text-center space-y-3">
                  <div className="mx-auto h-11 w-11 rounded-full bg-[#e84a3f]/15 flex items-center justify-center">
                    <AlertTriangle className="h-5 w-5 text-[#e84a3f]" />
                  </div>
                  <h2 className="text-sm font-bold text-[#f3efe6]">
                    Une erreur est survenue
                  </h2>
                  <p className="text-xs text-[#cfc7b8]">
                    {state.errorMessage ?? 'Le moteur a rencontré un problème inattendu.'}
                  </p>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={retryOnError}
                      className="min-h-[48px] rounded-full bg-[#52b74a] hover:bg-[#5fd43f] text-xs font-extrabold text-[#0c1a0a]"
                    >
                      Réessayer
                    </button>
                    <button
                      type="button"
                      onClick={resetToSetup}
                      className="min-h-[48px] rounded-xl bg-[#26231e] border border-[#3a362f] text-xs font-bold text-[#f3efe6]"
                    >
                      Nouvelle partie
                    </button>
                  </div>
                </div>
              </div>
            )}

            {(state.phase === 'ready' ||
              state.phase === 'ai_thinking' ||
              state.phase === 'finished' ||
              state.phase === 'reviewing') && (
              <div className="flex-1 min-h-0 flex flex-col justify-between gap-1.5 px-2.5 py-1.5">
                {/* En-tête adversaire (IA) collé juste au-dessus de la grille */}
                <div className="shrink-0 w-full max-w-[440px] mx-auto">
                  <ClockBar
                    variant="ai"
                    label={`IA · ${PROFILE_LABELS[state.config.botProfile]}`}
                    botLevel={state.config.botLevel}
                    isActive={isAiTurn}
                    wallsLeft={aiWallsLeft}
                    remainingMs={state.clock.remainingMs[aiPlayer]}
                    isLowTime={isAiTurn && state.clock.isLowTime}
                    bfsDistance={bfsDistances.ai}
                  />
                </div>

                {/* Plateau centré, maximisé sans scroll vertical */}
                <div className="flex-1 min-h-0 flex items-center justify-center">
                  <div className="w-full max-w-[min(100%,calc(100dvh-292px))] aspect-square">
                    <Board
                      svgRef={boardSvgRef}
                      snapshot={state.snapshot}
                      humanPlayer={humanPlayer}
                      legalPawnMoves={isHumanTurn ? state.legalPawnMoves : []}
                      ghostWall={state.ghostWall}
                      hintMove={isHumanTurn ? hintMove : null}
                      wallOwners={wallOwners}
                      winner={state.winner}
                      interactive={isHumanTurn}
                      showXRay={showXRay}
                      onMovePawn={movePawn}
                      onPreviewWall={previewWallAtView}
                    />
                  </div>
                </div>

                {/* Pied de plateau humain collé juste sous la grille */}
                <div className="shrink-0 w-full max-w-[440px] mx-auto">
                  <ClockBar
                    variant="human"
                    label={`Vous (J${humanPlayer + 1})`}
                    isActive={isHumanTurn}
                    wallsLeft={humanWallsLeft}
                    remainingMs={state.clock.remainingMs[humanPlayer]}
                    isLowTime={isHumanTurn && state.clock.isLowTime}
                    bfsDistance={bfsDistances.human}
                    statusMessage={humanStatusMessage}
                    statusIsError={humanStatusIsError}
                  />
                </div>

                {/* Tuiles [ — ] [ | ] en glisser-déposer ou actions fin de partie */}
                <div className="shrink-0 w-full max-w-[440px] mx-auto">
                  {state.phase === 'finished' ? (
                    <div className="grid grid-cols-2 gap-2 py-0.5">
                      <button
                        type="button"
                        onClick={handleLaunchReview}
                        disabled={state.history.length === 0}
                        className="min-h-[48px] flex items-center justify-center gap-1.5 rounded-full bg-[#52b74a] hover:bg-[#5fd43f] disabled:opacity-40 text-xs font-extrabold text-[#0c1a0a] transition"
                      >
                        <BarChart3 className="h-4 w-4" />
                        <span>Analyser la partie</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => startGame(state.config)}
                        className="min-h-[48px] flex items-center justify-center gap-1.5 rounded-xl bg-[#24211d] hover:bg-[#2c2924] border border-[#3c3832] text-xs font-bold text-[#f3efe6] transition"
                      >
                        <RotateCcw className="h-4 w-4" />
                        <span>Revanche</span>
                      </button>
                    </div>
                  ) : (
                    <WallActionBar
                      boardSvgRef={boardSvgRef}
                      humanPlayer={humanPlayer}
                      wallsLeft={humanWallsLeft}
                      interactive={isHumanTurn}
                      ghostWall={state.ghostWall}
                      leadingSlot={
                        <button
                          type="button"
                          onClick={undoLastTurn}
                          disabled={!canUndo}
                          aria-label={`Annuler le dernier coup (${undosLeft} restants)`}
                          className={`min-h-[56px] w-full max-w-[82px] flex flex-col items-center justify-center gap-0.5 rounded-xl border text-[10px] font-bold transition ${
                            canUndo
                              ? 'bg-[#24211d] hover:bg-[#2c2924] active:scale-95 border-[#3c3832] text-[#e8e2d5]'
                              : 'bg-[#1c1a16] border-[#2d2a24] text-[#6e685d] opacity-45 cursor-not-allowed'
                          }`}
                        >
                          <Undo2 className="h-4 w-4" />
                          <span>Retour ({undosLeft})</span>
                        </button>
                      }
                      trailingSlot={
                        <button
                          type="button"
                          onClick={requestHint}
                          disabled={!isHumanTurn || hintsLeft <= 0 || isHintLoading}
                          aria-label={`Demander un indice (${hintsLeft} restants)`}
                          className={`min-h-[56px] w-full max-w-[82px] flex flex-col items-center justify-center gap-0.5 rounded-xl border text-[10px] font-bold transition ${
                            isHumanTurn && hintsLeft > 0 && !isHintLoading
                              ? 'bg-[#24211d] hover:bg-[#2e2a1b] active:scale-95 border-[#facc15]/40 text-[#fde047]'
                              : 'bg-[#1c1a16] border-[#2d2a24] text-[#6e685d] opacity-45 cursor-not-allowed'
                          }`}
                        >
                          <Lightbulb className="h-4 w-4" />
                          <span>
                            {isHintLoading ? 'Calcul…' : `Hint (${hintsLeft})`}
                          </span>
                        </button>
                      }
                      onPreviewWall={previewWallAtView}
                      onPlaceWallDirect={placeWallDirect}
                      onRotate={rotateGhostWall}
                      onConfirm={confirmGhostWall}
                      onCancel={cancelGhostWall}
                      onDragStatusChange={(dragging, hint) => {
                        setIsDraggingWall(dragging);
                        setDragOffBoardHint(hint);
                      }}
                    />
                  )}
                </div>

                {/* Modal de fin de partie */}
                {state.phase === 'finished' && !endModalDismissed && (
                  <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="game-end-title"
                    className="absolute inset-0 z-20 flex items-end sm:items-center justify-center bg-[#14130f]/80 backdrop-blur-xs p-3"
                  >
                    <div className="w-full max-w-sm rounded-2xl bg-[#1e1c18] border border-[#3a362f] p-4 shadow-2xl space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`h-10 w-10 rounded-xl flex items-center justify-center border ${
                              humanWon
                                ? 'bg-[#5fd43f]/15 border-[#5fd43f]/50 text-[#96f576]'
                                : 'bg-[#e84a3f]/15 border-[#e84a3f]/50 text-[#ffaba1]'
                            }`}
                          >
                            <Trophy className="h-5 w-5" />
                          </div>
                          <div>
                            <h2
                              id="game-end-title"
                              className={`text-base font-extrabold ${
                                humanWon ? 'text-[#96f576]' : 'text-[#ffaba1]'
                              }`}
                            >
                              {humanWon ? 'Victoire !' : 'Défaite'}
                            </h2>
                            <p className="text-xs text-[#a8a092]">
                              {formatEndReason(state.endReason)} ·{' '}
                              {state.history.length} coups joués
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setEndModalDismissed(true)}
                          aria-label="Fermer et voir le plateau"
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#a8a092] hover:text-[#f3efe6] hover:bg-[#26231e]"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="space-y-2 pt-1">
                        <button
                          type="button"
                          onClick={handleLaunchReview}
                          disabled={state.history.length === 0}
                          className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-full bg-[#52b74a] hover:bg-[#5fd43f] disabled:opacity-40 text-sm font-extrabold text-[#0c1a0a] shadow-lg transition"
                        >
                          <Sparkles className="h-4 w-4" />
                          <span>Analyser la partie (Game Review)</span>
                        </button>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => startGame(state.config)}
                            className="min-h-[48px] flex items-center justify-center gap-1.5 rounded-xl bg-[#26231e] hover:bg-[#33302b] border border-[#3a362f] text-xs font-bold text-[#f3efe6] transition"
                          >
                            <RotateCcw className="h-4 w-4" />
                            <span>Revanche</span>
                          </button>

                          <button
                            type="button"
                            onClick={resetToSetup}
                            className="min-h-[48px] flex items-center justify-center gap-1.5 rounded-xl bg-[#14130f] hover:bg-[#26231e] border border-[#3a362f] text-xs font-semibold text-[#cfc7b8] transition"
                          >
                            <Settings2 className="h-4 w-4" />
                            <span>Nouvelle config</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {activeTab === 'analyse' && (
          <ReviewPanel
            isAnalyzing={state.phase === 'reviewing'}
            progress={state.reviewProgress}
            report={state.reviewReport}
            hasHistory={state.history.length > 0}
            showXRay={showXRay}
            onTriggerReview={triggerReview}
            onCancelReview={cancelReview}
            onReplayFromMove={handleReplayFromReview}
            onGoToPlay={() => setActiveTab('play')}
          />
        )}

        {activeTab === 'puzzles' && (
          <PuzzlePanel
            showXRay={showXRay}
            onMistakeListChanged={refreshMistakeCount}
            onGoToPlay={() => setActiveTab('play')}
          />
        )}

        {/* Sheet Menu ≡ */}
        {menuOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Menu Blocade"
            className="absolute inset-0 z-30 flex items-end justify-center bg-[#14130f]/75 backdrop-blur-xs p-3"
            onClick={() => setMenuOpen(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl bg-[#1e1c18] border border-[#3a362f] p-3 space-y-2 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-1 pb-1 border-b border-[#2c2924]">
                <span className="text-xs font-bold uppercase tracking-wider text-[#a8a092]">
                  Menu rapide
                </span>
                <button
                  type="button"
                  onClick={() => setMenuOpen(false)}
                  aria-label="Fermer le menu"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#a8a092] hover:text-[#f3efe6]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  resetToSetup();
                  setActiveTab('play');
                }}
                className="w-full min-h-[46px] flex items-center gap-2.5 rounded-xl bg-[#26231e] hover:bg-[#33302b] border border-[#3a362f] px-3 text-xs font-bold text-[#f3efe6]"
              >
                <Settings2 className="h-4 w-4 text-[#5fd43f]" />
                <span>Nouvelle partie / Config</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowXRay((v) => !v);
                  setMenuOpen(false);
                }}
                className="w-full min-h-[46px] flex items-center justify-between rounded-xl bg-[#26231e] hover:bg-[#33302b] border border-[#3a362f] px-3 text-xs font-bold text-[#f3efe6]"
              >
                <span className="flex items-center gap-2.5">
                  {showXRay ? (
                    <Eye className="h-4 w-4 text-[#5fd43f]" />
                  ) : (
                    <EyeOff className="h-4 w-4 text-[#a8a092]" />
                  )}
                  <span>Rayon X (chemins BFS)</span>
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                    showXRay
                      ? 'bg-[#52b74a] text-[#0c1a0a]'
                      : 'bg-[#14130f] text-[#9c9588]'
                  }`}
                >
                  {showXRay ? 'ACTIF' : 'INACTIF'}
                </span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('play');
                    setMenuOpen(false);
                  }}
                  className="min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl bg-[#14130f] border border-[#3a362f] text-xs font-bold text-[#cfc7b8]"
                >
                  <Gamepad2 className="h-4 w-4 text-[#5fd43f]" />
                  <span>Jouer</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('analyse');
                    setMenuOpen(false);
                  }}
                  className="min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl bg-[#14130f] border border-[#3a362f] text-xs font-bold text-[#cfc7b8]"
                >
                  <BarChart3 className="h-4 w-4 text-[#5fd43f]" />
                  <span>Analyse</span>
                </button>
              </div>

              {isGameInProgress && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    resignGame();
                  }}
                  className="w-full min-h-[46px] flex items-center gap-2.5 rounded-xl bg-[#2b1a18] hover:bg-[#381b18] border border-[#e84a3f]/50 px-3 text-xs font-bold text-[#ffaba1]"
                >
                  <Flag className="h-4 w-4 text-[#e84a3f]" />
                  <span>Abandonner la partie</span>
                </button>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Barre de navigation basse style Blocade */}
      <nav
        aria-label="Navigation principale"
        className="safe-bottom shrink-0 flex items-center justify-between gap-3 border-t border-[#26231e] bg-[#14130f] px-4 pt-1.5"
      >
        {/* Gauche : Menu ≡ */}
        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          aria-expanded={menuOpen}
          aria-label="Ouvrir le menu"
          className="min-h-[46px] min-w-[60px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-bold text-[#cfc7b8] hover:text-[#f3efe6] transition"
        >
          <Menu className="h-5 w-5" />
          <span>Menu</span>
        </button>

        {/* Centre : Pilule verte #52b74a arrondie style Blocade */}
        {activeTab === 'play' ? (
          <button
            type="button"
            onClick={() => setActiveTab('analyse')}
            className="min-h-[46px] px-7 flex items-center justify-center gap-2 rounded-full bg-[#52b74a] hover:bg-[#5fd43f] active:scale-[0.98] text-xs font-extrabold text-[#0c1a0a] shadow-lg transition"
          >
            <Sparkles
              className={`h-4 w-4 ${
                state.phase === 'reviewing' ? 'animate-spin' : ''
              }`}
            />
            <span>
              {state.phase === 'reviewing' ? 'Analyse…' : 'Analyse'}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setActiveTab('play')}
            className="min-h-[46px] px-7 flex items-center justify-center gap-2 rounded-full bg-[#52b74a] hover:bg-[#5fd43f] active:scale-[0.98] text-xs font-extrabold text-[#0c1a0a] shadow-lg transition"
          >
            <Gamepad2 className="h-4 w-4" />
            <span>Jouer</span>
          </button>
        )}

        {/* Droite : Puzzles avec badge compteur */}
        <button
          type="button"
          onClick={() => setActiveTab('puzzles')}
          className={`relative min-h-[46px] min-w-[60px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-bold transition ${
            activeTab === 'puzzles'
              ? 'text-[#5fd43f]'
              : 'text-[#cfc7b8] hover:text-[#f3efe6]'
          }`}
        >
          <div className="relative">
            <Puzzle className="h-5 w-5" />
            {mistakeCount > 0 && (
              <span className="absolute -top-1.5 -right-3 min-w-[16px] h-4 rounded-full bg-[#e84a3f] px-1 flex items-center justify-center text-[10px] font-extrabold text-white tabular-nums">
                {mistakeCount > 99 ? '99+' : mistakeCount}
              </span>
            )}
          </div>
          <span>Puzzles</span>
        </button>
      </nav>
    </div>
  );
}

export default App;
