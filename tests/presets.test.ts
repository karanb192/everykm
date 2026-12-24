import { describe, expect, it } from 'vitest';
import { buildTimeline, compileItinerary, decodeProject, encodeProject, normalizeProject, sampleTimeline } from '../src/engine';
import { PRESETS, globeHubPreset, terrainTripsPreset } from '../src/presets';

describe('presets', () => {
  it('globe hub recap fans out from Delhi across two countries', () => {
    const p = globeHubPreset();
    const itinerary = compileItinerary(p);
    expect(p.settings.mapStyle).toBe('satellite-globe');
    expect(p.settings.globe).toBe(true);
    expect(itinerary.trips).toHaveLength(10);
    expect(itinerary.home?.name).toBe('Delhi');
    expect(itinerary.trips.every((t) => t.trip.stops[0].name === 'Delhi')).toBe(true);
    expect(itinerary.stats.countries).toBe(2);
    expect(itinerary.stats.places).toBe(11);
    expect(itinerary.totalKm).toBeGreaterThan(8000);
    expect(itinerary.totalKm).toBeLessThan(14000);
    expect(new Set(itinerary.trips.map((t) => t.legs[0].mode)).size).toBeGreaterThanOrEqual(4);
  });

  it('terrain recap follows baked road tracks and counts states', () => {
    const p = terrainTripsPreset();
    const itinerary = compileItinerary(p);
    expect(p.settings.mapStyle).toBe('dark-terrain');
    expect(itinerary.trips).toHaveLength(8);
    expect(itinerary.trips.filter((t) => t.trip.trackSource === 'roads')).toHaveLength(7);
    for (const t of itinerary.trips) {
      for (let i = 1; i < t.stopIndex.length; i++) expect(t.stopIndex[i]).toBeGreaterThan(t.stopIndex[i - 1]);
    }
    const rishikesh = itinerary.trips[0];
    expect(rishikesh.km).toBeGreaterThan(200);
    expect(rishikesh.km).toBeLessThan(290);
    expect(itinerary.stats.regions).toBeGreaterThanOrEqual(8);
    expect(itinerary.stats.countries).toBe(1);
  });

  it('every preset is valid, playable and survives a share link', () => {
    for (const preset of PRESETS) {
      const p = preset.build();
      expect(normalizeProject(JSON.parse(JSON.stringify(p)))).toEqual(JSON.parse(JSON.stringify(p)));
      const itinerary = compileItinerary(p);
      const timeline = buildTimeline(itinerary, p.settings);
      const end = sampleTimeline(timeline, itinerary, timeline.duration);
      expect(end.phase).toBe('end');
      expect(end.totalKm).toBeCloseTo(itinerary.totalKm, 6);
      const encoded = encodeProject(p);
      expect(encoded.length).toBeLessThan(12000);
      const back = compileItinerary(decodeProject(encoded)!);
      expect(back.trips).toHaveLength(itinerary.trips.length);
      expect(Math.abs(back.totalKm - itinerary.totalKm)).toBeLessThan(2);
    }
  });
});
