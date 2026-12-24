import { z } from 'zod';

const name = (max: number) =>
  z
    .string('must be given once')
    .max(max, 'is too long')
    .regex(/^[a-z][a-z0-9_.]*$/, 'is not a valid name');

const time = z.iso
  .datetime({ offset: true, error: 'must be a time such as 2026-12-24T09:00:00+03:00' })
  .transform((value) => new Date(value));

export const auditSearchSchema = z
  .strictObject({
    actorId: z.uuid('is not a valid user').toLowerCase().optional(),
    action: name(100).optional(),
    entityType: name(100).optional(),
    entityId: z.string('must be given once').min(1, 'is empty').max(200, 'is too long').optional(),
    from: time.optional(),
    to: time.optional(),
    // Checked apart, by PageQueryPipe.
    page: z.unknown().optional(),
    pageSize: z.unknown().optional(),
  })
  .refine(({ from, to }) => !from || !to || from <= to, {
    path: ['to'],
    message: 'is before from',
  });
