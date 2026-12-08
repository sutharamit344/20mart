import { readFileSync, statSync } from 'node:fs';

type Position = [number, number];
type Polygon = Position[][];
type Area = { pin: string; bounds: [number, number, number, number]; polygons: Polygon[] };

let cache: { path: string; areas: Area[] } | undefined;

export function boundaryFileAvailable(path: string): boolean {
  try {
    if (!path) return false;
    const file = statSync(path);
    return file.isFile() && file.size > 0 && file.size < 125_000_000;
  } catch {
    return false;
  }
}

function readAreas(path: string): Area[] {
  const data = JSON.parse(readFileSync(path, 'utf8')) as {
    type: string;
    features: { properties?: Record<string, unknown>; geometry?: { type: string; coordinates: unknown } }[];
  };
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('Invalid PIN boundary file');

  const areas: Area[] = [];
  for (const { properties, geometry } of data.features) {
    const pinField = Object.entries(properties ?? {}).find(([key]) => key.toLowerCase().replace(/[^a-z]/g, '') === 'pincode');
    const pin = String(pinField?.[1] ?? '').trim();
    if (!/^[1-9]\d{5}$/.test(pin) || !geometry) continue;
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates as Polygon]
      : geometry.type === 'MultiPolygon' ? geometry.coordinates as Polygon[] : [];
    const bounds: Area['bounds'] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const polygon of polygons) for (const [x, y] of polygon[0] ?? []) {
      bounds[0] = Math.min(bounds[0], x);
      bounds[1] = Math.min(bounds[1], y);
      bounds[2] = Math.max(bounds[2], x);
      bounds[3] = Math.max(bounds[3], y);
    }
    if (bounds.every(Number.isFinite)) areas.push({ pin, bounds, polygons });
  }
  if (!areas.length) throw new Error('No valid PIN boundaries');
  return areas;
}

function inRing(x: number, y: number, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j];
    const [bx, by] = ring[i];
    if ((ay > y) !== (by > y) && x < ax + ((bx - ax) * (y - ay)) / (by - ay)) inside = !inside;
  }
  return inside;
}

/** India Post boundary lookup; customer coordinates never leave 20Mart. */
export function lookupBoundaryPin(path: string, lat: number, lng: number): string | null {
  if (cache?.path !== path) cache = { path, areas: readAreas(path) };
  let candidate: string | null = null;
  for (const { pin, bounds: [west, south, east, north], polygons } of cache.areas) {
    if (lng < west || lng > east || lat < south || lat > north) continue;
    if (!polygons.some(([outer, ...holes]) => outer && inRing(lng, lat, outer)
      && !holes.some((hole) => inRing(lng, lat, hole)))) continue;
    if (candidate && candidate !== pin) return null;
    candidate = pin;
  }
  return candidate;
}
