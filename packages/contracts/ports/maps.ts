// Owned by Module 14. The guide names three operations behind one port: distance and duration,
// geocoding and route lookup (task 449). The field names are PROPOSED.
export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface DistanceAndDuration {
  distanceMeters: number;
  durationSeconds: number;
}

export interface Route extends DistanceAndDuration {
  /** From the start point to the end point. */
  path: LatLng[];
}

export interface MapsProvider {
  distanceAndDuration(from: LatLng, to: LatLng): Promise<DistanceAndDuration>;
  /** Returns null when the address is not found. */
  geocode(address: string): Promise<LatLng | null>;
  route(from: LatLng, to: LatLng): Promise<Route>;
}
