import { Loader2, Search } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { Place } from '../engine';
import { geocode } from '../lib/geocode';
import { searchLocal } from '../lib/places';
import { Flag } from './icons';
import { cx } from './ui';

interface Result extends Place {
  source: 'bundled' | 'osm';
}

const sameSpot = (a: Place, b: Place) => Math.abs(a.lat - b.lat) < 0.05 && Math.abs(a.lng - b.lng) < 0.05;

/**
 * Type-ahead place picker. The bundled dataset answers instantly; when it has few matches,
 * OpenStreetMap's Nominatim fills in after a short pause.
 */
export function CitySearch({ placeholder, onPick, autoFocus }: { placeholder: string; onPick: (place: Place) => void; autoFocus?: boolean }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Result[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const listId = useId();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const q = query.trim();
    const local: Result[] = searchLocal(q, 7).map((p) => ({ ...p, source: 'bundled' }));
    setResults(local);
    setActive(0);
    setSearching(false);
    if (q.length < 3 || local.length >= 5) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      geocode(q, 5, controller.signal)
        .then((remote) => {
          if (controller.signal.aborted) return;
          const extra = remote.filter((r) => !local.some((l) => sameSpot(l, r))).map((p): Result => ({ ...p, source: 'osm' }));
          setResults([...local, ...extra].slice(0, 9));
        })
        .catch(() => undefined)
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 650);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, []);

  const pick = (place: Result) => {
    const { source: _source, ...rest } = place;
    onPick(rest);
    setQuery('');
    setOpen(false);
  };

  const showList = open && query.trim().length > 0;
  return (
    <div ref={box} className="relative">
      <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
      <input
        type="text"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        autoFocus={autoFocus}
        placeholder={placeholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((i) => Math.min(results.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter' && results[active]) {
            e.preventDefault();
            pick(results[active]);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        className="h-9 w-full rounded-lg border border-dashed border-white/15 bg-white/4 pl-8 pr-8 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-solid focus:border-cyan-400/60 focus:bg-white/8 focus:outline-none"
      />
      {searching && <Loader2 size={15} className="absolute right-2.5 top-1/2 -translate-y-1/2 animate-spin text-zinc-400" />}
      {showList && (
        <ul id={listId} role="listbox" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-auto rounded-xl border border-white/12 bg-zinc-900 p-1 shadow-2xl shadow-black/60">
          {results.map((r, i) => (
            <li key={`${r.name}-${r.lat}-${r.lng}`} role="option" aria-selected={i === active}>
              <button
                type="button"
                onPointerEnter={() => setActive(i)}
                onClick={() => pick(r)}
                className={cx('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm', i === active ? 'bg-white/10 text-white' : 'text-zinc-200')}
              >
                <Flag code={r.countryCode} />
                <span className="min-w-0 flex-1 truncate">
                  {r.name}
                  <span className="ml-1.5 text-xs text-zinc-500">{[r.region, r.country].filter(Boolean).join(', ')}</span>
                </span>
                {r.source === 'osm' && <span className="shrink-0 rounded bg-white/8 px-1 text-[10px] uppercase tracking-wide text-zinc-400">OSM</span>}
              </button>
            </li>
          ))}
          {results.length === 0 && (
            <li className="px-2 py-2 text-xs text-zinc-500">{searching || query.trim().length >= 3 ? 'Searching OpenStreetMap…' : 'Keep typing to search'}</li>
          )}
        </ul>
      )}
    </div>
  );
}
