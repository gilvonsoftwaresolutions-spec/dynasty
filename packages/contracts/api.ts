export const API_PREFIX = 'api/v1';

export interface HealthResponse {
  status: 'ok';
}

/** Page size used when a long list is asked for without `pageSize`. */
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/** The JSON body of every long list. `page` starts at 1; `total` counts all matching items. */
export interface Page<T> {
  data: T[];
  page: { page: number; pageSize: number; total: number };
}
