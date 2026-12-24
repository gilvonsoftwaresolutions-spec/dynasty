// Module 22 (task 221): one way to ask for, and answer with, a page of a long list.
import { Injectable, type PipeTransform } from '@nestjs/common';
import { DEFAULT_PAGE_SIZE, DomainError, MAX_PAGE_SIZE, type Page } from '@dm/contracts';

export interface PageParams {
  page: number;
  pageSize: number;
  /** Rows to skip, for SQL OFFSET. */
  offset: number;
}

function wholeNumber(value: unknown, fallback: number, max: number): number | undefined {
  if (value === undefined) return fallback;
  // Text only, so `?page=1&page=2` (an array) and `1e3` are refused.
  if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value)) return undefined;
  const number = Number(value);
  return number <= max ? number : undefined;
}

/** Reads `page` and `pageSize` from a query string. Other parameters are left alone. */
export function parsePageQuery(query: Record<string, unknown> = {}): PageParams {
  const maxPage = Math.floor(Number.MAX_SAFE_INTEGER / MAX_PAGE_SIZE);
  const page = wholeNumber(query['page'], 1, maxPage);
  const pageSize = wholeNumber(query['pageSize'], DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);

  if (page === undefined || pageSize === undefined) {
    const fields: Record<string, string> = {};
    if (page === undefined) fields['page'] = 'must be a whole number, 1 or more';
    if (pageSize === undefined) {
      fields['pageSize'] = `must be a whole number from 1 to ${MAX_PAGE_SIZE}`;
    }
    throw new DomainError('VALIDATION_FAILED', 'The request is not valid', { fields });
  }
  return { page, pageSize, offset: (page - 1) * pageSize };
}

/** Use in a controller: `@Query(new PageQueryPipe()) params: PageParams`. */
@Injectable()
export class PageQueryPipe implements PipeTransform<Record<string, unknown>, PageParams> {
  transform(query: Record<string, unknown>): PageParams {
    return parsePageQuery(query);
  }
}

export function toPage<T>(data: T[], total: number, { page, pageSize }: PageParams): Page<T> {
  return { data, page: { page, pageSize, total } };
}
