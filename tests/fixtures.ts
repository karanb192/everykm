import { createProject, createTrip, type Place, type Project, type Settings, type TransportMode, type Trip } from '../src/engine';

export const P = {
  delhi: { name: 'Delhi', lat: 28.6139, lng: 77.209, countryCode: 'IN', country: 'India', region: 'Delhi' },
  mumbai: { name: 'Mumbai', lat: 19.076, lng: 72.8777, countryCode: 'IN', country: 'India', region: 'Maharashtra' },
  varanasi: { name: 'Varanasi', lat: 25.3176, lng: 82.9739, countryCode: 'IN', country: 'India', region: 'Uttar Pradesh' },
  agra: { name: 'Agra', lat: 27.1767, lng: 78.0081, countryCode: 'IN', country: 'India', region: 'Uttar Pradesh' },
  jaipur: { name: 'Jaipur', lat: 26.9124, lng: 75.7873, countryCode: 'IN', country: 'India', region: 'Rajasthan' },
  kathmandu: { name: 'Kathmandu', lat: 27.7172, lng: 85.324, countryCode: 'NP', country: 'Nepal', region: 'Bagmati' },
  london: { name: 'London', lat: 51.5074, lng: -0.1278, countryCode: 'GB', country: 'United Kingdom' },
  paris: { name: 'Paris', lat: 48.8566, lng: 2.3522, countryCode: 'FR', country: 'France' },
  rome: { name: 'Rome', lat: 41.9028, lng: 12.4964, countryCode: 'IT', country: 'Italy' },
  newYork: { name: 'New York', lat: 40.7128, lng: -74.006, countryCode: 'US', country: 'United States' },
  tokyo: { name: 'Tokyo', lat: 35.6762, lng: 139.6503, countryCode: 'JP', country: 'Japan' },
  losAngeles: { name: 'Los Angeles', lat: 34.0522, lng: -118.2437, countryCode: 'US', country: 'United States' },
} satisfies Record<string, Place>;

export function trip(places: Place[], mode: TransportMode = 'car', title?: string): Trip {
  return createTrip(places, mode, title);
}

export function project(trips: Trip[], settings: Partial<Settings> = {}): Project {
  return createProject(trips, settings);
}

export const resolver = (name: string): Place | undefined => {
  const [head, ...rest] = name.split(',').map((part) => part.trim().toLowerCase());
  const place = Object.values(P).find((p) => p.name.toLowerCase() === head);
  if (!place || rest.length === 0) return place;
  const qualifier = rest.join(' ');
  const fields = [place.country, 'region' in place ? place.region : undefined, place.countryCode].map((f) => f?.toLowerCase());
  return fields.includes(qualifier) ? place : undefined;
};
