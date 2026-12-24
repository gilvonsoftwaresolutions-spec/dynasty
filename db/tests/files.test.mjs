// The file rules. No database needed.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MigrationError, readMigrations } from '../migrations.mjs';

const made = [];
after(() => made.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

function folderWith(files) {
  const folder = mkdtempSync(join(tmpdir(), 'dm-files-'));
  made.push(folder);
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(folder, name), sql);
  return folder;
}
const pair = (name, up = 'SELECT 1;', down = 'SELECT 1;') => ({
  [`${name}.sql`]: up,
  [`${name}.down.sql`]: down,
});

function refuses(files, expected) {
  assert.throws(
    () => readMigrations(folderWith(files)),
    (error) => error instanceof MigrationError && expected.test(error.message),
  );
}

test('the real migrations follow the file rules', () => {
  const folder = fileURLToPath(new URL('../migrations', import.meta.url));
  assert.ok(readMigrations(folder).length >= 3);
});

test('Windows line endings give the same checksum', () => {
  const [unix] = readMigrations(folderWith(pair('0001_a', 'SELECT 1;\nSELECT 2;')));
  const [windows] = readMigrations(folderWith(pair('0001_a', 'SELECT 1;\r\nSELECT 2;')));
  assert.equal(unix.checksum, windows.checksum);
});

test('words inside comments, text and function bodies are allowed', () => {
  const up = `-- begin; commit;
    INSERT INTO t VALUES ('x; commit');
    CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RETURN NEW;
    END;
    $$;
    CREATE TABLE u (a int REFERENCES t ON DELETE CASCADE);`;
  assert.equal(readMigrations(folderWith(pair('0001_a', up))).length, 1);
});

test('refuses broken files', () => {
  refuses({ '0001_a.sql': 'SELECT 1;' }, /0001_a\.down\.sql is missing/);
  refuses({ '0001_a.down.sql': 'SELECT 1;' }, /no migration that it undoes/);
  refuses(pair('1_a'), /NNNN_lower_case_words/);
  refuses(pair('0000_a'), /starting from 0001/);
  refuses(pair('0001_Add-Table'), /NNNN_lower_case_words/);
  refuses({ 'notes.txt': 'x' }, /notes\.txt/);
  refuses({ ...pair('0001_a'), ...pair('0001_b') }, /used twice/);
  refuses(pair('0001_a', 'SELECT 1;', '-- nothing\n'), /down\.sql: has no SQL statement/);
  refuses(pair('0001_a', 'BEGIN; SELECT 1; COMMIT;'), /remove BEGIN/);
  refuses(pair('0001_a', 'SELECT 1; commit;'), /remove BEGIN/);
  refuses(pair('0001_a', 'CREATE INDEX CONCURRENTLY t_a ON t (a);'), /CONCURRENTLY/);
});
