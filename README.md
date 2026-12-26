# Blocade Trainer

Entraîneur tactique **100 % hors-ligne** (Android `.apk` + Web) inspiré de **Blocade / Quoridor**, conçu pour progresser avant les matchs classés.

## Fonctionnalités

- **Règles officielles 9×9** : 10 murs de longueur 2 par joueur, collisions/croisements interdits, règle anti-enfermement BFS, sauts droits et diagonaux officiels.
- **Caméra « Toujours en bas »** : que vous jouiez **Joueur 1 (1er)** ou **Joueur 2 (contre)**, votre pion démarre toujours en bas de l'écran (bijection de rotation 180° dans `src/engine/coords.ts`).
- **Ergonomie mobile fidèle** :
  - Palette charbon chaud mat, lignes d'arrivée olive/brique, murs 3D biseautés **verts (humain)** vs **rouges (IA)**, pions sphériques 3D avec couronne de victoire.
  - **Points verts épurés** pour les coups légaux (anneau pointillé discret pour les sauts).
  - **Glisser-déposer direct** depuis les tuiles `[ — ]` et `[ | ]` avec décalage tactile de 52 px au-dessus du pouce et mur fantôme sans badge `H`/`V` parasite (seul `✕` apparaît si illégal).
- **Aides d'entraînement limitées** : **Retour (3)** (annule votre dernier coup + la réponse de l'IA sans rembourser la banque de temps) et **Hint (3)** (indice doré calculé en Web Worker sans le jouer à votre place).
- **IA haute performance en Web Worker** : plateau compact `Uint8Array` / bitmasks d'arêtes, hash Zobrist 2×32 bits, table de transposition, Alpha-Beta Iterative Deepening. **3 profils** (*Rusher*, *Bloqueur*, *Stratège*) × **3 niveaux** (*Débutant 950*, *Intermédiaire 1320*, *Maître 1680*).
- **Game Review style Chess.com** : score de précision (0–100 %), classification (`best`, `good`, `inaccuracy`, `mistake`, `blunder`), courbe d'avantage SVG cliquable, overlay simultané coup joué vs meilleur coup, explications chiffrées en français et bouton **« Rejouer depuis cette erreur »**.
- **Puzzles & Carnet d'erreurs** : 5 puzzles tactiques vérifiés + sauvegarde automatique locale (`localStorage`, LRU 50 entrées) des erreurs et gaffes détectées en Game Review.
- **Chrono classé** : Illimité, Banque (`1m` / `2m` / `3m` / `5m`) ou par coup (`15s` / `30s`) via `performance.now()`.
- **Option Rayon X** : affiche les plus courts chemins BFS et distances restantes à l'entraînement.

## Stack technique

- **Web** : Vite 6, React 19, TypeScript strict (`strict: true`, `noUncheckedIndexedAccess: true`, zéro `any`), Tailwind CSS v4.
- **Tests** : Vitest (`npm test` — 29 tests couvrant coordonnées 180°, règles, IA, Game Review, puzzles et `localStorage`).
- **Mobile** : Capacitor 7 Android (`@capacitor/haptics`, Web Worker ES Module embarqué).

## Structure du projet

```text
blocade/
├── src/
│   ├── types/game.ts          # Contrats TypeScript stricts
│   ├── engine/                # Moteur pur TS (coords, board, pathfinding, rules, ai, review, puzzles, worker)
│   │   └── __tests__/         # Suite Vitest (29 tests)
│   ├── lib/                   # haptics, storage localStorage, workerClient RPC
│   ├── hooks/                 # useClock, useGameController
│   └── components/            # Board, WallActionBar, ClockBar, SetupPanel, ReviewPanel, PuzzlePanel
├── android/                   # Projet Android Capacitor (repli Java 17 si JDK < 21)
└── capacitor.config.ts
```

## Développement & Build

```bash
npm install
npm run dev          # Serveur local
npm test             # Tests Vitest (29/29)
npm run build        # Typecheck strict + build Vite dans dist/
```

### Générer l'APK Android debug

Prérequis : Node.js, JDK 17+, Android SDK (`platforms/android-35` et `build-tools/35.0.0`).

```powershell
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
npm run build
npx cap sync android
cd android
.\gradlew.bat assembleDebug --no-daemon
```

L'APK est générée dans `android/app/build/outputs/apk/debug/app-debug.apk` (copiée localement en `blocade-debug.apk`, ignoré par Git).

### Installer sur téléphone

- Transférer `blocade-debug.apk` sur Android et l'ouvrir (autoriser l'installation depuis des sources inconnues).
- Les mises à jour installent par-dessus l'ancienne version (`com.blocade.trainer`) sans créer de doublon et en conservant le carnet d'erreurs.
- Via câble USB (débogage USB activé) : `adb install -r blocade-debug.apk`.
