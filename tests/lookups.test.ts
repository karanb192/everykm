import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Lookups = typeof import('../src/lib/geocode');

const calls: Array<{ url: string; at: number }> = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const delhi = [{ lat: '28.61', lon: '77.21', name: 'Delhi', display_name: 'Delhi, India', address: { country_code: 'in', country: 'India', state: 'Delhi' } }];
const road = { code: 'Ok', routes: [{ geometry: { coordinates: [[77.2, 28.6], [77.3, 28.7], [77.4, 28.8]] } }] };

/** `answer` returns a response, or 'hang' for a server that never answers until the request is cancelled. */
function server(answer: (url: string) => Response | 'hang'): void {
  vi.stubGlobal('fetch', (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, at: Date.now() });
    const reply = answer(url);
    if (reply !== 'hang') return Promise.resolve(reply);
    return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
  });
}

let lookups: Lookups;
beforeEach(async () => {
  calls.length = 0;
  vi.useFakeTimers();
  vi.resetModules();
  lookups = await import('../src/lib/geocode');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Lets queued waits and timers run, then gives the promise's outcome without leaving a rejection unhandled. */
async function settle<T>(promise: Promise<T>, ms = 0): Promise<{ value?: T; error?: Error }> {
  const outcome = promise.then(
    (value) => ({ value }),
    (error: Error) => ({ error }),
  );
  await vi.advanceTimersByTimeAsync(ms);
  return outcome;
}

describe('place search', () => {
  it('asks the server once for the same place, however it is typed', async () => {
    server(() => json(delhi));
    const first = (await settle(lookups.geocode('Delhi'))).value!;
    const second = (await settle(lookups.geocode('  delhi '))).value!;
    expect(calls).toHaveLength(1);
    expect(second).toEqual(first);
    expect(second[0]).not.toBe(first[0]);
    expect(first[0]).toMatchObject({ name: 'Delhi', countryCode: 'IN', region: 'Delhi' });
  });

  it('asks once when the same place is requested twice before the first answer', async () => {
    server(() => json(delhi));
    const both = Promise.all([lookups.geocode('Delhi'), lookups.geocode('Delhi')]);
    await settle(both, 5000);
    expect(calls).toHaveLength(1);
  });

  it('leaves at least a second between two requests', async () => {
    server(() => json(delhi));
    const both = Promise.all([lookups.geocode('Delhi'), lookups.geocode('Agra')]);
    await settle(both, 5000);
    expect(calls).toHaveLength(2);
    expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(1000);
  });

  it('gives up on a server that never answers, with a message for the user', async () => {
    server(() => 'hang');
    const { error } = await settle(lookups.geocode('Delhi'), 13_000);
    expect(error?.message).toMatch(/did not answer/);
  });

  it('says the server is busy when it is rate limited or failing, and asks again next time', async () => {
    let status = 429;
    server(() => (status === 200 ? json(delhi) : json({}, status)));
    expect((await settle(lookups.geocode('Delhi'))).error?.message).toMatch(/busy right now/);
    status = 503;
    expect((await settle(lookups.geocode('Delhi'), 2000)).error?.message).toMatch(/busy right now/);
    status = 200;
    expect((await settle(lookups.geocode('Delhi'), 2000)).value).toHaveLength(1);
    expect(calls).toHaveLength(3);
  });

  it("passes a caller's cancel through as a cancel, not as a server problem", async () => {
    server(() => 'hang');
    const controller = new AbortController();
    const pending = lookups.geocode('Delhi', 5, controller.signal).then(
      () => ({ error: undefined as Error | undefined }),
      (error: Error) => ({ error }),
    );
    await vi.advanceTimersByTimeAsync(10);
    expect(calls).toHaveLength(1);
    controller.abort();
    const { error } = await pending;
    expect(error?.name).toBe('AbortError');
    expect(error?.message).not.toMatch(/did not answer|busy/);
  });

  it('a single lookup tells "no such place" apart from "could not ask"', async () => {
    server((url) => (url.includes('Nowhere') ? json([]) : json({}, 503)));
    expect(await settle(lookups.geocodeOne('Nowhere'))).toEqual({ value: undefined });
    const failed = await settle(lookups.geocodeOne('Delhi'), 2000);
    expect(failed.error).toBeInstanceOf(lookups.LookupError);
    expect(failed.error?.message).toMatch(/busy right now/);
  });

  it('does not remember an answer that is not a list of places', async () => {
    let broken = true;
    server(() => (broken ? json({ error: 'Service temporarily unavailable' }) : json(delhi)));
    expect((await settle(lookups.geocode('Delhi'))).error?.message).toMatch(/could not read/);
    broken = false;
    expect((await settle(lookups.geocode('Delhi'), 2000)).value).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  it('counts the wait in line towards the deadline', async () => {
    server(() => 'hang');
    const started = Date.now();
    const all = Promise.all(['Delhi', 'Agra', 'Pune'].map((name) => lookups.geocode(name).then(() => 0, () => Date.now() - started)));
    const waits = (await settle(all, 40_000)).value!;
    expect(calls).toHaveLength(1);
    for (const wait of waits) expect(wait).toBeLessThanOrEqual(12_100);
  });
});

describe('road routing', () => {
  const stops: Array<[number, number]> = [[77.2, 28.6], [77.4, 28.8]];

  it('returns the road line between the stops', async () => {
    server(() => json(road));
    const { value } = await settle(lookups.snapToRoads(stops));
    expect(value?.[0]).toEqual([77.2, 28.6]);
    expect(value?.[value.length - 1]).toEqual([77.4, 28.8]);
  });

  it('gives up on a server that never answers', async () => {
    server(() => 'hang');
    expect((await settle(lookups.snapToRoads(stops), 13_000)).error?.message).toMatch(/did not answer/);
  });

  it('says so when there is no road between the stops', async () => {
    server(() => json({ code: 'NoRoute', message: 'Impossible route between points' }, 400));
    expect((await settle(lookups.snapToRoads(stops))).error?.message).toBe('No road route found between these stops.');
  });

  it('does not call every refusal "no route"', async () => {
    let code = 'TooBig';
    server(() => json({ code }, 400));
    expect((await settle(lookups.snapToRoads(stops))).error?.message).toMatch(/too many stops/);
    code = 'InvalidQuery';
    expect((await settle(lookups.snapToRoads(stops), 2000)).error?.message).toBe('Road routing failed (InvalidQuery).');
  });

  it('sends nothing for a route cancelled while it waited in line', async () => {
    server(() => json(road));
    const controller = new AbortController();
    const first = lookups.snapToRoads(stops);
    const second = lookups.snapToRoads(stops, controller.signal).then(() => 'sent', (error: Error) => error.name);
    controller.abort();
    await settle(first, 5000);
    expect(await second).toBe('AbortError');
    expect(calls).toHaveLength(1);
  });

  it('leaves at least a second between two requests', async () => {
    server(() => json(road));
    await settle(Promise.all([lookups.snapToRoads(stops), lookups.snapToRoads(stops)]), 5000);
    expect(calls).toHaveLength(2);
    expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(1000);
  });

  it('is not held up by a place search that is still waiting', async () => {
    server((url) => (url.includes('nominatim') ? 'hang' : json(road)));
    void settle(lookups.geocode('Delhi'), 0);
    const { value } = await settle(lookups.snapToRoads(stops), 50);
    expect(value).toBeDefined();
  });

  it('needs two stops', async () => {
    server(() => json(road));
    expect((await settle(lookups.snapToRoads([[77.2, 28.6]]))).error?.message).toMatch(/at least two stops/);
    expect(calls).toHaveLength(0);
  });
});
