// Shared contracts. Only the health check exists so far; task 437 adds the rest.
export const API_PREFIX = 'api/v1';

export interface HealthResponse {
  status: 'ok';
}
