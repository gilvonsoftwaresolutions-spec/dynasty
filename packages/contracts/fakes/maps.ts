import type { DistanceAndDuration, LatLng, MapsProvider, Route } from '../ports/maps.js';

const EARTH_RADIUS_METERS = 6_371_000;
const SPEED_METERS_PER_SECOND = 8; // about 29 km/h, a slow Nairobi average

function straightLine(from: LatLng, to: LatLng): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(to.latitude - from.latitude);
  const dLon = rad(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(from.latitude)) * Math.cos(rad(to.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(a));
}

/** Straight-line distances and a fixed speed. Addresses come from the table given to it. */
export class FakeMapsProvider implements MapsProvider {
  constructor(private readonly addresses: Readonly<Record<string, LatLng>> = {}) {}

  async distanceAndDuration(from: LatLng, to: LatLng): Promise<DistanceAndDuration> {
    const distanceMeters = Math.round(straightLine(from, to));
    return {
      distanceMeters,
      durationSeconds: Math.round(distanceMeters / SPEED_METERS_PER_SECOND),
    };
  }

  async geocode(address: string): Promise<LatLng | null> {
    return this.addresses[address] ?? null;
  }

  async route(from: LatLng, to: LatLng): Promise<Route> {
    return { ...(await this.distanceAndDuration(from, to)), path: [from, to] };
  }
}
