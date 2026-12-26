import React, { useState } from 'react';
import { Play, Shield, Sparkles, Timer, Zap } from 'lucide-react';
import type {
  BankPresetMs,
  BotLevel,
  BotProfile,
  ClockConfig,
  GameConfig,
  PerMovePresetMs,
  PlayerId,
} from '../types/game';
import { BOT_ELO_BY_LEVEL } from './ClockBar';

export interface SetupPanelProps {
  readonly initialConfig: GameConfig;
  readonly onStartGame: (config: GameConfig) => void;
}

const BOT_PROFILES: readonly {
  readonly id: BotProfile;
  readonly label: string;
  readonly desc: string;
  readonly icon: React.ReactNode;
}[] = [
  {
    id: 'rusher',
    label: 'Rusher Économe',
    desc: 'Fonce droit au but et économise ses murs',
    icon: <Zap className="h-4 w-4 text-[#e8e2d5]" />,
  },
  {
    id: 'blocker',
    label: 'Bloqueur Agressif',
    desc: 'Multiplie les détours pour freiner votre avancée',
    icon: <Shield className="h-4 w-4 text-[#e84a3f]" />,
  },
  {
    id: 'strategist',
    label: 'Stratège Classé',
    desc: 'Équilibre attaque, contre-murs et fin de partie',
    icon: <Sparkles className="h-4 w-4 text-[#5fd43f]" />,
  },
];

const BOT_LEVELS: readonly {
  readonly id: BotLevel;
  readonly label: string;
}[] = [
  { id: 'beginner', label: 'Débutant' },
  { id: 'intermediate', label: 'Intermédiaire' },
  { id: 'master', label: 'Maître' },
];

const BANK_PRESETS: readonly { readonly ms: BankPresetMs; readonly label: string }[] = [
  { ms: 60_000, label: '1m' },
  { ms: 120_000, label: '2m' },
  { ms: 180_000, label: '3m' },
  { ms: 300_000, label: '5m' },
];

const PER_MOVE_PRESETS: readonly { readonly ms: PerMovePresetMs; readonly label: string }[] = [
  { ms: 15_000, label: '15s' },
  { ms: 30_000, label: '30s' },
];

export const SetupPanel: React.FC<SetupPanelProps> = ({
  initialConfig,
  onStartGame,
}) => {
  const [humanPlayer, setHumanPlayer] = useState<PlayerId>(initialConfig.humanPlayer);
  const [botProfile, setBotProfile] = useState<BotProfile>(initialConfig.botProfile);
  const [botLevel, setBotLevel] = useState<BotLevel>(initialConfig.botLevel);
  const [clock, setClock] = useState<ClockConfig>(initialConfig.clock);

  const handleLaunch = () => {
    onStartGame({
      humanPlayer,
      botProfile,
      botLevel,
      clock,
    });
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-3 py-3 space-y-3">
      {/* Camp */}
      <section className="rounded-2xl bg-[#1e1c18] border border-[#3a362f] p-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#a8a092] mb-2">
          Votre camp
        </h2>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            aria-pressed={humanPlayer === 0}
            onClick={() => setHumanPlayer(0)}
            className={`min-h-[48px] flex flex-col items-start justify-center rounded-xl px-3 py-2 border text-left transition ${
              humanPlayer === 0
                ? 'bg-[#202d1c] border-[#5fd43f] text-[#f3efe6]'
                : 'bg-[#14130f]/70 border-[#3a362f] text-[#cfc7b8] hover:border-[#524c42]'
            }`}
          >
            <span className="text-xs font-bold">Joueur 1 (1er)</span>
            <span className="text-[11px] text-[#9c9588]">Vous ouvrez la partie</span>
          </button>

          <button
            type="button"
            aria-pressed={humanPlayer === 1}
            onClick={() => setHumanPlayer(1)}
            className={`min-h-[48px] flex flex-col items-start justify-center rounded-xl px-3 py-2 border text-left transition ${
              humanPlayer === 1
                ? 'bg-[#202d1c] border-[#5fd43f] text-[#f3efe6]'
                : 'bg-[#14130f]/70 border-[#3a362f] text-[#cfc7b8] hover:border-[#524c42]'
            }`}
          >
            <span className="text-xs font-bold">Joueur 2 (contre)</span>
            <span className="text-[11px] text-[#9c9588]">L’IA joue en premier</span>
          </button>
        </div>
      </section>

      {/* Profil Bot */}
      <section className="rounded-2xl bg-[#1e1c18] border border-[#3a362f] p-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#a8a092] mb-2">
          Style de l’IA
        </h2>
        <div className="space-y-1.5">
          {BOT_PROFILES.map((profile) => {
            const active = botProfile === profile.id;
            return (
              <button
                key={profile.id}
                type="button"
                aria-pressed={active}
                onClick={() => setBotProfile(profile.id)}
                className={`w-full min-h-[46px] flex items-center gap-2.5 rounded-xl px-3 py-2 border text-left transition ${
                  active
                    ? 'bg-[#202d1c] border-[#5fd43f] text-[#f3efe6]'
                    : 'bg-[#14130f]/70 border-[#3a362f] text-[#cfc7b8] hover:border-[#524c42]'
                }`}
              >
                <span className="shrink-0">{profile.icon}</span>
                <div className="min-w-0">
                  <div className="text-xs font-bold">{profile.label}</div>
                  <div className="text-[11px] text-[#9c9588] truncate">
                    {profile.desc}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Niveau */}
      <section className="rounded-2xl bg-[#1e1c18] border border-[#3a362f] p-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#a8a092] mb-2">
          Niveau
        </h2>
        <div className="grid grid-cols-3 gap-2">
          {BOT_LEVELS.map((lvl) => {
            const active = botLevel === lvl.id;
            return (
              <button
                key={lvl.id}
                type="button"
                aria-pressed={active}
                onClick={() => setBotLevel(lvl.id)}
                className={`min-h-[48px] flex flex-col items-center justify-center rounded-xl px-2 py-1 text-xs font-bold border transition ${
                  active
                    ? 'bg-[#52b74a] border-[#96f576] text-[#0c1a0a]'
                    : 'bg-[#14130f]/70 border-[#3a362f] text-[#cfc7b8] hover:border-[#524c42]'
                }`}
              >
                <span>{lvl.label}</span>
                <span
                  className={`text-[10px] font-semibold tabular-nums ${
                    active ? 'text-[#132910]' : 'text-[#8e877b]'
                  }`}
                >
                  Elo {BOT_ELO_BY_LEVEL[lvl.id]}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Chrono */}
      <section className="rounded-2xl bg-[#1e1c18] border border-[#3a362f] p-3">
        <div className="flex items-center gap-1.5 mb-2">
          <Timer className="h-3.5 w-3.5 text-[#a8a092]" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#a8a092]">
            Cadence chrono
          </h2>
        </div>

        <div className="grid grid-cols-3 gap-2 mb-2">
          <button
            type="button"
            aria-pressed={clock.type === 'unlimited'}
            onClick={() => setClock({ type: 'unlimited' })}
            className={`min-h-[44px] rounded-xl px-2 text-xs font-bold border transition ${
              clock.type === 'unlimited'
                ? 'bg-[#52b74a] border-[#96f576] text-[#0c1a0a]'
                : 'bg-[#14130f]/70 border-[#3a362f] text-[#cfc7b8] hover:border-[#524c42]'
            }`}
          >
            Illimité
          </button>
          <button
            type="button"
            aria-pressed={clock.type === 'bank'}
            onClick={() =>
              setClock({
                type: 'bank',
                initialMs: clock.type === 'bank' ? clock.initialMs : 180_000,
              })
            }
            className={`min-h-[44px] rounded-xl px-2 text-xs font-bold border transition ${
              clock.type === 'bank'
                ? 'bg-[#52b74a] border-[#96f576] text-[#0c1a0a]'
                : 'bg-[#14130f]/70 border-[#3a362f] text-[#cfc7b8] hover:border-[#524c42]'
            }`}
          >
            Banque
          </button>
          <button
            type="button"
            aria-pressed={clock.type === 'per_move'}
            onClick={() =>
              setClock({
                type: 'per_move',
                moveMs: clock.type === 'per_move' ? clock.moveMs : 30_000,
              })
            }
            className={`min-h-[44px] rounded-xl px-2 text-xs font-bold border transition ${
              clock.type === 'per_move'
                ? 'bg-[#52b74a] border-[#96f576] text-[#0c1a0a]'
                : 'bg-[#14130f]/70 border-[#3a362f] text-[#cfc7b8] hover:border-[#524c42]'
            }`}
          >
            Par coup
          </button>
        </div>

        {clock.type === 'bank' && (
          <div className="grid grid-cols-4 gap-2">
            {BANK_PRESETS.map((preset) => {
              const active = clock.initialMs === preset.ms;
              return (
                <button
                  key={preset.ms}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setClock({ type: 'bank', initialMs: preset.ms })}
                  className={`min-h-[44px] rounded-xl text-xs font-bold border transition ${
                    active
                      ? 'bg-[#202d1c] border-[#5fd43f] text-[#96f576]'
                      : 'bg-[#14130f]/70 border-[#3a362f] text-[#9c9588]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        )}

        {clock.type === 'per_move' && (
          <div className="grid grid-cols-2 gap-2">
            {PER_MOVE_PRESETS.map((preset) => {
              const active = clock.moveMs === preset.ms;
              return (
                <button
                  key={preset.ms}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setClock({ type: 'per_move', moveMs: preset.ms })}
                  className={`min-h-[44px] rounded-xl text-xs font-bold border transition ${
                    active
                      ? 'bg-[#202d1c] border-[#5fd43f] text-[#96f576]'
                      : 'bg-[#14130f]/70 border-[#3a362f] text-[#9c9588]'
                  }`}
                >
                  {preset.label} / coup
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* CTA principal */}
      <button
        type="button"
        onClick={handleLaunch}
        className="w-full min-h-[52px] flex items-center justify-center gap-2 rounded-full bg-[#52b74a] hover:bg-[#5fd43f] active:scale-[0.99] text-sm font-extrabold text-[#0c1a0a] shadow-lg transition"
      >
        <Play className="h-5 w-5 fill-current" />
        <span>Lancer l’entraînement</span>
      </button>
    </div>
  );
};
