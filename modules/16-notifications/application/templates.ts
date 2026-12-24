import { isEventName, type Page } from '@dm/contracts';
import { toPage, type PageParams } from '@dm/platform';
import { invalid, parseTemplate, type TemplateInput } from '../domain/template.js';
import { AUDIENCES, CHANNELS, type Audience, type Channel } from '../domain/types.js';
import { variablesFor, type Variable } from '../domain/variables.js';

export interface StoredTemplate extends TemplateInput {
  /** Goes up by one each time the wording changes. */
  version: number;
  updatedAt: string;
}

export type TemplateFilter = Partial<Pick<TemplateInput, 'event' | 'audience' | 'channel'>>;

export interface TemplateStore {
  list(
    filter: TemplateFilter,
    page: PageParams,
  ): Promise<{ rows: StoredTemplate[]; total: number }>;
  /** Creates or replaces the one template for this key. Unchanged wording writes nothing. */
  save(template: TemplateInput, updatedBy: string): Promise<StoredTemplate>;
}

export type TemplateView = StoredTemplate & { variables: readonly Variable[] };

const view = (row: StoredTemplate): TemplateView => ({
  ...row,
  variables: variablesFor(row.event),
});

function parseFilter(query: Record<string, unknown>): TemplateFilter {
  const { event, audience, channel } = query;
  const fields: Record<string, string> = {};
  if (event !== undefined && !isEventName(event)) fields['event'] = 'is not a known event';
  if (audience !== undefined && !AUDIENCES.includes(audience as Audience)) {
    fields['audience'] = 'is not a known audience';
  }
  if (channel !== undefined && !CHANNELS.includes(channel as Channel)) {
    fields['channel'] = 'is not a known channel';
  }
  if (Object.keys(fields).length) throw invalid(fields);
  return Object.fromEntries(
    Object.entries({ event, audience, channel }).filter(([, value]) => value !== undefined),
  ) as TemplateFilter;
}

export class TemplateService {
  constructor(private readonly store: TemplateStore) {}

  async list(query: Record<string, unknown>, page: PageParams): Promise<Page<TemplateView>> {
    const { rows, total } = await this.store.list(parseFilter(query), page);
    return toPage(rows.map(view), total, page);
  }

  async save(input: unknown, updatedBy: string): Promise<TemplateView> {
    return view(await this.store.save(parseTemplate(input), updatedBy));
  }
}
