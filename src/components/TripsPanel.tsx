import { ArrowDownUp, ChevronDown, ChevronUp, Copy, Loader2, Plus, Route, Sparkles, Trash2, Undo2, Wand2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  LIMITS,
  MODE_LABELS,
  TRANSPORT_MODES,
  autoTitle,
  flightPattern,
  formatDistance,
  joinRoadRuns,
  legMode,
  paletteColor,
  parseItinerary,
  roadRuns,
  tripKm,
  tripsFromParsed,
  type LngLat,
  type Place,
  type TransportMode,
  type Trip,
} from '../engine';
import { LookupError, geocodeOne, snapToRoads } from '../lib/geocode';
import { countryName, resolvePlace } from '../lib/places';
import { player } from '../lib/player';
import { OTHER_MAP_NOW, onThisMap, useStore } from '../lib/store';
import { PRESETS } from '../presets';
import { CitySearch } from './CitySearch';
import { Flag, ModeIcon } from './icons';
import { Button, IconButton, Section, cx } from './ui';

const EXAMPLE = 'Delhi -> Varanasi (train), Delhi -> Mumbai (flight), Delhi -> Kasol (car)';

function QuickPaste() {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const addTrips = useStore((s) => s.addTrips);
  const showToast = useStore((s) => s.showToast);

  const build = async (replace: boolean) => {
    const parsed = parseItinerary(text, resolvePlace);
    if (parsed.trips.length === 0) {
      showToast(parsed.warnings[0] ?? 'Write trips as "Delhi -> Agra (train)", one per line or separated by commas.', 'error');
      return;
    }
    // Lookups take a second per place. If the trips change meanwhile (a preset, an import, an
    // edit), replacing them with this older request would throw that newer work away.
    const tripsAtStart = useStore.getState().project.trips;
    const here = onThisMap();
    const found: Record<string, Place | undefined> = {};
    try {
      for (const [i, query] of parsed.unresolved.entries()) {
        setBusy(`Looking up ${query} (${i + 1}/${parsed.unresolved.length})`);
        const hit = await geocodeOne(query);
        if (hit) found[query] = { ...hit, country: hit.country ?? countryName(hit.countryCode) };
      }
    } catch (error) {
      // A place that could not be looked up is not a place that does not exist. Building the
      // trips without it would quietly drop a stop.
      const why = error instanceof LookupError ? error.message : 'Place search could not be reached. Check your connection.';
      showToast(`${why} Nothing was built, and your text is still here.`, 'error');
      return;
    } finally {
      setBusy('');
    }
    if (!here()) {
      showToast(`${OTHER_MAP_NOW} Your text is still here.`, 'info');
      return;
    }
    const trips = tripsFromParsed(parsed, found);
    const missing = parsed.unresolved.filter((q) => !found[q]);
    if (trips.length === 0) {
      showToast(`Could not find ${missing.join(', ')}.`, 'error');
      return;
    }
    if (replace && useStore.getState().project.trips !== tripsAtStart) {
      showToast('Your trips changed while places were being looked up, so nothing was replaced. Press Build map again.', 'info');
      return;
    }
    // A refusal has already said why. The text stays so it can be shortened and tried again.
    if (!addTrips(trips, replace)) return;
    player.restart();
    showToast(
      `${replace ? 'Built' : 'Added'} ${trips.length} trip${trips.length === 1 ? '' : 's'}${missing.length ? `. Not found: ${missing.join(', ')}` : ''}`,
      missing.length ? 'info' : 'success',
    );
    if (!missing.length) setText('');
  };

  return (
    <div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        spellCheck={false}
        placeholder={`${EXAMPLE}\n\nor one trip per line, mixing transport:\nLadakh: Delhi -> Leh (flight) -> Nubra Valley (bike)`}
        aria-label="Paste an itinerary"
        className="w-full resize-y rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 text-sm leading-snug text-zinc-100 placeholder:text-zinc-500 focus:border-cyan-400/60 focus:outline-none"
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" disabled={!text.trim() || !!busy} onClick={() => void build(true)}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
          Build map
        </Button>
        <Button size="sm" disabled={!text.trim() || !!busy} onClick={() => void build(false)}>
          <Plus size={14} />
          Add to trips
        </Button>
        <button type="button" className="text-xs text-cyan-300 hover:underline" onClick={() => setText(EXAMPLE)}>
          Try an example
        </button>
      </div>
      {busy && <p className="mt-1.5 text-xs text-zinc-400">{busy}</p>}
    </div>
  );
}

function ModePicker({ value, onChange }: { value: TransportMode; onChange: (mode: TransportMode) => void }) {
  return (
    <div role="radiogroup" aria-label="Transport mode" className="grid grid-cols-8 gap-1">
      {TRANSPORT_MODES.map((mode) => (
        <button
          key={mode}
          type="button"
          role="radio"
          aria-checked={mode === value}
          aria-label={MODE_LABELS[mode]}
          title={MODE_LABELS[mode]}
          onClick={() => onChange(mode)}
          className={cx(
            'flex h-9 items-center justify-center rounded-lg border transition focus-visible:outline-2 focus-visible:outline-cyan-400',
            mode === value ? 'border-cyan-400/70 bg-cyan-400/15 text-cyan-200' : 'border-white/8 bg-white/4 text-zinc-400 hover:text-white',
          )}
        >
          <ModeIcon mode={mode} size={17} />
        </button>
      ))}
    </div>
  );
}

function TripCard({ trip, index, count, color }: { trip: Trip; index: number; count: number; color: string }) {
  const open = useStore((s) => s.expanded[trip.id] ?? false);
  const unit = useStore((s) => s.project.settings.unit);
  const { setExpanded, updateTrip, removeTrip, moveTrip, duplicateTrip, reverseTrip, setTrack, addStop, updateStop, removeStop, moveStop, showToast } =
    useStore.getState();
  const [snapping, setSnapping] = useState(false);
  const km = useMemo(() => tripKm(trip), [trip]);
  const needsStops = trip.stops.length < 2;

  const snap = async () => {
    const runs = roadRuns(trip);
    if (runs.length === 0) {
      showToast('Every leg of this trip is a flight, so there is no road to follow.', 'info');
      return;
    }
    // The route belongs to the stops and the flights it was requested for.
    const fingerprint = (t: Trip) => `${t.stops.map((s) => `${s.lat},${s.lng}`).join('|')}|${flightPattern(t)}`;
    const flies = flightPattern(trip).includes('f');
    const requested = fingerprint(trip);
    const here = onThisMap();
    // Another map can hold a trip with this id and these stops: a copy of the same file does.
    // If the stops moved, were reordered, a leg changed between flight and ground, or the trip
    // is gone, attaching the route now would draw the wrong road.
    const stale = (): string | null => {
      if (!here()) return OTHER_MAP_NOW;
      const current = useStore.getState().project.trips.find((t) => t.id === trip.id);
      return current && fingerprint(current) === requested ? null : 'The trip changed while the route was loading. Press Follow roads again.';
    };
    setSnapping(true);
    try {
      // A flight is never sent to the router: it has no road, and across a sea no route exists.
      const lines: LngLat[][] = [];
      for (const run of runs) {
        const gone = lines.length > 0 ? stale() : null;
        if (gone) {
          showToast(gone, 'info');
          return;
        }
        lines.push(await snapToRoads(trip.stops.slice(run.from, run.to + 1).map((s): LngLat => [s.lng, s.lat])));
      }
      const gone = stale();
      if (gone) {
        showToast(gone, 'info');
        return;
      }
      const { track, cuts } = joinRoadRuns(lines, LIMITS.maxTrackPoints);
      setTrack(trip.id, track, flies ? cuts : undefined);
      showToast(flies ? 'Ground legs now follow real roads. Flights stay as arcs.' : 'Route now follows real roads.', 'success');
    } catch (error) {
      showToast(error instanceof LookupError ? error.message : 'Road routing could not be reached. Check your connection.', 'error');
    } finally {
      setSnapping(false);
    }
  };

  return (
    <li className="rounded-xl border border-white/10 bg-white/[0.035]">
      <div className="flex items-center gap-1.5 p-2">
        <label className="relative h-6 w-6 shrink-0 cursor-pointer overflow-hidden rounded-full ring-2 ring-white/15" title="Route colour">
          <span className="absolute inset-0" style={{ background: color }} />
          <input
            type="color"
            aria-label={`Colour of trip ${index + 1}`}
            value={color}
            onChange={(e) => updateTrip(trip.id, { color: e.target.value }, `color-${trip.id}`)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </label>
        <button type="button" className="min-w-0 flex-1 text-left" aria-expanded={open} onClick={() => setExpanded(trip.id, !open)}>
          <span className="flex items-center gap-1.5 text-sm font-semibold text-zinc-100">
            <ModeIcon mode={trip.mode} size={14} className="shrink-0 text-zinc-400" />
            <span className="truncate">{trip.title || autoTitle(trip)}</span>
          </span>
          <span className="block truncate text-xs text-zinc-500">
            {needsStops ? 'Add at least two stops' : `${trip.stops.length} stops · ${formatDistance(km, unit)} ${unit}`}
            {trip.track && <span className="ml-1.5 text-emerald-400">{trip.trackSource === 'gpx' ? 'GPX track' : 'road route'}</span>}
          </span>
        </button>
        <IconButton label="Move trip up" disabled={index === 0} onClick={() => moveTrip(trip.id, -1)}>
          <ChevronUp size={16} />
        </IconButton>
        <IconButton label="Move trip down" disabled={index === count - 1} onClick={() => moveTrip(trip.id, 1)}>
          <ChevronDown size={16} />
        </IconButton>
        <IconButton label="Delete trip" onClick={() => removeTrip(trip.id)} className="hover:!text-rose-300">
          <Trash2 size={15} />
        </IconButton>
      </div>

      {open && (
        <div className="space-y-3 border-t border-white/8 p-2.5">
          <input
            type="text"
            value={trip.title ?? ''}
            placeholder={`Title (auto: ${autoTitle(trip)})`}
            aria-label="Trip title"
            maxLength={60}
            onChange={(e) => updateTrip(trip.id, { title: e.target.value || undefined }, `title-${trip.id}`)}
            className="h-9 w-full rounded-lg border border-white/10 bg-white/5 px-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-cyan-400/60 focus:outline-none"
          />
          <ModePicker value={trip.mode} onChange={(mode) => updateTrip(trip.id, { mode })} />
          {trip.stops.length > 2 && (
            <p className="text-[11px] leading-snug text-zinc-500">
              This sets every leg that has no transport of its own. To give one leg its own, such as a flight in, use the button beside that stop.
            </p>
          )}

          <ol className="space-y-1">
            {trip.stops.map((stop, i) => (
              <li key={stop.id} className="flex items-center gap-1">
                <span className="w-4 shrink-0 text-center text-[11px] tabular-nums text-zinc-500">{i + 1}</span>
                <Flag code={stop.countryCode} />
                <input
                  type="text"
                  value={stop.name}
                  aria-label={`Name of stop ${i + 1}`}
                  maxLength={60}
                  onChange={(e) => updateStop(trip.id, stop.id, { name: e.target.value }, `stop-${stop.id}`)}
                  className="h-8 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 text-sm text-zinc-100 hover:border-white/10 focus:border-cyan-400/60 focus:bg-white/5 focus:outline-none"
                />
                {i > 0 && (
                  <label className="relative flex h-8 w-9 shrink-0 items-center justify-center rounded-md border border-white/10 text-zinc-400 hover:bg-white/8" title="How you got here. Click to change this leg.">
                    <ModeIcon mode={legMode(trip, i - 1)} size={15} className={stop.mode ? 'text-cyan-300' : undefined} />
                    <select
                      aria-label={`Transport to stop ${i + 1}`}
                      value={stop.mode ?? ''}
                      onChange={(e) => updateStop(trip.id, stop.id, { mode: (e.target.value || undefined) as TransportMode | undefined })}
                      className="absolute inset-0 cursor-pointer opacity-0"
                    >
                      <option value="">Same as trip ({MODE_LABELS[trip.mode]})</option>
                      {TRANSPORT_MODES.map((m) => (
                        <option key={m} value={m}>
                          {MODE_LABELS[m]}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <IconButton label="Move stop up" disabled={i === 0} onClick={() => moveStop(trip.id, stop.id, -1)} className="ek-compact !h-7 !w-7">
                  <ChevronUp size={14} />
                </IconButton>
                <IconButton label="Move stop down" disabled={i === trip.stops.length - 1} onClick={() => moveStop(trip.id, stop.id, 1)} className="ek-compact !h-7 !w-7">
                  <ChevronDown size={14} />
                </IconButton>
                <IconButton label="Remove stop" onClick={() => removeStop(trip.id, stop.id)} className="ek-compact !h-7 !w-7 hover:!text-rose-300">
                  <X size={14} />
                </IconButton>
              </li>
            ))}
          </ol>
          <CitySearch placeholder={trip.stops.length ? 'Add next stop…' : 'Where does this trip start?'} onPick={(place) => addStop(trip.id, place)} />

          <div className="flex flex-wrap gap-1.5">
            {trip.track ? (
              <Button size="sm" onClick={() => setTrack(trip.id, null)}>
                <Undo2 size={13} />
                Back to arcs
              </Button>
            ) : (
              <Button size="sm" disabled={needsStops || snapping} onClick={() => void snap()} title="Uses the public OSRM demo server">
                {snapping ? <Loader2 size={13} className="animate-spin" /> : <Route size={13} />}
                Follow roads
              </Button>
            )}
            <Button size="sm" disabled={needsStops} onClick={() => reverseTrip(trip.id)}>
              <ArrowDownUp size={13} />
              Reverse
            </Button>
            <Button
              size="sm"
              disabled={needsStops}
              onClick={() => {
                const { id: _id, mode: _mode, ...home } = trip.stops[0];
                addStop(trip.id, home);
              }}
            >
              <Undo2 size={13} />
              Return to start
            </Button>
            <Button size="sm" onClick={() => duplicateTrip(trip.id)}>
              <Copy size={13} />
              Duplicate
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

export function TripsPanel() {
  const trips = useStore((s) => s.project.trips);
  const palette = useStore((s) => s.project.settings.palette);
  const unit = useStore((s) => s.project.settings.unit);
  const { addTrip, loadProject, commit, showToast } = useStore.getState();
  const total = useMemo(() => trips.reduce((sum, t) => sum + tripKm(t), 0), [trips]);
  let drawable = 0;

  return (
    <div>
      <Section title="One-click presets">
        <div className="grid grid-cols-2 gap-2">
          {PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              data-preset={preset.id}
              onClick={() => {
                loadProject(preset.build());
                player.restart();
              }}
              className="group rounded-xl border border-white/10 bg-white/[0.04] p-2.5 text-left transition hover:border-cyan-400/50 hover:bg-white/[0.07] focus-visible:outline-2 focus-visible:outline-cyan-400"
            >
              <span
                className="mb-2 block h-14 rounded-lg"
                style={{
                  background:
                    preset.id === 'globe'
                      ? 'radial-gradient(circle at 50% 120%, #3d6b46 0%, #1e4a5f 45%, #060b16 75%)'
                      : 'linear-gradient(135deg, #0b0d10 0%, #3a352c 45%, #8a8072 55%, #15171a 70%, #0a0c0f 100%)',
                }}
              />
              <span className="flex items-center gap-1 text-sm font-semibold text-zinc-100">
                <Sparkles size={13} className="text-fuchsia-300" />
                {preset.name}
              </span>
              <span className="mt-0.5 block text-xs leading-snug text-zinc-500">{preset.tagline}</span>
            </button>
          ))}
        </div>
      </Section>

      <Section title="Quick paste">
        <QuickPaste />
      </Section>

      <Section
        title={`Trips (${trips.length})`}
        aside={<span className="text-xs tabular-nums text-zinc-500">{formatDistance(total, unit)} {unit}</span>}
      >
        <ul className="space-y-2">
          {trips.map((trip, i) => {
            const color = trip.color ?? paletteColor(palette, trip.stops.length >= 2 ? drawable : i);
            if (trip.stops.length >= 2) drawable += 1;
            return <TripCard key={trip.id} trip={trip} index={i} count={trips.length} color={color} />;
          })}
        </ul>
        {trips.length === 0 && <p className="rounded-xl border border-dashed border-white/12 p-4 text-center text-sm text-zinc-500">No trips yet. Paste an itinerary above or add one below.</p>}
        <div className="mt-3 flex gap-2">
          <Button className="flex-1" onClick={() => addTrip()}>
            <Plus size={15} />
            Add trip
          </Button>
          {trips.length > 0 && (
            <Button
              variant="ghost"
              onClick={() => {
                const { project } = useStore.getState();
                commit({ ...project, trips: [] });
                showToast('All trips removed. Undo brings them back.');
              }}
            >
              Clear all
            </Button>
          )}
        </div>
      </Section>
    </div>
  );
}
