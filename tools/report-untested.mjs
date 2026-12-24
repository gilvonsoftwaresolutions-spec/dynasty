// Says out loud which parts have no tests yet, so CI never hides an empty check.
// It never fails the build: its job is to make "nothing to test yet" visible.
import { appendFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_FILE = /(\.(spec|test|int-spec)\.[cm]?[jt]sx?|_test\.dart)$/;
const SKIP = new Set(['node_modules', 'dist', '.next', '.dart_tool', 'build']);

function hasTests(dir) {
  if (!existsSync(dir)) return false;
  return readdirSync(dir, { withFileTypes: true }).some((entry) =>
    entry.isDirectory()
      ? !SKIP.has(entry.name) && hasTests(join(dir, entry.name))
      : TEST_FILE.test(entry.name),
  );
}

export function findUntested(root) {
  const list = (parent) =>
    existsSync(join(root, parent))
      ? readdirSync(join(root, parent))
          .sort()
          .map((name) => `${parent}/${name}`)
      : [];
  const packages = [...list('modules'), ...list('packages'), 'platform'].filter((dir) =>
    existsSync(join(root, dir, 'package.json')),
  );
  const flutter = list('apps').filter((dir) => existsSync(join(root, dir, 'pubspec.yaml')));
  return {
    unit: packages.filter((dir) => !hasTests(join(root, dir))),
    flutterIntegration: flutter.filter((dir) => !hasTests(join(root, dir, 'integration_test'))),
  };
}

export function describe({ unit, flutterIntegration }) {
  const lines = [];
  if (unit.length) lines.push(`No unit tests yet (${unit.length}): ${unit.join(', ')}`);
  if (flutterIntegration.length)
    lines.push(`No Flutter integration tests yet: ${flutterIntegration.join(', ')}`);
  return lines;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lines = describe(findUntested(resolve(dirname(fileURLToPath(import.meta.url)), '..')));
  if (!lines.length) console.log('Every package has tests.');
  for (const line of lines) {
    console.log(line);
    if (process.env.GITHUB_ACTIONS) console.log(`::notice title=Nothing to test yet::${line}`);
  }
  if (process.env.GITHUB_STEP_SUMMARY && lines.length) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### Nothing to test yet\n\n${lines.map((line) => `- ${line}`).join('\n')}\n`,
    );
  }
}
