import { randomUUID } from 'node:crypto';
import 'reflect-metadata';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { InMemoryIdempotencyStore } from '@dm/contracts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FilesModule, type SignInResolver } from './files.module.js';
import { ProtectionModule } from './protection.js';
import { LINK_SECONDS, MAX_FILE_BYTES, type FileRecords, type StoredFile } from './files.js';
import { applyApiConventions } from './http.js';

const me = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const pdf = Buffer.from('%PDF-1.7 example');

// A stand-in for sign-in: the test header names the caller.
const callers: SignInResolver = {
  resolve: async (req) => {
    const user = (req as { headers: Record<string, string> }).headers['x-test-user'];
    return user ? { userId: user, roles: ['customer'] } : null;
  },
};

// The real records are tested against PostgreSQL in apps/api/test/files.int-spec.ts.
let saved: (StoredFile & { sha256: string })[] = [];
const records: FileRecords = {
  findById: async (id) => saved.find((f) => f.id === id),
  findByContent: async (owner, sha) => saved.find((f) => f.ownerId === owner && f.sha256 === sha),
  insert: async (file) => {
    const made = { ...file, createdAt: '2026-01-01T00:00:00.000Z' };
    saved.push(made);
    return made;
  },
};

// Repeat protection as the API has it (task 46), with the in-memory fake behind it.
const protection = () =>
  ProtectionModule.register({
    databaseUrl: '',
    redisUrl: '',
    store: new InMemoryIdempotencyStore(),
  });

describe('file addresses', () => {
  let app: INestApplication;
  let directory: string;
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dm-files-'));
    app = await NestFactory.create(
      {
        ...FilesModule.register({
          database: records,
          directory,
          signingKey: 'test-example',
          callers,
        }),
        imports: [protection()],
      },
      { logger: false },
    );
    applyApiConventions(app);
    await app.init();
  });
  afterAll(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  beforeEach(() => {
    saved = [];
  });
  afterEach(() => vi.useRealTimers());

  const http = () => request(app.getHttpServer());
  const upload = (bytes: Buffer, contentType: string, user = me) =>
    http()
      .post('/api/v1/files')
      .set('x-test-user', user)
      .set('Idempotency-Key', randomUUID())
      .attach('file', bytes, { filename: '../../a.png', contentType });
  const linkFor = (id: string, user = me) =>
    http().get(`/api/v1/files/${id}/url`).set('x-test-user', user);
  const onDisk = async () =>
    (await readdir(directory, { recursive: true, withFileTypes: true })).filter((e) => e.isFile());

  const uploadAs = (key: string, bytes: Buffer, name = 'a.png') =>
    http()
      .post('/api/v1/files')
      .set('x-test-user', me)
      .set('Idempotency-Key', key)
      .attach('file', bytes, { filename: name, contentType: 'image/png' });

  it('uploads once for one key, comparing the bytes and not the file name', async () => {
    const key = randomUUID();
    const first = await uploadAs(key, png).expect(200);
    const again = await uploadAs(key, png, 'renamed.png').expect(200);
    expect(again.body).toEqual(first.body);
    expect(again.headers['idempotent-replayed']).toBe('true');
    const other = Buffer.concat([png, Buffer.from('more')]);
    const changed = await uploadAs(key, other).expect(409);
    expect(changed.body.error.code).toBe('CONFLICT');
    expect(saved).toHaveLength(1);
  });

  it('asks an upload for a key', async () => {
    await http()
      .post('/api/v1/files')
      .set('x-test-user', me)
      .attach('file', png, 'a.png')
      .expect(400);
    expect(saved).toHaveLength(0);
  });

  it('stores a file and serves it through a link without signing in', async () => {
    const { body } = await upload(png, 'image/png').expect(200);
    expect(body.file).toEqual({
      id: saved[0]!.id,
      contentType: 'image/png',
      size: png.length,
      createdAt: saved[0]!.createdAt,
    });
    const link = await linkFor(body.file.id).expect(200);
    const reply = await http().get(link.body.url).expect(200);
    expect(reply.body).toEqual(png);
    expect(reply.headers['content-type']).toBe('image/png');
    expect(reply.headers['content-disposition']).toBe('inline');
    expect(reply.headers['x-content-type-options']).toBe('nosniff');
  });

  it('sends a PDF as a download', async () => {
    const { body } = await upload(pdf, 'application/pdf').expect(200);
    const link = await linkFor(body.file.id).expect(200);
    const reply = await http().get(link.body.url).expect(200);
    expect(reply.headers['content-disposition']).toBe('attachment');
  });

  it('keeps one copy when the same user sends the same file again', async () => {
    const before = (await onDisk()).length;
    const other1 = Buffer.concat([png, Buffer.from([9])]);
    const first = await upload(other1, 'image/png').expect(200);
    const again = await upload(other1, 'image/png').expect(200);
    expect(again.body).toEqual(first.body);
    expect(saved).toHaveLength(1);
    expect(await onDisk()).toHaveLength(before + 1);
  });

  it.each([
    ['a type that is not accepted', Buffer.from('<html>'), 'text/html'],
    ['a type named like a built-in', png, 'constructor'],
    ['content that does not match its type', Buffer.from('<script>'), 'image/png'],
    ['an empty file', Buffer.alloc(0), 'image/png'],
  ])('refuses %s', async (_name, bytes, contentType) => {
    const reply = await upload(bytes, contentType).expect(400);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    expect(saved).toHaveLength(0);
  });

  it('refuses a file over the size limit', async () => {
    const large = Buffer.alloc(MAX_FILE_BYTES + 1);
    png.copy(large);
    const reply = await upload(large, 'image/png').expect(413);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    expect(saved).toHaveLength(0);
  });

  it('refuses two files, extra fields, another part name or no file', async () => {
    const post = () =>
      http().post('/api/v1/files').set('x-test-user', me).set('Idempotency-Key', randomUUID());
    await post().attach('file', png, 'a.png').attach('file', png, 'b.png').expect(400);
    await post().field('ownerId', other).attach('file', png, 'a.png').expect(400);
    await post().attach('photo', png, 'a.png').expect(400);
    await post().send({ file: 'text' }).expect(400);
    expect(saved).toHaveLength(0);
  });

  it('refuses a caller who is not signed in', async () => {
    await http().post('/api/v1/files').attach('file', png, 'a.png').expect(401);
    await http().get(`/api/v1/files/${me}/url`).expect(401);
    expect(saved).toHaveLength(0);
  });

  it("does not give a link to someone else's file", async () => {
    const { body } = await upload(png, 'image/png').expect(200);
    await linkFor(body.file.id, other).expect(404);
    await linkFor(other).expect(404);
    await linkFor('not-an-id').expect(400);
  });

  it('refuses a changed, moved or expired link', async () => {
    const one = (await upload(png, 'image/png')).body.file.id;
    const two = (await upload(pdf, 'application/pdf')).body.file.id;
    const url: string = (await linkFor(one)).body.url;

    await http().get(url.replace(one, two)).expect(403);
    await http()
      .get(url.replace(/expires=\d+/, 'expires=9999999999'))
      .expect(403);
    await http()
      .get(url.replace(/signature=.*/, 'signature=abc'))
      .expect(403);
    await http().get(`/api/v1/files/${one}/content`).expect(400);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + (LINK_SECONDS + 1) * 1000);
    await http().get(url).expect(403);
  });
});
