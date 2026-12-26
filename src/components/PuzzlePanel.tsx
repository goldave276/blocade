import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Eye,
  HelpCircle,
  Puzzle,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AnyPuzzle,
  CellCoord,
  GhostWallDraft,
  MistakePuzzle,
  Move,
  PuzzleDifficulty,
  TrainingPuzzle,
  ViewWallPlacement,
  WallPlacement,
} from '../types/game';
import { fromSnapshot } from '../engine/board';
import { shouldFlipBoard, viewToCanonicalWall } from '../engine/coords';
import { BUILTIN_PUZZLES, checkPuzzleSolution } from '../engine/puzzles';
import { getLegalPawnMoves, validateWallPlacement } from '../engine/rules';
import { hapticInvalid, hapticPlaceWall, hapticTap, hapticVictory } from '../lib/haptics';
import {
  clearMistakePuzzles,
  deleteMistakePuzzle,
  loadMistakePuzzles,
  markPuzzleSolved,
} from '../lib/storage';
import { Board, type ReviewBoardOverlay } from './Board';
import { WallActionBar } from './WallActionBar';

export interface PuzzlePanelProps {
  readonly showXRay: boolean;
  readonly onMistakeListChanged: () => void;
  readonly onGoToPlay: () => void;
}

type PuzzleSubTab = 'builtin' | 'mistakes';
type SolveStatus = 'idle' | 'solved' | 'wrong' | 'revealed';

const DIFFICULTY_LABEL: Readonly<Record<PuzzleDifficulty, string>> = {
  easy: 'Facile',
  medium: 'Moyen',
  hard: 'Difficile',
};

const DIFFICULTY_BADGE: Readonly<Record<PuzzleDifficulty, string>> = {
  easy: 'bg-[#5fd43f]/15 text-[#96f576] border-[#5fd43f]/45',
  medium: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  hard: 'bg-[#e84a3f]/20 text-[#ffaba1] border-[#e84a3f]/50',
};

function getPuzzleTitle(puzzle: AnyPuzzle): string {
  if (puzzle.source === 'builtin') {
    return puzzle.titleFr;
  }
  const kind = puzzle.quality === 'blunder' ? 'Gaffe' : 'Erreur';
  return `${kind} · Coup #${puzzle.ply + 1}`;
}

export const PuzzlePanel: React.FC<PuzzlePanelProps> = ({
  showXRay,
  onMistakeListChanged,
  onGoToPlay,
}) => {
  const [subTab, setSubTab] = useState<PuzzleSubTab>('builtin');
  const [mistakes, setMistakes] = useState<readonly MistakePuzzle[]>(() =>
    loadMistakePuzzles(),
  );
  const [selectedId, setSelectedId] = useState<string>(
    BUILTIN_PUZZLES[0]?.id ?? '',
  );
  const [confirmClearAll, setConfirmClearAll] = useState<boolean>(false);

  const [ghostWall, setGhostWall] = useState<GhostWallDraft | null>(null);
  const [showHint, setShowHint] = useState<boolean>(false);
  const [solveStatus, setSolveStatus] = useState<SolveStatus>('idle');
  const [lastAttemptMove, setLastAttemptMove] = useState<Move | null>(null);
  const [wallError, setWallError] = useState<string | null>(null);

  const boardSvgRef = useRef<SVGSVGElement | null>(null);

  const activeList: readonly AnyPuzzle[] =
    subTab === 'builtin' ? BUILTIN_PUZZLES : mistakes;

  const activePuzzle: AnyPuzzle | null = useMemo(() => {
    if (activeList.length === 0) return null;
    return activeList.find((p) => p.id === selectedId) ?? activeList[0] ?? null;
  }, [activeList, selectedId]);

  useEffect(() => {
    setMistakes(loadMistakePuzzles());
  }, []);

  const resetAttemptState = useCallback(() => {
    setGhostWall(null);
    setShowHint(false);
    setSolveStatus('idle');
    setLastAttemptMove(null);
    setWallError(null);
  }, []);

  const handleSelectSubTab = (tab: PuzzleSubTab) => {
    setSubTab(tab);
    setConfirmClearAll(false);
    resetAttemptState();
    const list: readonly AnyPuzzle[] =
      tab === 'builtin' ? BUILTIN_PUZZLES : mistakes;
    setSelectedId(list[0]?.id ?? '');
  };

  const handleSelectPuzzle = (puzzle: AnyPuzzle) => {
    setSelectedId(puzzle.id);
    resetAttemptState();
  };

  const legalPawnMoves = useMemo(() => {
    if (!activePuzzle) return [];
    const board = fromSnapshot(activePuzzle.snapshot);
    return getLegalPawnMoves(board, activePuzzle.playerToMove);
  }, [activePuzzle]);

  const submitCandidateMove = useCallback(
    (candidate: Move) => {
      if (!activePuzzle || solveStatus === 'solved' || solveStatus === 'revealed') {
        return;
      }
      setGhostWall(null);
      setWallError(null);
      setLastAttemptMove(candidate);

      const solved = checkPuzzleSolution(activePuzzle, candidate);
      if (solved) {
        hapticVictory();
        setSolveStatus('solved');
        if (activePuzzle.source === 'personal') {
          const next = markPuzzleSolved(activePuzzle.id);
          setMistakes(next);
          onMistakeListChanged();
        }
      } else {
        hapticInvalid();
        setSolveStatus('wrong');
      }
    },
    [activePuzzle, solveStatus, onMistakeListChanged],
  );

  const handleMovePawn = useCallback(
    (to: CellCoord) => {
      hapticTap();
      submitCandidateMove({ kind: 'pawn', to });
    },
    [submitCandidateMove],
  );

  const handlePreviewWall = useCallback(
    (viewWall: ViewWallPlacement) => {
      if (!activePuzzle || solveStatus === 'solved' || solveStatus === 'revealed') {
        return;
      }
      const flip = shouldFlipBoard(activePuzzle.playerToMove);
      const canonicalWall = viewToCanonicalWall(viewWall, flip);
      const board = fromSnapshot(activePuzzle.snapshot);
      const validation = validateWallPlacement(board, canonicalWall);
      setWallError(null);
      setGhostWall({
        viewWall,
        canonicalWall,
        validation,
      });
    },
    [activePuzzle, solveStatus],
  );

  const handlePlaceWallDirect = useCallback(
    (wall: WallPlacement): boolean => {
      if (!activePuzzle || solveStatus === 'solved' || solveStatus === 'revealed') {
        return false;
      }
      const board = fromSnapshot(activePuzzle.snapshot);
      const validation = validateWallPlacement(board, wall);
      if (!validation.legal) {
        hapticInvalid();
        setWallError(validation.messageFr);
        setGhostWall(null);
        return false;
      }
      hapticPlaceWall();
      submitCandidateMove({ kind: 'wall', wall });
      return true;
    },
    [activePuzzle, solveStatus, submitCandidateMove],
  );

  const handleRotateGhostWall = useCallback(() => {
    if (!ghostWall) return;
    hapticTap();
    const nextOrient = ghostWall.viewWall.orientation === 'H' ? 'V' : 'H';
    handlePreviewWall({
      row: ghostWall.viewWall.row,
      col: ghostWall.viewWall.col,
      orientation: nextOrient,
    } as ViewWallPlacement);
  }, [ghostWall, handlePreviewWall]);

  const handleConfirmGhostWall = useCallback(() => {
    if (!ghostWall || !ghostWall.validation.legal) {
      hapticInvalid();
      return;
    }
    hapticPlaceWall();
    submitCandidateMove({ kind: 'wall', wall: ghostWall.canonicalWall });
  }, [ghostWall, submitCandidateMove]);

  const handleDeleteMistake = (id: string) => {
    const next = deleteMistakePuzzle(id);
    setMistakes(next);
    onMistakeListChanged();
    if (selectedId === id) {
      setSelectedId(next[0]?.id ?? '');
      resetAttemptState();
    }
  };

  const handleClearAllMistakes = () => {
    if (!confirmClearAll) {
      setConfirmClearAll(true);
      return;
    }
    clearMistakePuzzles();
    setMistakes([]);
    setConfirmClearAll(false);
    setSelectedId('');
    resetAttemptState();
    onMistakeListChanged();
  };

  const handleNextPuzzle = () => {
    if (!activePuzzle || activeList.length === 0) return;
    const idx = activeList.findIndex((p) => p.id === activePuzzle.id);
    const nextIdx = (idx + 1) % activeList.length;
    const nextPuzzle = activeList[nextIdx];
    if (nextPuzzle) {
      handleSelectPuzzle(nextPuzzle);
    }
  };

  const reviewOverlay: ReviewBoardOverlay | null = useMemo(() => {
    if (!activePuzzle) return null;
    if (solveStatus === 'solved' || solveStatus === 'revealed') {
      return {
        playedMove: activePuzzle.bestMove,
        bestMove: activePuzzle.bestMove,
        quality: 'best',
        mover: activePuzzle.playerToMove,
      };
    }
    if (solveStatus === 'wrong' && lastAttemptMove) {
      return {
        playedMove: lastAttemptMove,
        bestMove: lastAttemptMove,
        quality: 'mistake',
        mover: activePuzzle.playerToMove,
      };
    }
    return null;
  }, [activePuzzle, solveStatus, lastAttemptMove]);

  const wallsLeftForActive = activePuzzle
    ? activePuzzle.snapshot.wallsLeft[activePuzzle.playerToMove]
    : 0;

  const isInteractive =
    activePuzzle !== null && solveStatus !== 'solved' && solveStatus !== 'revealed';

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Sous-onglets Puzzles / Carnet d'erreurs */}
      <div className="shrink-0 px-3 pt-2.5 pb-2">
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#1e1c18] border border-[#3a362f] p-1">
          <button
            type="button"
            onClick={() => handleSelectSubTab('builtin')}
            className={`min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition ${
              subTab === 'builtin'
                ? 'bg-[#52b74a] text-[#0c1a0a] shadow'
                : 'text-[#a8a092] hover:text-[#f3efe6]'
            }`}
          >
            <Puzzle className="h-4 w-4" />
            <span>Puzzles ({BUILTIN_PUZZLES.length})</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectSubTab('mistakes')}
            className={`min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition ${
              subTab === 'mistakes'
                ? 'bg-[#52b74a] text-[#0c1a0a] shadow'
                : 'text-[#a8a092] hover:text-[#f3efe6]'
            }`}
          >
            <BookOpen className="h-4 w-4" />
            <span>Carnet ({mistakes.length})</span>
          </button>
        </div>
      </div>

      {/* Contenu principal scrollable */}
      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-3 pb-3 space-y-2.5">
        {/* État vide du carnet d'erreurs */}
        {subTab === 'mistakes' && mistakes.length === 0 && (
          <div className="rounded-2xl bg-[#1e1c18] border border-[#3a362f] p-5 text-center space-y-3 mt-2">
            <div className="mx-auto h-11 w-11 rounded-full bg-[#26231e] border border-[#3a362f] flex items-center justify-center">
              <BookOpen className="h-5 w-5 text-[#a8a092]" />
            </div>
            <h2 className="text-sm font-bold text-[#f3efe6]">
              Votre carnet d’erreurs est vide
            </h2>
            <p className="text-xs text-[#a8a092] leading-relaxed">
              Lancez un Game Review après une partie : vos erreurs et gaffes seront automatiquement transformées en exercices ciblés ici.
            </p>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleSelectSubTab('builtin')}
                className="min-h-[44px] rounded-xl bg-[#26231e] hover:bg-[#33302b] border border-[#3a362f] text-xs font-bold text-[#f3efe6] transition"
              >
                Voir les puzzles
              </button>
              <button
                type="button"
                onClick={onGoToPlay}
                className="min-h-[44px] rounded-full bg-[#52b74a] hover:bg-[#5fd43f] text-xs font-extrabold text-[#0c1a0a] transition"
              >
                Jouer une partie
              </button>
            </div>
          </div>
        )}

        {/* Sélecteur horizontal compact sans scrollbar */}
        {activeList.length > 0 && (
          <div className="space-y-1.5">
            {subTab === 'mistakes' && (
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[11px] text-[#a8a092]">
                  {mistakes.length} position{mistakes.length > 1 ? 's' : ''} à travailler
                </span>
                <button
                  type="button"
                  onClick={handleClearAllMistakes}
                  className={`min-h-[36px] inline-flex items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold border transition ${
                    confirmClearAll
                      ? 'bg-[#e84a3f] border-[#ffaba1] text-white'
                      : 'bg-[#1e1c18] border-[#3a362f] text-[#ffaba1] hover:border-[#e84a3f]/60'
                  }`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{confirmClearAll ? 'Confirmer vider ?' : 'Vider le carnet'}</span>
                </button>
              </div>
            )}

            <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
              {activeList.map((item, idx) => {
                const isSelected = activePuzzle?.id === item.id;
                const isSolvedPersonal =
                  item.source === 'personal' && item.solvedCount > 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectPuzzle(item)}
                    className={`shrink-0 min-h-[44px] flex items-center gap-1.5 rounded-xl px-3 py-1.5 border text-xs font-semibold transition ${
                      isSelected
                        ? 'bg-[#202d1c] border-[#5fd43f] text-[#f3efe6]'
                        : 'bg-[#1e1c18] border-[#3a362f] text-[#cfc7b8] hover:border-[#524c42]'
                    }`}
                  >
                    <span className="tabular-nums text-[11px] text-[#9c9588]">
                      #{idx + 1}
                    </span>
                    <span className="max-w-[140px] truncate">
                      {getPuzzleTitle(item)}
                    </span>
                    {isSolvedPersonal && (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#5fd43f] shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Zone active du puzzle */}
        {activePuzzle && (
          <div className="space-y-2">
            {/* Carte méta puzzle */}
            <div className="rounded-2xl bg-[#1e1c18] border border-[#3a362f] p-3 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h2 className="text-sm font-bold text-[#f3efe6]">
                    {getPuzzleTitle(activePuzzle)}
                  </h2>
                  {activePuzzle.source === 'builtin' ? (
                    <span
                      className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${
                        DIFFICULTY_BADGE[(activePuzzle as TrainingPuzzle).difficulty]
                      }`}
                    >
                      {DIFFICULTY_LABEL[(activePuzzle as TrainingPuzzle).difficulty]}
                    </span>
                  ) : (
                    <span className="rounded-md border border-[#e84a3f]/50 bg-[#e84a3f]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#ffaba1]">
                      -{activePuzzle.evalLoss.toFixed(2)} c.
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#a8a092] mt-0.5">
                  Trouvez le meilleur coup · Murs disponibles :{' '}
                  <span className="font-bold text-[#e8e2d5]">
                    {wallsLeftForActive}
                  </span>
                  {activePuzzle.source === 'personal' &&
                    activePuzzle.solvedCount > 0 && (
                      <span className="ml-2 text-[#5fd43f] font-semibold">
                        · Réussi {activePuzzle.solvedCount}×
                      </span>
                    )}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {isInteractive && (
                  <button
                    type="button"
                    onClick={() => setShowHint((h) => !h)}
                    aria-label="Afficher ou masquer l’indice"
                    className={`min-h-[38px] inline-flex items-center gap-1 rounded-xl px-2.5 text-[11px] font-bold border transition ${
                      showHint
                        ? 'bg-[#2b2619] border-amber-500/50 text-amber-200'
                        : 'bg-[#26231e] border-[#3a362f] text-[#cfc7b8]'
                    }`}
                  >
                    <HelpCircle className="h-3.5 w-3.5 text-amber-300" />
                    <span>Indice</span>
                  </button>
                )}

                {activePuzzle.source === 'personal' && (
                  <button
                    type="button"
                    onClick={() => handleDeleteMistake(activePuzzle.id)}
                    aria-label="Supprimer cette erreur du carnet"
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-[#26231e] hover:bg-[#381b18] border border-[#3a362f] text-[#a8a092] hover:text-[#ffaba1] transition"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Indice affiché */}
            {showHint && isInteractive && (
              <div className="rounded-xl bg-[#262015] border border-amber-500/40 px-3 py-2 text-xs text-amber-100 leading-relaxed">
                {activePuzzle.source === 'builtin'
                  ? activePuzzle.hintFr
                  : `Évitez une perte de ${activePuzzle.evalLoss.toFixed(2)} cases : observez la course aux plus courts chemins et les fermetures de couloir.`}
              </div>
            )}

            {/* Plateau interactif */}
            <div className="mx-auto w-full max-w-[330px]">
              <Board
                svgRef={boardSvgRef}
                snapshot={activePuzzle.snapshot}
                humanPlayer={activePuzzle.playerToMove}
                legalPawnMoves={legalPawnMoves}
                ghostWall={ghostWall}
                interactive={isInteractive}
                showXRay={showXRay}
                reviewOverlay={reviewOverlay}
                onMovePawn={handleMovePawn}
                onPreviewWall={handlePreviewWall}
              />
            </div>

            {/* Erreur mur illégal éventuelle */}
            {wallError && isInteractive && (
              <div
                role="alert"
                className="rounded-xl bg-[#381b18] border border-[#e84a3f]/50 px-3 py-1.5 text-xs font-medium text-[#ffaba1] text-center"
              >
                {wallError}
              </div>
            )}

            {/* Tuiles glisser-déposer [ — ] [ | ] ou barre tap-tap */}
            {isInteractive && (
              <WallActionBar
                boardSvgRef={boardSvgRef}
                humanPlayer={activePuzzle.playerToMove}
                wallsLeft={wallsLeftForActive}
                interactive={isInteractive}
                ghostWall={ghostWall}
                onPreviewWall={handlePreviewWall}
                onPlaceWallDirect={handlePlaceWallDirect}
                onRotate={handleRotateGhostWall}
                onConfirm={handleConfirmGhostWall}
                onCancel={() => {
                  setGhostWall(null);
                  setWallError(null);
                }}
              />
            )}

            {/* Feedback erreur immédiate */}
            {solveStatus === 'wrong' && (
              <div
                role="status"
                className="rounded-2xl bg-[#2b1a18] border border-[#e84a3f]/60 p-3 space-y-2"
              >
                <div className="flex items-center gap-2 text-xs font-bold text-[#ffaba1]">
                  <XCircle className="h-4 w-4 text-[#e84a3f] shrink-0" />
                  <span>Pas tout à fait ! Ce coup n’est pas optimal ici.</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={resetAttemptState}
                    className="min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl bg-[#1e1c18] border border-[#3a362f] text-xs font-bold text-[#f3efe6]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Réessayer</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSolveStatus('revealed');
                      setGhostWall(null);
                    }}
                    className="min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl bg-[#26231e] border border-[#3a362f] text-xs font-bold text-[#96f576]"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>Voir solution</span>
                  </button>
                </div>
              </div>
            )}

            {/* Feedback solution / succès */}
            {(solveStatus === 'solved' || solveStatus === 'revealed') && (
              <div
                role="status"
                className="rounded-2xl bg-[#1b2418] border border-[#5fd43f]/55 p-3 space-y-2.5"
              >
                <div className="flex items-center gap-2 text-xs font-bold text-[#96f576]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    {solveStatus === 'solved'
                      ? 'Bravo ! Meilleur coup trouvé.'
                      : 'Solution affichée sur le plateau.'}
                  </span>
                </div>
                <p className="text-xs text-[#f3efe6] leading-relaxed">
                  {activePuzzle.explanationFr}
                </p>
                {activeList.length > 1 && (
                  <button
                    type="button"
                    onClick={handleNextPuzzle}
                    className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-full bg-[#52b74a] hover:bg-[#5fd43f] text-xs font-extrabold text-[#0c1a0a] transition"
                  >
                    <span>Puzzle suivant</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
