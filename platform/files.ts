// Module 22 (task 219): uploaded files on disk, and download links that expire.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { API_PREFIX, DomainError } from '@dm/contracts';
import type { SqlExecutor } from './database.js';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const LINK_SECONDS = 5 * 60;

/** The accepted types, and the bytes each one starts with. */
const SIGNATURES: Record<string, readonly number[]> = {
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'application/pdf': [0x25, 0x50, 0x44, 0x46, 0x2d],
};

export interface StoredFile {
  id: string;
  ownerId: string;
  contentType: string;
  size: number;
  createdAt: string;
}

export interface NewFile {
  id: string;
  ownerId: string;
  contentType: string;
  size: number;
  sha256: string;
}

export interface FileRecords {
  findById(id: string): Promise<StoredFile | undefined>;
  findByContent(ownerId: string, sha256: string): Promise<StoredFile | undefined>;
  /** Returns undefined, and saves nothing, when this owner already has this content. */
  insert(file: NewFile): Promise<StoredFile | undefined>;
}

const COLUMNS = 'id, owner_id, content_type, size_bytes, created_at';

const toFile = (row: Record<string, unknown>): StoredFile => ({
  id: row['id'] as string,
  ownerId: row['owner_id'] as string,
  contentType: row['content_type'] as string,
  size: row['size_bytes'] as number,
  createdAt: (row['created_at'] as Date).toISOString(),
});

export class PgFileRecords implements FileRecords {
  constructor(private readonly db: SqlExecutor) {}

  async findById(id: string): Promise<StoredFile | undefined> {
    const { rows } = await this.db.query(`SELECT ${COLUMNS} FROM files WHERE id = $1`, [id]);
    return rows[0] && toFile(rows[0]);
  }

  async findByContent(ownerId: string, sha256: string): Promise<StoredFile | undefined> {
    const { rows } = await this.db.query(
      `SELECT ${COLUMNS} FROM files WHERE owner_id = $1 AND sha256 = $2`,
      [ownerId, sha256],
    );
    return rows[0] && toFile(rows[0]);
  }

  async insert(file: NewFile): Promise<StoredFile | undefined> {
    const { rows } = await this.db.query(
      `INSERT INTO files (id, owner_id, content_type, size_bytes, sha256)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (owner_id, sha256) DO NOTHING RETURNING ${COLUMNS}`,
      [file.id, file.ownerId, file.contentType, file.size, file.sha256],
    );
    return rows[0] && toFile(rows[0]);
  }
}

const invalid = (problem: string) =>
  new DomainError('VALIDATION_FAILED', 'The request is not valid', { fields: { file: problem } });

/** What the sender says is not trusted: the first bytes must agree with it. */
function checkContent(bytes: Buffer, declaredType: string): void {
  if (bytes.length === 0) throw invalid('is empty');
  if (bytes.length > MAX_FILE_BYTES) throw invalid('is too large');
  const start = Object.hasOwn(SIGNATURES, declaredType) ? SIGNATURES[declaredType] : undefined;
  if (!start) throw invalid('must be a JPEG, PNG or PDF');
  if (!bytes.subarray(0, start.length).equals(Buffer.from(start))) {
    throw invalid('does not match its type');
  }
}

/**
 * The way every module stores and links files. It does not decide who may see a file: check that
 * before calling `signedLink` or `find`.
 */
export class FileStorage {
  constructor(
    private readonly records: FileRecords,
    private readonly directory: string,
    private readonly secret: string,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async save(ownerId: string, bytes: Buffer, declaredType: string): Promise<StoredFile> {
    checkContent(bytes, declaredType);
    const sha256 = createHash('sha256').update(bytes).digest('hex');

    const earlier = await this.records.findByContent(ownerId, sha256);
    if (earlier) return this.restored(earlier, bytes);

    // The bytes first, so a record never points at a file that was not written.
    const id = randomUUID();
    await this.write(id, bytes);
    let saved: StoredFile | undefined;
    try {
      saved = await this.records.insert({
        id,
        ownerId,
        contentType: declaredType,
        size: bytes.length,
        sha256,
      });
    } catch (error) {
      await rm(this.path(id), { force: true });
      throw error;
    }
    if (saved) return saved;
    // The same upload arrived twice at once and the other one was first.
    await rm(this.path(id), { force: true });
    return this.restored((await this.records.findByContent(ownerId, sha256))!, bytes);
  }

  find(id: string): Promise<StoredFile | undefined> {
    return this.records.findById(id);
  }

  /** A link to the bytes that works without signing in, for a short time. */
  signedLink(fileId: string): { url: string; expiresAt: string } {
    const expires = Math.floor(this.now() / 1000) + LINK_SECONDS;
    const signature = this.sign(fileId, expires).toString('base64url');
    return {
      url: `/${API_PREFIX}/files/${fileId}/content?expires=${expires}&signature=${signature}`,
      expiresAt: new Date(expires * 1000).toISOString(),
    };
  }

  /** The bytes behind a signed link. */
  async open(
    fileId: string,
    expires: number,
    signature: string,
  ): Promise<{ file: StoredFile; bytes: Buffer }> {
    const given = Buffer.from(signature, 'base64url');
    const expected = this.sign(fileId, expires);
    const genuine = given.length === expected.length && timingSafeEqual(given, expected);
    if (!genuine || expires * 1000 <= this.now()) {
      throw new DomainError('FORBIDDEN', 'This link is not valid or has expired');
    }
    const file = await this.records.findById(fileId);
    const bytes = file && (await readFile(this.path(fileId)).catch(missingAsUndefined));
    if (!file || !bytes) throw new DomainError('NOT_FOUND', 'Unknown file');
    return { file, bytes };
  }

  private sign(fileId: string, expires: number): Buffer {
    return createHmac('sha256', this.secret).update(`${fileId}.${expires}`).digest();
  }

  /** Writes the bytes again if they have gone missing, for example after a partial restore. */
  private async restored(file: StoredFile, bytes: Buffer): Promise<StoredFile> {
    await access(this.path(file.id)).catch(() => this.write(file.id, bytes));
    return file;
  }

  /** Only ids made here or read from the database reach this, never a caller's file name. */
  private path(id: string): string {
    return join(this.directory, id.slice(0, 2), id);
  }

  /** All or nothing: a half-written file is never seen under its real name. */
  private async write(id: string, bytes: Buffer): Promise<void> {
    const path = this.path(id);
    const part = `${path}.${randomUUID()}.part`;
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    try {
      await writeFile(part, bytes, { mode: 0o600 });
      await rename(part, path);
    } finally {
      await rm(part, { force: true });
    }
  }
}

function missingAsUndefined(error: NodeJS.ErrnoException): undefined {
  if (error.code === 'ENOENT') return undefined;
  throw error;
}
