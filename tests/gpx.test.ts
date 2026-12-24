import { describe, expect, it } from 'vitest';
import { compileItinerary, createProject, parseGpx, pathLengthKm, toGpx, tripsFromGpx } from '../src/engine';
import { P, trip } from './fixtures';

const trackPoints = (n: number, wobble = 0.0005) =>
  Array.from({ length: n }, (_, i) => `<trkpt lat="${(32 + i * 0.001 + Math.sin(i / 5) * wobble).toFixed(6)}" lon="${(77 + i * 0.002).toFixed(6)}"><ele>${2000 + i}</ele></trkpt>`).join('\n');

const sample = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>Parvati &amp; beyond</name></metadata>
  <!-- <trk><trkseg><trkpt lat="1" lon="1"/><trkpt lat="2" lon="2"/></trkseg></trk> -->
  <wpt lat="32.0000" lon="77.0000"><name>Kasol</name></wpt>
  <wpt lon='77.2' lat='32.1'><name><![CDATA[Tea <stall>]]></name></wpt>
  <wpt lat="32.399" lon="77.798"><name>Kheerganga</name></wpt>
  <wpt lat="10" lon="10"><name>Far away</name></wpt>
  <trk>
    <name>Kheerganga trek</name>
    <trkseg>${trackPoints(200)}</trkseg>
    <trkseg>${Array.from({ length: 200 }, (_, i) => `<trkpt lon="${(77.4 + i * 0.002).toFixed(6)}" lat="${(32.2 + i * 0.001).toFixed(6)}"/>`).join('')}</trkseg>
  </trk>
</gpx>`;

describe('parseGpx tracks', () => {
  const data = parseGpx(sample);

  it('reads the track name, metadata and joins segments', () => {
    expect(data.name).toBe('Parvati & beyond');
    expect(data.tracks).toHaveLength(1);
    expect(data.tracks[0].name).toBe('Kheerganga trek');
    expect(data.tracks[0].rawCount).toBe(400);
  });

  it('ignores commented-out markup', () => {
    expect(data.tracks.every((t) => t.points[0][1] > 30)).toBe(true);
  });

  it('returns [lng, lat] pairs regardless of attribute order', () => {
    const [lng, lat] = data.tracks[0].points[0];
    expect(lng).toBeCloseTo(77, 6);
    expect(lat).toBeCloseTo(32, 6);
    const last = data.tracks[0].points[data.tracks[0].points.length - 1];
    expect(last[0]).toBeCloseTo(77.798, 3);
    expect(last[1]).toBeCloseTo(32.399, 3);
  });

  it('reads several tracks and routes', () => {
    const multi = parseGpx(`<gpx>
      <trk><name>A</name><trkseg><trkpt lat="1" lon="1"/><trkpt lat="1.5" lon="1.5"/></trkseg></trk>
      <trk><trkseg><trkpt lat="2" lon="2"/><trkpt lat="2.5" lon="2.5"/></trkseg></trk>
      <rte><name>R</name><rtept lat="3" lon="3"/><rtept lat="4" lon="4"/></rte>
    </gpx>`);
    expect(multi.tracks.map((t) => t.name)).toEqual(['A', undefined, 'R']);
    expect(multi.tracks[2].points).toEqual([[3, 3], [4, 4]]);
  });

  it('skips invalid coordinates and tracks with fewer than two points', () => {
    const bad = parseGpx(`<gpx><trk><trkseg>
      <trkpt lat="91" lon="10"/><trkpt lat="abc" lon="10"/><trkpt lat="10" lon="10"/>
    </trkseg></trk></gpx>`);
    expect(bad.tracks).toEqual([]);
    expect(parseGpx('not xml at all')).toEqual({ tracks: [], waypoints: [] });
    expect(parseGpx('')).toEqual({ tracks: [], waypoints: [] });
  });
});

describe('parseGpx simplification', () => {
  it('reduces dense tracks while keeping the ends and nearly all the length', () => {
    const raw = parseGpx(sample, { toleranceKm: 0 });
    const simplified = parseGpx(sample, { toleranceKm: 0.05 });
    expect(raw.tracks[0].points).toHaveLength(400);
    expect(simplified.tracks[0].points.length).toBeLessThan(120);
    expect(simplified.tracks[0].points[0]).toEqual(raw.tracks[0].points[0]);
    expect(simplified.tracks[0].points.at(-1)).toEqual(raw.tracks[0].points.at(-1));
    const ratio = pathLengthKm(simplified.tracks[0].points) / pathLengthKm(raw.tracks[0].points);
    expect(ratio).toBeGreaterThan(0.97);
    expect(ratio).toBeLessThanOrEqual(1);
  });

  it('caps the number of points', () => {
    const capped = parseGpx(sample, { toleranceKm: 0, maxPoints: 30 });
    expect(capped.tracks[0].points.length).toBeLessThanOrEqual(30);
    expect(capped.tracks[0].rawCount).toBe(400);
  });
});

describe('parseGpx waypoints', () => {
  const data = parseGpx(sample);

  it('reads names, CDATA and either attribute order', () => {
    expect(data.waypoints).toHaveLength(4);
    expect(data.waypoints[0]).toEqual({ name: 'Kasol', lat: 32, lng: 77 });
    expect(data.waypoints[1]).toEqual({ name: 'Tea <stall>', lat: 32.1, lng: 77.2 });
  });

  it('decodes entities', () => {
    const d = parseGpx('<gpx><wpt lat="1" lon="2"><name>Caf&#233; &quot;A&quot; &lt;3 &#x41;</name></wpt><wpt lat="3" lon="4"/></gpx>');
    expect(d.waypoints[0].name).toBe('Café "A" <3 A');
    expect(d.waypoints[1].name).toBeUndefined();
  });
});

describe('tripsFromGpx', () => {
  it('turns a track into a trip that follows it, with nearby waypoints as stops', () => {
    const trips = tripsFromGpx(parseGpx(sample));
    expect(trips).toHaveLength(1);
    const [t] = trips;
    expect(t.title).toBe('Kheerganga trek');
    expect(t.trackSource).toBe('gpx');
    expect(t.stops.map((s) => s.name)).toEqual(['Kasol', 'Tea <stall>', 'Kheerganga']);
    expect(t.mode).toBe('car');
    const compiled = compileItinerary(createProject([t])).trips[0];
    expect(compiled.km).toBeCloseTo(pathLengthKm(t.track!), 6);
    expect(compiled.stopIndex[1]).toBeGreaterThan(0);
    expect(compiled.stopIndex[1]).toBeLessThan(compiled.points.length - 1);
  });

  it('treats a short track as a walk', () => {
    const trips = tripsFromGpx(parseGpx('<gpx><trk><trkseg><trkpt lat="32" lon="77"/><trkpt lat="32.05" lon="77.05"/></trkseg></trk></gpx>'));
    expect(trips[0].mode).toBe('walk');
  });

  it('falls back to Start and Finish when no waypoint is near', () => {
    const trips = tripsFromGpx(parseGpx('<gpx><trk><trkseg><trkpt lat="1" lon="1"/><trkpt lat="3" lon="3"/></trkseg></trk></gpx>'));
    expect(trips[0].stops.map((s) => s.name)).toEqual(['Start', 'Finish']);
    expect(trips[0].title).toBe('Track 1');
    expect(trips[0].mode).toBe('car');
  });

  it('builds one trip from a waypoint-only file', () => {
    const trips = tripsFromGpx(parseGpx('<gpx><wpt lat="28.6" lon="77.2"><name>Delhi</name></wpt><wpt lat="19.07" lon="72.87"><name>Mumbai</name></wpt><wpt lat="15.3" lon="74.1"/></gpx>'));
    expect(trips).toHaveLength(1);
    expect(trips[0].track).toBeUndefined();
    expect(trips[0].stops.map((s) => s.name)).toEqual(['Delhi', 'Mumbai', 'Stop 3']);
    expect(trips[0].mode).toBe('plane');
  });

  it('returns no trips when there is nothing usable', () => {
    expect(tripsFromGpx(parseGpx('<gpx><wpt lat="1" lon="1"/></gpx>'))).toEqual([]);
  });
});

describe('GPX across the antimeridian', () => {
  const xml = `<gpx>
    <wpt lat="0" lon="180"><name>Date line</name></wpt>
    <wpt lat="0" lon="0"><name>Greenwich</name></wpt>
    <trk><trkseg><trkpt lat="0" lon="179"/><trkpt lat="0" lon="-179"/></trkseg></trk>
  </gpx>`;

  it('keeps the track continuous instead of going the long way round', () => {
    const data = parseGpx(xml);
    expect(data.tracks[0].points).toEqual([[179, 0], [181, 0]]);
    const [t] = tripsFromGpx(data);
    expect(compileItinerary(createProject([t])).trips[0].km).toBeCloseTo(222.39, 1);
  });

  it('snaps the waypoint on the date line and ignores the one on the far side of the world', () => {
    const [t] = tripsFromGpx(parseGpx(xml));
    expect(t.stops.map((s) => s.name)).toEqual(['Start', 'Date line', 'Finish']);
    expect(t.stops.every((s) => Math.abs(s.lng) <= 180)).toBe(true);
    expect(t.track).toHaveLength(3);
  });

  it('treats an empty coordinate attribute as invalid, not as zero', () => {
    const data = parseGpx('<gpx><trk><trkseg><trkpt lat="10" lon="10"/><trkpt lat="" lon=""/><trkpt lat="11" lon="11"/></trkseg></trk><wpt lat="" lon="5"><name>x</name></wpt></gpx>', { toleranceKm: 0 });
    expect(data.tracks[0].points).toEqual([[10, 10], [11, 11]]);
    expect(data.waypoints).toEqual([]);
  });
});

describe('toGpx', () => {
  it('exports waypoints and tracks that parse back to the same route', () => {
    const project = createProject([trip([P.delhi, P.agra, P.jaipur], 'car', 'Golden <Triangle> & more'), trip([P.delhi, P.mumbai], 'plane')]);
    const xml = toGpx(project);
    expect(xml).toContain('Golden &lt;Triangle&gt; &amp; more');
    const back = parseGpx(xml, { toleranceKm: 0 });
    expect(back.name).toBe('My travel recap');
    expect(back.tracks).toHaveLength(2);
    expect(back.tracks[0].name).toBe('Golden <Triangle> & more');
    expect(back.waypoints.map((w) => w.name)).toEqual(['Delhi', 'Agra', 'Jaipur', 'Mumbai']);
    const compiled = compileItinerary(project);
    expect(back.tracks[0].points).toHaveLength(compiled.trips[0].points.length);
    expect(back.tracks[1].points[0][0]).toBeCloseTo(P.delhi.lng, 5);
  });

  it('wraps longitudes back into range', () => {
    const xml = toGpx(createProject([trip([P.tokyo, P.losAngeles], 'plane')]));
    const lons = [...xml.matchAll(/lon="([^"]+)"/g)].map((m) => Number(m[1]));
    expect(lons.every((l) => l >= -180 && l <= 180)).toBe(true);
  });
});
