import { beforeEach, describe, expect, it } from 'vitest';
import { LIMITS, createProject, createTrip, type Project } from '../src/engine';
import { lastOpenId, listMaps, newMapId, readMap, rememberOpen, removeMap, writeMap } from '../src/lib/maps';

/** Local storage with a size limit, counted in characters over all keys and values. */
class FakeStorage {
  private data = new Map<string, string>();
  quota = Infinity;
  /** Keys the browser refuses to read, as some do for a damaged entry. */
  unreadable = new Set<string>();
  get length(): number {
    return this.data.size;
  }
  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    if (this.unreadable.has(key)) throw new Error('The operation is insecure.');
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    let size = key.length + value.length;
    for (const [k, v] of this.data) if (k !== key) size += k.length + v.length;
    if (size > this.quota) throw new Error('QuotaExceededError');
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
  used(): number {
    let size = 0;
    for (const [k, v] of this.data) size += k.length + v.length;
    return size;
  }
  dump(): Record<string, string> {
    return Object.fromEntries(this.data);
  }
}

let storage: FakeStorage;
beforeEach(() => {
  storage = new FakeStorage();
  (globalThis as { window?: unknown }).window = { localStorage: storage };
});

const map = (name: string, trips = 1): Project =>
  createProject(
    Array.from({ length: trips }, (_, i) => createTrip([{ name: 'Delhi', lat: 28.61, lng: 77.21 }, { name: `${name} ${i}`, lat: 15.3, lng: 74.12 }], 'train')),
    {},
    name,
  );
const names = () => listMaps().map((m) => m.name);

describe('saved maps', () => {
  it('saves each map under its own id and lists them newest first', () => {
    expect(writeMap('a', map('A'), 1000)).toBe(true);
    expect(writeMap('b', map('B', 3), 3000)).toBe(true);
    expect(writeMap('c', map('C'), 2000)).toBe(true);
    expect(listMaps()).toEqual([
      { id: 'b', name: 'B', trips: 3, savedAt: 3000 },
      { id: 'c', name: 'C', trips: 1, savedAt: 2000 },
      { id: 'a', name: 'A', trips: 1, savedAt: 1000 },
    ]);
  });

  it('reads a map back exactly as it was saved', () => {
    const original = map('Ladakh', 4);
    writeMap('a', original);
    expect(readMap('a')).toEqual(original);
    expect(readMap('nothing-here')).toBeNull();
  });

  it('saving one map leaves every other map as it was', () => {
    writeMap('a', map('A'), 1000);
    writeMap('b', map('B'), 2000);
    const before = storage.dump();
    writeMap('b', map('B edited', 2), 3000);
    const after = storage.dump();
    expect(after['everykm.map.a']).toBe(before['everykm.map.a']);
    expect(readMap('a')?.name).toBe('A');
    expect(readMap('b')?.name).toBe('B edited');
  });

  it('a write the browser refuses changes nothing, not even the map being saved', () => {
    writeMap('a', map('A'), 1000);
    writeMap('b', map('B'), 2000);
    const before = storage.dump();
    storage.quota = storage.used() + 10;
    expect(writeMap('b', map('B grown', 40), 3000)).toBe(false);
    expect(writeMap('c', map('C'), 3000)).toBe(false);
    expect(storage.dump()).toEqual(before);
    expect(names()).toEqual(['B', 'A']);
  });

  it('never trims a saved map to the trip limit', () => {
    writeMap('a', map('Crowded', LIMITS.maxTrips + 1));
    expect(readMap('a')?.trips).toHaveLength(LIMITS.maxTrips + 1);
    expect(listMaps()[0].trips).toBe(LIMITS.maxTrips + 1);
  });

  it('deleting a map removes only that map', () => {
    writeMap('a', map('A'), 1000);
    writeMap('b', map('B'), 2000);
    rememberOpen('b');
    removeMap('b');
    expect(names()).toEqual(['A']);
    expect(lastOpenId()).toBe('a');
  });

  it('leaves out a map it cannot read, without deleting it', () => {
    writeMap('a', map('A'), 1000);
    storage.setItem('everykm.map.broken', '{not json');
    storage.setItem('everykm.map.empty', '{"savedAt":5}');
    expect(names()).toEqual(['A']);
    expect(readMap('broken')).toBeNull();
    expect(storage.getItem('everykm.map.broken')).toBe('{not json');
  });

  it('one entry the browser refuses to read does not hide the others', () => {
    writeMap('a', map('A'), 1000);
    writeMap('b', map('B'), 2000);
    storage.unreadable.add('everykm.map.b');
    expect(names()).toEqual(['A']);
    expect(readMap('b')).toBeNull();
    expect(readMap('a')?.name).toBe('A');
    rememberOpen('b');
    expect(listMaps().map((m) => m.id)).toEqual(['a']);
  });

  it('says whether a delete really removed the map', () => {
    writeMap('a', map('A'), 1000);
    expect(removeMap('a')).toBe(true);
    expect(removeMap('never-there')).toBe(true);
    writeMap('b', map('B'), 2000);
    storage.removeItem = () => {
      throw new Error('The operation is insecure.');
    };
    expect(removeMap('b')).toBe(false);
    expect(names()).toEqual(['B']);
  });

  it('gives every new map an id that is not in use', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const id = newMapId();
      expect(seen.has(id)).toBe(false);
      expect(id).not.toBe('first');
      seen.add(id);
      writeMap(id, map(`M${i}`));
    }
    expect(listMaps()).toHaveLength(50);
  });
});

describe('the map to reopen', () => {
  it('is the one last open, while it still exists', () => {
    writeMap('a', map('A'), 1000);
    writeMap('b', map('B'), 2000);
    expect(lastOpenId()).toBe('b');
    rememberOpen('a');
    expect(lastOpenId()).toBe('a');
    removeMap('a');
    expect(lastOpenId()).toBe('b');
  });

  it('is nothing in a browser with no saved map', () => {
    expect(lastOpenId()).toBeNull();
    rememberOpen('gone');
    expect(lastOpenId()).toBeNull();
  });
});

describe('the map saved before the app kept more than one', () => {
  const OLD_KEY = 'everykm.project.v1';

  it('is listed and opens whole', () => {
    const old = map('From before', 3);
    storage.setItem(OLD_KEY, JSON.stringify(old));
    expect(listMaps()).toEqual([{ id: 'first', name: 'From before', trips: 3, savedAt: 0 }]);
    expect(lastOpenId()).toBe('first');
    expect(readMap('first')).toEqual(old);
  });

  it('is saved back in its old shape, so an earlier copy of the app still reads it', () => {
    storage.setItem(OLD_KEY, JSON.stringify(map('From before')));
    const edited = map('From before, edited', 2);
    expect(writeMap('first', edited, 9999)).toBe(true);
    expect(JSON.parse(storage.getItem(OLD_KEY)!)).toEqual(JSON.parse(JSON.stringify(edited)));
    expect(storage.getItem('everykm.map.first')).toBeNull();
  });

  it('is not touched when a new map is saved beside it', () => {
    const raw = JSON.stringify(map('From before'));
    storage.setItem(OLD_KEY, raw);
    writeMap(newMapId(), map('Shared copy'), 5000);
    expect(storage.getItem(OLD_KEY)).toBe(raw);
    expect(names()).toEqual(['Shared copy', 'From before']);
  });
});
