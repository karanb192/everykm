import { beforeEach, describe, expect, it } from 'vitest';
import { createProject, createTrip, type Project } from '../src/engine';
import { dropEarlier, earlierProjects, keepEarlier, saveMakingRoom, swapEarlier } from '../src/lib/previous';
import { PRESETS } from '../src/presets';

/** Local storage with a size limit, counted in characters over all keys. */
class FakeStorage {
  private data = new Map<string, string>();
  constructor(public quota = Infinity) {}
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    let size = value.length;
    for (const [k, v] of this.data) if (k !== key) size += v.length;
    if (size > this.quota) throw new Error('QuotaExceededError');
    this.data.set(key, value);
  }
  used(): number {
    let size = 0;
    for (const v of this.data.values()) size += v.length;
    return size;
  }
}

let storage: FakeStorage;
beforeEach(() => {
  storage = new FakeStorage();
  (globalThis as { window?: unknown }).window = { localStorage: storage };
});

const map = (name: string): Project =>
  createProject([createTrip([{ name: 'Delhi', lat: 28.61, lng: 77.21 }, { name: name, lat: 15.3, lng: 74.12 }], 'train')], {}, name);
const names = () => earlierProjects().map((entry) => entry.project.name);
const saveOpen = (project: Project) => () => {
  try {
    storage.setItem('open', JSON.stringify(project));
    return true;
  } catch {
    return false;
  }
};

describe('earlier maps', () => {
  it('keeps replaced maps newest first, three at most', () => {
    for (const name of ['A', 'B', 'C', 'D']) expect(keepEarlier(map(name)).kept).toBe(true);
    expect(names()).toEqual(['D', 'C', 'B']);
  });

  it('does not keep an empty map or an untouched preset', () => {
    expect(keepEarlier(createProject([], {}, 'Empty'))).toMatchObject({ needed: false, kept: false });
    for (const preset of PRESETS) expect(keepEarlier(preset.build())).toMatchObject({ needed: false, kept: false });
    expect(names()).toEqual([]);
  });

  it('keeps an edited preset', () => {
    const edited = PRESETS[0].build();
    edited.trips = edited.trips.slice(1);
    expect(keepEarlier(edited).kept).toBe(true);
  });

  it('lists the same map once however often it is kept', () => {
    keepEarlier(map('A'));
    keepEarlier(map('B'));
    keepEarlier(map('A'));
    expect(names()).toEqual(['A', 'B']);
  });

  it('opening an earlier map never pushes another one off the list', () => {
    for (const name of ['B', 'C', 'D']) keepEarlier(map(name));
    const opened = earlierProjects().find((entry) => entry.project.name === 'B')!;
    const result = swapEarlier(opened.savedAt, map('A'));
    expect(result.kept).toBe(true);
    expect(names().sort()).toEqual(['A', 'C', 'D']);
  });

  it('opening an earlier map over an empty one just takes it off the list', () => {
    for (const name of ['B', 'C']) keepEarlier(map(name));
    const opened = earlierProjects().find((entry) => entry.project.name === 'B')!;
    expect(swapEarlier(opened.savedAt, createProject([], {}, 'Empty'))).toMatchObject({ needed: false, kept: false });
    expect(names()).toEqual(['C']);
  });

  it('deletes an earlier map for good', () => {
    for (const name of ['A', 'B']) keepEarlier(map(name));
    dropEarlier(earlierProjects()[0].savedAt);
    expect(names()).toEqual(['A']);
  });

  it('gives up the oldest earlier maps when storage is full', () => {
    keepEarlier(map('A'));
    const one = storage.used();
    storage.quota = one * 2 + 10;
    keepEarlier(map('B'));
    const result = keepEarlier(map('C'));
    expect(result.kept).toBe(true);
    expect(names()).toEqual(['C', 'B']);
  });

  it('reports a map it could not keep at all', () => {
    storage.quota = 20;
    expect(keepEarlier(map('A'))).toMatchObject({ needed: true, kept: false });
  });

  it('saving the open map takes room back from earlier maps', () => {
    for (const name of ['A', 'B']) keepEarlier(map(name));
    const open = map('Open');
    // Room for the open map and one earlier map, not two.
    storage.quota = storage.used() / 2 + JSON.stringify(open).length + 20;
    const result = saveMakingRoom(saveOpen(open));
    expect(result.saved).toBe(true);
    expect(result.list.map((entry) => entry.project.name)).toEqual(['B']);
    expect(names()).toEqual(['B']);
  });

  it('saving leaves earlier maps alone when there is room', () => {
    for (const name of ['A', 'B']) keepEarlier(map(name));
    expect(saveMakingRoom(saveOpen(map('Open'))).saved).toBe(true);
    expect(names()).toEqual(['B', 'A']);
  });

  it('reports a save that fails even with every earlier map gone', () => {
    keepEarlier(map('A'));
    storage.quota = 10;
    expect(saveMakingRoom(saveOpen(map('Open')))).toEqual({ saved: false, list: [] });
  });
});
