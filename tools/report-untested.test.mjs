import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { describe, findUntested } from './report-untested.mjs';

function project(files) {
  const root = mkdtempSync(join(tmpdir(), 'untested-'));
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), '{}');
  }
  return root;
}

test('reports a package that has no test file', () => {
  const root = project(['modules/01-a/package.json', 'modules/01-a/tests/.gitkeep']);
  try {
    assert.deepEqual(findUntested(root).unit, ['modules/01-a']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('does not report a package that has a test file', () => {
  const root = project(['modules/01-a/package.json', 'modules/01-a/tests/a.spec.ts']);
  try {
    assert.deepEqual(findUntested(root).unit, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('reports a Flutter app without integration tests', () => {
  const root = project(['apps/customer_app/pubspec.yaml', 'apps/customer_app/test/a_test.dart']);
  try {
    const found = findUntested(root);
    assert.deepEqual(found.flutterIntegration, ['apps/customer_app']);
    assert.match(describe(found).join('\n'), /No Flutter integration tests yet/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
