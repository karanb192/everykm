import { Globe, Loader2, Search } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Place } from '../engine';
import { LookupError, geocode } from '../lib/geocode';
import { searchLocal } from '../lib/places';
import { Flag } from './icons';
import { cx } from './ui';

interface Result extends Place {
  source: 'bundled' | 'osm';
}

type Remote =
  | { status: 'idle' }
  | { status: 'loading'; query: string }
  | { status: 'done'; query: string; places: Result[] }
  | { status: 'failed'; query: string; message: string };

const sameSpot = (a: Place, b: Place) => Math.abs(a.lat - b.lat) < 0.05 && Math.abs(a.lng - b.lng) < 0.05;
const MIN_ONLINE_QUERY = 3;

/**
 * Type-ahead place picker. Typing searches only the bundled dataset, which is instant and
 * stays on the device. OpenStreetMap is asked once, and only when the user chooses to: its
 * public search service does not allow per-keystroke autocomplete.
 */
export function CitySearch({ placeholder, onPick, autoFocus }: { placeholder: string; onPick: (place: Place) => void; autoFocus?: boolean }) {
  const [query, setQuery] = useState('');
  const [remote, setRemote] = useState<Remote>({ status: 'idle' });
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  const baseId = useId();
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const request = useRef<AbortController | null>(null);

  const q = query.trim();
  const local: Result[] = q ? searchLocal(q, 7).map((p) => ({ ...p, source: 'bundled' })) : [];
  const online = remote.status === 'done' && remote.query === q ? remote.places.filter((r) => !local.some((l) => sameSpot(l, r))) : [];
  const results = [...local, ...online];
  // A search that failed can be tried again; one that is running or answered cannot.
  const asked = (remote.status === 'loading' || remote.status === 'done') && remote.query === q;
  const canSearchOnline = q.length >= MIN_ONLINE_QUERY && !asked;
  const rows = results.length + (canSearchOnline ? 1 : 0);
  const loading = remote.status === 'loading' && remote.query === q;
  const showList = open && q.length > 0;

  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, []);

  // On a phone the keyboard can leave almost no room under the field, so open upward when
  // there is more space above it.
  useLayoutEffect(() => {
    if (!showList || !box.current) return;
    const rect = box.current.getBoundingClientRect();
    const viewport = window.visualViewport?.height ?? window.innerHeight;
    const below = viewport - rect.bottom;
    setAbove(below < 230 && rect.top > below);
  }, [showList, rows]);

  useEffect(() => {
    if (!showList) return;
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active, showList]);

  const searchOnline = () => {
    if (!canSearchOnline) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setRemote({ status: 'loading', query: q });
    geocode(q, 5, controller.signal)
      .then((places) => {
        if (controller.signal.aborted) return;
        setRemote({ status: 'done', query: q, places: places.map((p): Result => ({ ...p, source: 'osm' })) });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message = error instanceof LookupError ? error.message : 'OpenStreetMap could not be reached. Check your connection and try again.';
        setRemote({ status: 'failed', query: q, message });
      });
  };

  const pick = (place: Result) => {
    const { source: _source, ...rest } = place;
    onPick(rest);
    request.current?.abort();
    setQuery('');
    setRemote({ status: 'idle' });
    setOpen(false);
  };

  const choose = (index: number) => {
    if (index < results.length) pick(results[index]);
    else if (canSearchOnline) searchOnline();
  };

  const optionId = (index: number) => `${baseId}-option-${index}`;
  let status = '';
  if (loading) status = 'Searching OpenStreetMap…';
  else if (remote.status === 'failed' && remote.query === q) status = remote.message;
  else if (remote.status === 'done' && remote.query === q && online.length === 0) status = results.length ? 'OpenStreetMap found nothing more.' : 'No place found by that name.';
  else if (results.length === 0 && q.length < MIN_ONLINE_QUERY) status = 'Keep typing to search';

  return (
    <div ref={box} className="relative">
      <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
      <input
        type="text"
        role="combobox"
        aria-expanded={showList}
        aria-controls={`${baseId}-list`}
        aria-autocomplete="list"
        aria-activedescendant={showList && rows > 0 ? optionId(Math.min(active, rows - 1)) : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        placeholder={placeholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(rows - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter' && rows > 0) {
            e.preventDefault();
            choose(Math.min(active, rows - 1));
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        className="h-9 w-full rounded-lg border border-dashed border-white/15 bg-white/4 pl-8 pr-8 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-solid focus:border-cyan-400/60 focus:bg-white/8 focus:outline-none"
      />
      {loading && <Loader2 size={15} className="absolute right-2.5 top-1/2 -translate-y-1/2 animate-spin text-zinc-400" />}
      {showList && (
        <ul
          ref={list}
          id={`${baseId}-list`}
          role="listbox"
          className={cx(
            'absolute left-0 right-0 z-30 max-h-56 overflow-auto rounded-xl border border-white/12 bg-zinc-900 p-1 shadow-2xl shadow-black/60',
            above ? 'bottom-full mb-1' : 'top-full mt-1',
          )}
        >
          {results.map((r, i) => (
            <li
              key={`${r.source}-${r.name}-${r.lat}-${r.lng}`}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(r)}
              className={cx('flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm', i === active ? 'bg-white/10 text-white' : 'text-zinc-200')}
            >
              <Flag code={r.countryCode} />
              <span className="min-w-0 flex-1 truncate">
                {r.name}
                <span className="ml-1.5 text-xs text-zinc-500">{[r.region, r.country].filter(Boolean).join(', ')}</span>
              </span>
              {r.source === 'osm' && <span className="shrink-0 rounded bg-white/8 px-1 text-[10px] uppercase tracking-wide text-zinc-400">OSM</span>}
            </li>
          ))}
          {canSearchOnline && (
            <li
              id={optionId(results.length)}
              role="option"
              aria-selected={active === results.length}
              data-action="search-online"
              onPointerEnter={() => setActive(results.length)}
              onClick={searchOnline}
              className={cx(
                'flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm',
                active === results.length ? 'bg-cyan-400/15 text-cyan-100' : 'text-cyan-300',
              )}
            >
              <Globe size={15} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">Search OpenStreetMap for “{q}”</span>
            </li>
          )}
          {status && (
            <li role="presentation" className="px-2 py-2 text-xs text-zinc-500" aria-live="polite">
              {status}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
