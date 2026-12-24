import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { check } from './check-boundaries.mjs';

function problemsFor(code) {
  const root = mkdtempSync(join(tmpdir(), 'boundaries-'));
  const dir = join(root, 'modules', '01-identity-access');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{"name":"@dm/m01-identity-access"}');
  writeFileSync(join(dir, 'index.ts'), code);
  try {
    return check(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('allows a permitted import', () => {
  assert.equal(problemsFor("import '@dm/m21-reporting-audit';").length, 0);
});

for (const [name, code] of [
  ['a module outside "May call"', "import '@dm/m12-payments-daraja';"],
  ['a deep import', "import '@dm/m21-reporting-audit/domain/x';"],
  ['a relative path into another module', "export * from '../21-reporting-audit/index.js';"],
  ['a forbidden dynamic import', "await import('@dm/m12-payments-daraja');"],
]) {
  test(`rejects ${name}`, () => {
    assert.equal(problemsFor(code).length, 1);
  });
}
