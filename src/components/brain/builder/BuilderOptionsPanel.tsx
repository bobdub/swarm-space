/**
 * BuilderOptionsPanel — every builder toggle in one place.
 *
 * Extracted from `BrainBuilderBar` so the same controls can live inside
 * the transparent Build inventory panel (Options tab) instead of a
 * bottom bar pinned over the world.
 *
 * Pure UI lens: toggles flip existing stores (`landOverlayStore`,
 * `builderCameraStore`, `spectatorCameraStore`) and the `useBrainBuilder`
 * seam. Nothing here writes to the lattice.
 *
 * Performance: Game, Base or Light (default), saved on this device
 * (`builderRenderModeStore`).
 */
import { useEffect, useState } from 'react';
import {
  Magnet,
  Move3D,
  LandPlot as LandPlotIcon,
  Eye,
  Route,
  ArrowDownFromLine,
  Camera,
  Bug,
  UserRound,
  Feather,
  Gamepad2,
  Gauge,
  House,
} from 'lucide-react';
import {
  setBuilderRenderMode,
  useBuilderRenderMode,
  type BuilderRenderMode,
} from '@/lib/brain/builderRenderModeStore';
import {
  isOverheadView,
  isSeatDebugOn,
  subscribeSpectator,
  toggleOverheadView,
  toggleSeatDebug,
} from '@/lib/pub/spectatorCameraStore';
import {
  subscribeShowLandMarkers,
  getShowLandMarkers,
  toggleShowLandMarkers,
} from '@/lib/world/landOverlayStore';
import { isDev, grantDev } from '@/lib/world/devRoles';
import {
  subscribeBuilderTopView,
  toggleBuilderTopView,
} from '@/lib/brain/builderCameraStore';
import type { UseBrainBuilder } from '@/lib/brain/useBrainBuilder';
import { BuilderDeviceOptions } from '@/components/brain/builder/BuilderDeviceOptions';
import { BuilderControlsGuide } from '@/components/brain/builder/BuilderControlsGuide';
import { DeletedBuildingsCard } from '@/components/brain/builder/DeletedBuildingsCard';
import { RemixBrainOption } from '@/components/brain/builder/RemixBrainOption';
import {
  AVATAR_REGISTRY,
  loadHubPrefs,
  setActiveAvatarId,
  subscribeAvatarChange,
  DEFAULT_AVATAR_ID,
} from '@/lib/virtualHub/avatars';

import { LifeBiologyCard } from '@/components/brain/life/LifeBiologyCard';

const PERFORMANCE_PICKS: { mode: BuilderRenderMode; label: string; Icon: typeof Feather; about: string }[] = [
  { mode: 'game', label: 'Game', Icon: Gamepad2, about: 'Everything on: full detail, shadows, posts on walls, lounge films, and villagers whose lives carry on from day to day.' },
  { mode: 'base', label: 'Base', Icon: House, about: 'Buildings stay. Posts on walls and lounge films are off, to save data.' },
  { mode: 'light', label: 'Light', Icon: Feather, about: 'Calls come first. Buildings (yours too) and shadows are off, and others may see you move with a slight lag.' },
];

interface BuilderOptionsPanelProps {
  builder: UseBrainBuilder;
  selfId?: string;
  /** Extra classes for the wrapper row. */
  className?: string;
  /** Project the Brain belongs to (absent in the Main Brain) — for Remix. */
  projectId?: string | null;
  projectName?: string;
}

export function BuilderOptionsPanel({
  builder,
  selfId,
  className = '',
  projectId = null,
  projectName,
}: BuilderOptionsPanelProps) {
  const {
    magnetic,
    setMagnetic,
    freeBuild,
    setFreeBuild,
    plotting,
    togglePlotting,
    plotMode,
    setPlotMode,
  } = builder;

  const [, forceSpec] = useState(0);
  useEffect(() => subscribeSpectator(() => forceSpec((n) => (n + 1) & 0xfff)), []);
  const overhead = isOverheadView();
  const seatDebug = isSeatDebugOn();

  const [topView, setTopView] = useState(false);
  useEffect(() => subscribeBuilderTopView(setTopView), []);
  const [showLand, setShowLand] = useState(() => getShowLandMarkers());
  useEffect(() => subscribeShowLandMarkers(setShowLand), []);
  const [canLayCommons, setCanLayCommons] = useState(() => isDev(selfId));
  useEffect(() => { setCanLayCommons(isDev(selfId)); }, [selfId]);

  const [avatarId, setAvatarId] = useState<string>(() => {
    try { return loadHubPrefs().avatarId || DEFAULT_AVATAR_ID; } catch { return DEFAULT_AVATAR_ID; }
  });
  useEffect(() => subscribeAvatarChange(setAvatarId), []);
  const renderMode = useBuilderRenderMode();

  return (
    <div className={`flex flex-col gap-2 ${className}`} data-testid="builder-options-panel">
      {/* Buildings deleted by mistake, for 30 days */}
      <DeletedBuildingsCard />

      {/* Controls — every key and touch; the world itself shows no help tips */}
      <BuilderControlsGuide />

      {/* Remix — start your own project from this Brain */}
      <RemixBrainOption projectId={projectId} projectName={projectName} />

      {/* Avatar — change your form without leaving the world */}
      <div className="rounded-lg border border-border/40 bg-muted/20 p-2">
        <div className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          <UserRound className="h-3 w-3" aria-hidden="true" /> Avatar
        </div>
        <div className="flex flex-wrap gap-1.5">
          {AVATAR_REGISTRY.map((a) => {
            const active = a.id === avatarId;
            return (
              <button
                key={a.id}
                type="button"
                data-testid={`builder-avatar-${a.id}`}
                aria-pressed={active}
                disabled={!a.unlocked}
                title={a.description}
                onClick={() => setActiveAvatarId(a.id)}
                className={[
                  'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] transition-colors disabled:opacity-50',
                  active
                    ? 'border-primary/60 bg-primary/15 text-primary'
                    : 'border-border/50 bg-muted/40 text-muted-foreground hover:bg-muted/70',
                ].join(' ')}
              >
                <span>{a.name}</span>
                <span className="opacity-60 tabular-nums">{(a.mass ?? 1.8).toFixed(1)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Performance — Game, Base or Light */}
      <div className="rounded-lg border border-border/40 bg-muted/20 p-2" data-testid="builder-render-mode">
        <div className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          <Gauge className="h-3 w-3" aria-hidden="true" /> Performance
        </div>
        <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Performance">
          {PERFORMANCE_PICKS.map(({ mode, label, Icon }) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={renderMode === mode}
              data-testid={`builder-mode-${mode}`}
              onClick={() => setBuilderRenderMode(mode)}
              className={[
                'inline-flex items-center justify-center gap-1 rounded-full border px-2 py-1.5 text-[11px] transition-colors',
                renderMode === mode
                  ? 'border-primary/60 bg-primary/15 text-primary'
                  : 'border-border/50 bg-muted/40 text-muted-foreground hover:bg-muted/70',
              ].join(' ')}
            >
              <Icon className="h-3 w-3" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground" aria-live="polite">
          {PERFORMANCE_PICKS.find((p) => p.mode === renderMode)?.about}
        </p>
      </div>

      {/* Camera + microphone — switch inputs mid-call */}
      <BuilderDeviceOptions />

      <div className="flex flex-wrap items-center gap-1.5">

      <Chip
        testId="builder-toggle-magnetic"
        icon={<Magnet className="h-3 w-3" aria-hidden="true" />}
        label="Magnets"
        title="Magnets — stronger snap between assets"
        active={magnetic && !freeBuild}
        disabled={freeBuild}
        onClick={() => setMagnetic(!magnetic)}
      />
      <Chip
        testId="builder-toggle-freebuild"
        icon={<Move3D className="h-3 w-3" aria-hidden="true" />}
        label="Free"
        title="Free Build — drag and drop assets without grid snap"
        active={freeBuild}
        tone="amber"
        onClick={() => setFreeBuild(!freeBuild)}
      />
      {/* Private land is claimed block by block with the Boundary Marker
          (Tools). Walking a loop is kept only for maintainers laying
          public land (roads, squares). */}
      {canLayCommons && (
        <Chip
          testId="builder-toggle-plot"
          icon={<LandPlotIcon className="h-3 w-3" aria-hidden="true" />}
          label="Road survey"
          title="Road survey — walk a loop to lay free public land (roads, squares)"
          active={plotting}
          tone="amber"
          onClick={() => {
            if (plotMode !== 'commons') setPlotMode('commons');
            togglePlotting();
          }}
        />
      )}
      <Chip
        testId="builder-toggle-showland"
        icon={<Eye className="h-3 w-3" aria-hidden="true" />}
        label="Land"
        title="Show land — surface markers for owned and communal plots"
        active={showLand}
        tone="emerald"
        onClick={toggleShowLandMarkers}
      />
      {canLayCommons ? (
        <Chip
          testId="builder-toggle-commons"
          icon={<Route className="h-3 w-3" aria-hidden="true" />}
          label="Roads"
          title="Roads — lay free public land (roads, squares). Nobody can build on it."
          active={plotMode === 'commons'}
          onClick={() => {
            if (plotMode === 'commons') {
              setPlotMode('private');
              if (plotting) togglePlotting();
            } else {
              setPlotMode('commons');
            }
          }}
        />
      ) : (
        <Chip
          testId="builder-enable-roads"
          icon={<Route className="h-3 w-3" aria-hidden="true" />}
          label="Enable roads"
          title="Enable road laying (maintainer tools) on this device"
          active={false}
          onClick={() => { if (!selfId) return; grantDev(selfId); setCanLayCommons(true); }}
        />
      )}
      <Chip
        testId="builder-toggle-topview"
        icon={<ArrowDownFromLine className="h-3 w-3" aria-hidden="true" />}
        label="Top"
        title="Top view — look down on your avatar and the build grid"
        active={topView}
        onClick={toggleBuilderTopView}
      />
      <Chip
        testId="builder-toggle-overhead"
        icon={<Camera className="h-3 w-3" aria-hidden="true" />}
        label="Overhead"
        title="Overhead view — spectator camera above the table"
        active={overhead}
        onClick={toggleOverheadView}
      />
      <Chip
        testId="builder-toggle-seatdebug"
        icon={<Bug className="h-3 w-3" aria-hidden="true" />}
        label="Seat debug"
        title="Seat debug — show seat anchors and occupancy read-out"
        active={seatDebug}
        onClick={toggleSeatDebug}
      />
      </div>
      <div className="rounded-lg border border-border/40 bg-muted/20 p-2">
        <LifeBiologyCard compact />
      </div>
    </div>

  );
}

function Chip({
  testId,
  icon,
  label,
  title,
  active,
  disabled = false,
  tone = 'primary',
  onClick,
}: {
  testId: string;
  icon: React.ReactNode;
  label: string;
  title: string;
  active: boolean;
  disabled?: boolean;
  tone?: 'primary' | 'amber' | 'emerald';
  onClick: () => void;
}) {
  const activeClass =
    tone === 'amber'
      ? 'border-amber-400/70 bg-amber-400/15 text-amber-300'
      : tone === 'emerald'
        ? 'border-emerald-400/60 bg-emerald-400/15 text-emerald-300'
        : 'border-primary/60 bg-primary/15 text-primary';
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      aria-pressed={active}
      disabled={disabled}
      title={title}
      className={[
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-[10px] transition-colors disabled:opacity-50',
        active ? activeClass : 'border-border/50 bg-muted/40 text-muted-foreground hover:bg-muted/70',
      ].join(' ')}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
