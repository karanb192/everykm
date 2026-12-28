import { ImagePlus, Trash2 } from 'lucide-react';
import { useRef } from 'react';
import {
  ASPECT_RATIOS,
  EXPORT_SIZES,
  LIMITS,
  MAP_STYLES,
  PALETTES,
  PALETTE_IDS,
  STAT_KEYS,
  type Settings,
  type StatKey,
} from '../engine';
import { avatarFromFile } from '../lib/files';
import { OTHER_MAP_NOW, onThisMap, useStore } from '../lib/store';
import { MAP_STYLE_INFO } from '../render/mapStyles';
import { Button, Field, Section, Segmented, Slider, Switch, TextInput, cx } from './ui';

const STAT_NAMES: Record<StatKey, string> = { trips: 'Trips', places: 'Places', countries: 'Countries', regions: 'States / regions' };
const ASPECT_NAMES = { '9:16': 'Reels', '16:9': 'YouTube', '1:1': 'Square' } as const;

export function StylePanel() {
  const settings = useStore((s) => s.project.settings);
  const { updateSettings, showToast } = useStore.getState();
  const fileInput = useRef<HTMLInputElement>(null);
  const uploads = useRef(0);
  const set = <K extends keyof Settings>(key: K, value: Settings[K], coalesce = true) => updateSettings({ [key]: value }, coalesce ? `setting-${key}` : undefined);

  const toggleStat = (key: StatKey) => {
    const has = settings.endStats.includes(key);
    if (!has && settings.endStats.length >= 3) {
      showToast('The end card fits three stats. Remove one first.');
      return;
    }
    const next = has ? settings.endStats.filter((k) => k !== key) : STAT_KEYS.filter((k) => k === key || settings.endStats.includes(k));
    set('endStats', next, false);
  };

  return (
    <div>
      <Section title="Map style">
        <div className="grid grid-cols-3 gap-2">
          {MAP_STYLES.map((id) => {
            const info = MAP_STYLE_INFO[id];
            const active = settings.mapStyle === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                title={info.blurb}
                onClick={() => updateSettings({ mapStyle: id, globe: info.globeByDefault })}
                className={cx(
                  'rounded-xl border p-1.5 text-left transition focus-visible:outline-2 focus-visible:outline-cyan-400',
                  active ? 'border-cyan-400/70 bg-cyan-400/10' : 'border-white/10 bg-white/[0.04] hover:border-white/25',
                )}
              >
                <span className="block h-12 rounded-lg" style={{ background: info.swatch }} />
                <span className="mt-1.5 block text-xs font-medium leading-tight text-zinc-200">{info.name}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-2">
          <Switch label="Globe projection" hint="Off for a flat map" checked={settings.globe} onChange={(v) => set('globe', v, false)} />
          <Switch label="3D terrain" hint="Raises mountains from free elevation tiles" checked={settings.terrain3d} onChange={(v) => set('terrain3d', v, false)} />
          {settings.terrain3d && (
            <Slider
              label="Terrain height"
              value={settings.terrainExaggeration}
              min={LIMITS.terrainExaggeration[0]}
              max={LIMITS.terrainExaggeration[1]}
              step={0.1}
              format={(v) => `${v.toFixed(1)}×`}
              onChange={(v) => set('terrainExaggeration', v)}
            />
          )}
          <Switch label="Map place names" hint="Country and city names from the basemap" checked={settings.showMapLabels} onChange={(v) => set('showMapLabels', v, false)} />
        </div>
      </Section>

      <Section title="Format">
        <Segmented
          label="Aspect ratio"
          value={settings.aspect}
          options={ASPECT_RATIOS.map((a) => ({
            value: a,
            label: (
              <span>
                {a} <span className="opacity-60">{ASPECT_NAMES[a]}</span>
              </span>
            ),
            title: `${EXPORT_SIZES[a].width}×${EXPORT_SIZES[a].height}`,
          }))}
          onChange={(v) => set('aspect', v, false)}
        />
        <Slider
          label="Video length"
          value={settings.duration}
          min={6}
          max={90}
          step={1}
          format={(v) => `${v}s`}
          onChange={(v) => set('duration', v)}
        />
      </Section>

      <Section title="Route look">
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Colour palette">
          {PALETTE_IDS.map((id) => {
            const palette = PALETTES[id];
            const active = settings.palette === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => set('palette', id, false)}
                className={cx(
                  'rounded-xl border p-2 text-left transition focus-visible:outline-2 focus-visible:outline-cyan-400',
                  active ? 'border-cyan-400/70 bg-cyan-400/10' : 'border-white/10 bg-white/[0.04] hover:border-white/25',
                )}
              >
                <span className="flex h-3 overflow-hidden rounded-full bg-zinc-800">
                  {palette.colors.slice(0, 6).map((c) => (
                    <span key={c} className="flex-1" style={{ background: c }} />
                  ))}
                </span>
                <span className="mt-1.5 block text-xs font-medium text-zinc-200">{palette.name}</span>
              </button>
            );
          })}
        </div>
        <Slider label="Line width" value={settings.lineWidth} min={LIMITS.lineWidth[0]} max={LIMITS.lineWidth[1]} step={0.5} format={(v) => v.toFixed(1)} onChange={(v) => set('lineWidth', v)} />
        <Slider label="Glow" value={settings.glow} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set('glow', v)} />
        <Slider label="Arc curve" value={settings.arc} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set('arc', v)} />
      </Section>

      <Section title="Camera">
        <Segmented
          label="Camera mode"
          value={settings.cameraMode}
          options={[
            { value: 'follow', label: 'Follow active route' },
            { value: 'overview', label: 'Full-map overview' },
          ]}
          onChange={(v) => set('cameraMode', v, false)}
        />
        <Slider label="Tilt" value={settings.pitch} min={LIMITS.pitch[0]} max={LIMITS.pitch[1]} step={1} format={(v) => `${v}°`} onChange={(v) => set('pitch', v)} />
        <Slider label="Orbit" value={settings.orbit} min={-90} max={90} step={1} format={(v) => `${v}°`} onChange={(v) => set('orbit', v)} />
        <Slider
          label="Zoom"
          value={settings.zoomOffset}
          min={LIMITS.zoomOffset[0]}
          max={LIMITS.zoomOffset[1]}
          step={0.1}
          format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`}
          onChange={(v) => set('zoomOffset', v)}
        />
      </Section>

      <Section title="Traveller">
        <Segmented
          label="Marker"
          value={settings.marker}
          options={[
            { value: 'vehicle', label: 'Vehicle icons' },
            { value: 'avatar', label: 'Round avatar' },
          ]}
          onChange={(v) => set('marker', v, false)}
        />
        <div className="mt-2 flex items-center gap-2">
          <span className="h-11 w-11 shrink-0 overflow-hidden rounded-full bg-gradient-to-br from-cyan-400 to-violet-600 ring-2 ring-white/70">
            {settings.avatar && <img src={settings.avatar} alt="Your avatar" className="h-full w-full object-cover" />}
          </span>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              const here = onThisMap();
              const upload = ++uploads.current;
              try {
                const avatar = await avatarFromFile(file);
                if (!here()) showToast(OTHER_MAP_NOW, 'info');
                // A photo chosen after this one wins, whichever finishes reading first.
                else if (upload === uploads.current) updateSettings({ avatar, marker: 'avatar' });
              } catch (error) {
                showToast(error instanceof Error ? error.message : 'Could not read that image.', 'error');
              }
            }}
          />
          <Button size="sm" onClick={() => fileInput.current?.click()}>
            <ImagePlus size={14} />
            {settings.avatar ? 'Change photo' : 'Upload photo'}
          </Button>
          {settings.avatar && (
            <Button size="sm" variant="ghost" onClick={() => updateSettings({ avatar: undefined })}>
              <Trash2 size={14} />
              Remove
            </Button>
          )}
        </div>
        <p className="mt-1.5 text-xs text-zinc-500">The photo stays in your browser. Share links do not include it.</p>
      </Section>

      <Section title="On-screen elements">
        <Switch label="City labels" checked={settings.showLabels} onChange={(v) => set('showLabels', v, false)} />
        <Switch label="Country flags" checked={settings.showFlags} onChange={(v) => set('showFlags', v, false)} />
        <Switch label="Live distance counter" checked={settings.showCounter} onChange={(v) => set('showCounter', v, false)} />
        <Switch label="Trip card" hint="Trip n of N, title and distance" checked={settings.showTripCard} onChange={(v) => set('showTripCard', v, false)} />
        <Switch label="Country reveal" hint="Names each new country as you reach it" checked={settings.showCountryReveal} onChange={(v) => set('showCountryReveal', v, false)} />
        <Switch label="End card" checked={settings.showEndCard} onChange={(v) => set('showEndCard', v, false)} />
        <Switch label="Map credit line" hint="Small data attribution at the bottom" checked={settings.showCredit} onChange={(v) => set('showCredit', v, false)} />
        <div className="pt-1.5">
          <Segmented
            label="Distance unit"
            value={settings.unit}
            options={[
              { value: 'km', label: 'Kilometres' },
              { value: 'mi', label: 'Miles' },
            ]}
            onChange={(v) => set('unit', v, false)}
          />
        </div>
      </Section>

      <Section title="End card">
        <Field label="Title">
          <TextInput value={settings.title} maxLength={60} placeholder="MY 2026, MAPPED" onChange={(e) => set('title', e.target.value)} />
        </Field>
        <div className="grid grid-cols-[1fr_2fr] gap-2">
          <Field label="Year">
            <TextInput value={settings.year} maxLength={12} placeholder="2026" onChange={(e) => set('year', e.target.value)} />
          </Field>
          <Field label="Subtitle or handle">
            <TextInput value={settings.subtitle} maxLength={60} placeholder="@yourhandle" onChange={(e) => set('subtitle', e.target.value)} />
          </Field>
        </div>
        <div className="py-1.5">
          <Segmented
            label="End card style"
            value={settings.endCardStyle}
            options={[
              { value: 'dark', label: 'Solid dark' },
              { value: 'glass', label: 'Frosted glass' },
            ]}
            onChange={(v) => set('endCardStyle', v, false)}
          />
        </div>
        <div className="flex flex-wrap gap-1.5 pt-1">
          {STAT_KEYS.map((key) => {
            const on = settings.endStats.includes(key);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={() => toggleStat(key)}
                className={cx(
                  'rounded-full border px-2.5 py-1 text-xs transition focus-visible:outline-2 focus-visible:outline-cyan-400',
                  on ? 'border-cyan-400/60 bg-cyan-400/15 text-cyan-100' : 'border-white/12 text-zinc-400 hover:text-white',
                )}
              >
                {STAT_NAMES[key]}
              </button>
            );
          })}
        </div>
      </Section>
    </div>
  );
}
