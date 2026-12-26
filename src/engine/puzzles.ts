// src/engine/puzzles.ts — Puzzles d'entraînement intégrés vérifiés & fabrique de carnet d'erreurs

import type {
  AnyPuzzle,
  MistakePuzzle,
  Move,
  ReviewedMove,
  TrainingPuzzle,
} from '../types/game';
import { computeBoardSignature, fromSnapshot, movesEqual } from './board';

export const moveEquals = movesEqual;

/**
 * 5 puzzles tactiques intégrés 100 % légaux et vérifiés par le moteur.
 * Tous les snapshots utilisent des coordonnées canoniques (P0 vise row=0, P1 vise row=8).
 */
export const BUILTIN_PUZZLES: readonly TrainingPuzzle[] = [
  {
    id: 'builtin-winning-jump-1',
    titleFr: 'Le saut de la victoire',
    theme: 'winning_jump',
    difficulty: 'easy',
    snapshot: {
      pawns: [
        { row: 2, col: 4 },
        { row: 1, col: 4 },
      ],
      wallsLeft: [0, 0],
      walls: [],
      turn: 0,
    },
    playerToMove: 0,
    acceptedMoves: [{ kind: 'pawn', to: { row: 0, col: 4 } }],
    bestMove: { kind: 'pawn', to: { row: 0, col: 4 } },
    hintFr: 'Regardez la règle du saut droit par-dessus le pion adverse.',
    explanationFr:
      'En sautant directement par-dessus le pion adverse en (2, 5), vous atteignez la ligne d’arrivée (1, 5) en un seul coup gagnant !',
    source: 'builtin',
  },
  {
    id: 'builtin-anti-rush-block-1',
    titleFr: 'Stopper la percée adverse',
    theme: 'anti_rush_block',
    difficulty: 'medium',
    snapshot: {
      pawns: [
        { row: 4, col: 4 },
        { row: 6, col: 4 },
      ],
      wallsLeft: [1, 0],
      walls: [
        { row: 6, col: 0, orientation: 'H' },
        { row: 6, col: 2, orientation: 'H' },
        { row: 6, col: 6, orientation: 'H' },
      ],
      turn: 0,
    },
    playerToMove: 0,
    acceptedMoves: [{ kind: 'wall', wall: { row: 6, col: 4, orientation: 'H' } }],
    bestMove: { kind: 'wall', wall: { row: 6, col: 4, orientation: 'H' } },
    hintFr: 'Un seul mur horizontal ferme la brèche entre les murs déjà posés sans chevauchement.',
    explanationFr:
      'Vous êtes en retard dans la course (4 cases contre 2). En posant le mur horizontal (7, 5), vous refermez le passage et infligez un détour de +4 cases à l’adversaire pour renverser la partie.',
    source: 'builtin',
  },
  {
    id: 'builtin-detour-extension-1',
    titleFr: 'Prolonger le rempart',
    theme: 'detour_extension',
    difficulty: 'medium',
    snapshot: {
      pawns: [
        { row: 6, col: 8 },
        { row: 4, col: 4 },
      ],
      wallsLeft: [1, 0],
      walls: [
        { row: 4, col: 0, orientation: 'H' },
        { row: 4, col: 2, orientation: 'H' },
        { row: 4, col: 6, orientation: 'H' },
      ],
      turn: 0,
    },
    playerToMove: 0,
    acceptedMoves: [{ kind: 'wall', wall: { row: 4, col: 4, orientation: 'H' } }],
    bestMove: { kind: 'wall', wall: { row: 4, col: 4, orientation: 'H' } },
    hintFr: 'Prolongez la barrière horizontale sur la ligne 5 pour rejoindre le mur de droite.',
    explanationFr:
      'En prolongeant le mur horizontal en (5, 5), vous raccordez les murs existants et forcez le pion adverse à contourner jusqu’à la colonne 9 (+4 cases de détour).',
    source: 'builtin',
  },
  {
    id: 'builtin-wall-economy-1',
    titleFr: 'Économiser son dernier mur',
    theme: 'wall_economy',
    difficulty: 'easy',
    snapshot: {
      pawns: [
        { row: 2, col: 4 },
        { row: 4, col: 4 },
      ],
      wallsLeft: [1, 0],
      walls: [],
      turn: 0,
    },
    playerToMove: 0,
    acceptedMoves: [{ kind: 'pawn', to: { row: 1, col: 4 } }],
    bestMove: { kind: 'pawn', to: { row: 1, col: 4 } },
    hintFr: 'Vous avez déjà une avance confortable en distance : est-ce vraiment le moment de poser un mur ?',
    explanationFr:
      'Vous êtes à 2 cases du but contre 4 pour l’adversaire qui n’a plus de murs. Poser un mur ne rapporte rien de décisif : avancer vers (2, 5) gagne proprement.',
    source: 'builtin',
  },
  {
    id: 'builtin-trapping-defense-1',
    titleFr: 'Défendre face au grand détour',
    theme: 'trapping_defense',
    difficulty: 'hard',
    snapshot: {
      pawns: [
        { row: 3, col: 2 },
        { row: 4, col: 6 },
      ],
      wallsLeft: [0, 1],
      walls: [
        { row: 2, col: 0, orientation: 'H' },
        { row: 2, col: 2, orientation: 'H' },
        { row: 2, col: 4, orientation: 'H' },
      ],
      turn: 0,
    },
    playerToMove: 0,
    acceptedMoves: [{ kind: 'pawn', to: { row: 3, col: 3 } }],
    bestMove: { kind: 'pawn', to: { row: 3, col: 3 } },
    hintFr: 'Trouvez la sortie la plus courte vers l’ouverture du mur horizontal à droite.',
    explanationFr:
      'Le mur bloque les colonnes 1 à 6 : reculer ou partir à gauche vous enferme dans un cul-de-sac. Avancer directement vers la droite raccourcit votre sortie vers la colonne 7.',
    source: 'builtin',
  },
];

/** Vérifie si un coup candidat résout le puzzle donné. */
export function checkPuzzleSolution(puzzle: AnyPuzzle, candidate: Move): boolean {
  if (puzzle.source === 'builtin') {
    return puzzle.acceptedMoves.some((m) => movesEqual(m, candidate));
  }
  return movesEqual(puzzle.bestMove, candidate);
}

/**
 * Transforme un coup `mistake` ou `blunder` issu du Game Review en puzzle personnel
 * destiné au carnet d'erreurs `localStorage`.
 */
export function createMistakePuzzleFromReview(
  gameId: string,
  review: ReviewedMove,
): MistakePuzzle | null {
  if (review.quality !== 'mistake' && review.quality !== 'blunder') {
    return null;
  }

  const board = fromSnapshot(review.snapshotBefore);
  const signature = computeBoardSignature(board);
  const id = `mistake-${gameId}-p${review.ply}`;

  return {
    id,
    schemaVersion: 1,
    createdAtMs: Date.now(),
    gameId,
    ply: review.ply,
    signature,
    quality: review.quality,
    evalLoss: review.evalLoss,
    snapshot: review.snapshotBefore,
    playerToMove: review.player,
    blunderMove: review.playedMove,
    bestMove: review.bestMove,
    explanationFr: review.explanationFr,
    solvedCount: 0,
    lastAttemptAtMs: null,
    source: 'personal',
  };
}
