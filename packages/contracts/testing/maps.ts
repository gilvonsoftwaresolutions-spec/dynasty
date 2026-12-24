import { describe, expect, it } from 'vitest';
import type { LatLng, MapsProvider } from '../ports/maps.js';

const CBD: LatLng = { latitude: -1.2864, longitude: 36.8172 };
const WESTLANDS: LatLng = { latitude: -1.2676, longitude: 36.8108 };

/** `create` receives one address the provider must be able to find. */
export function describeMapsProviderContract(
  name: string,
  create: (knownAddresses: Record<string, LatLng>) => MapsProvider,
): void {
  describe(`${name} satisfies the MapsProvider contract`, () => {
    it('gives zero distance between a point and itself', async () => {
      const result = await create({}).distanceAndDuration(CBD, CBD);
      expect(result.distanceMeters).toBe(0);
      expect(result.durationSeconds).toBe(0);
    });

    it('gives a positive distance and duration between two places', async () => {
      const result = await create({}).distanceAndDuration(CBD, WESTLANDS);
      expect(result.distanceMeters).toBeGreaterThan(0);
      expect(result.durationSeconds).toBeGreaterThan(0);
    });

    it('finds a known address and returns null for an unknown one', async () => {
      const port = create({ 'Kenyatta Avenue, Nairobi': CBD });
      expect(await port.geocode('Kenyatta Avenue, Nairobi')).toEqual(CBD);
      expect(await port.geocode('no such place anywhere')).toBeNull();
    });

    it('returns a route that starts and ends at the requested points', async () => {
      const route = await create({}).route(CBD, WESTLANDS);
      expect(route.path[0]).toEqual(CBD);
      expect(route.path.at(-1)).toEqual(WESTLANDS);
      expect(route.distanceMeters).toBeGreaterThan(0);
    });
  });
}
