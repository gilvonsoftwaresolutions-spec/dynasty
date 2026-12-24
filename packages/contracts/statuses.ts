// The three services. Modules 07 (parcel), 08 (food) and 09 (ride) each own one.
export const SERVICE_TYPES = ['parcel', 'food', 'ride'] as const;
export type ServiceType = (typeof SERVICE_TYPES)[number];

// INCOMPLETE ON PURPOSE. These are the request statuses the build guide names (in the state
// machine events and in the parcel, food and ride tasks). The full list and the allowed
// transitions come from the Functional Requirements: add them there, never here by guessing.
export const REQUEST_STATUSES = [
  'pending_payment',
  'confirmed',
  'assigned',
  'in_progress',
  'completed',
  'cancelled',
  'expired',
  'failed',
] as const;

export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export function isRequestStatus(value: unknown): value is RequestStatus {
  return typeof value === 'string' && (REQUEST_STATUSES as readonly string[]).includes(value);
}
