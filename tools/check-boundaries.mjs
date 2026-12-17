// Fails when an import skips a public index or breaks the "May call" rules.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const toolDir = dirname(fileURLToPath(import.meta.url));
const rules = JSON.parse(readFileSync(join(toolDir, 'boundary-rules.json'), 'utf8'));
const SKIP = new Set(['node_modules', 'dist', '.next']);

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIP.has(entry.name)) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return /\.[cm]?[jt]sx?$/.test(entry.name) ? [path] : [];
  });
}

function packages(root) {
  const inside = (parent) =>
    existsSync(join(root, parent))
      ? readdirSync(join(root, parent)).map((name) => join(parent, name))
      : [];
  return [...inside('modules'), ...inside('packages'), 'platform', 'apps/api', 'apps/worker']
    .map((dir) => join(root, dir))
    .filter((dir) => existsSync(join(dir, 'package.json')));
}

export function check(root) {
  const problems = [];
  for (const dir of packages(root)) {
    const self = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name;
    const isApp = self === '@dm/api' || self === '@dm/worker';
    for (const file of files(dir)) {
      const source = readFileSync(file, 'utf8');
      const imports = ts.preProcessFile(source, true, true).importedFiles;
      for (const { fileName: spec } of imports) {
        const fail = (why) => problems.push(`${relative(root, file)}: "${spec}" ${why}`);
        if (spec.startsWith('.')) {
          const target = resolve(dirname(file), spec);
          const readsContract = target === join(root, 'packages', 'contracts', 'openapi.json');
          if (!target.startsWith(dir + sep) && !readsContract) fail('leaves its own package');
          continue;
        }
        if (!spec.startsWith('@dm/')) continue;
        const [scope, name, ...rest] = spec.split('/');
        const target = `${scope}/${name}`;
        if (rest.length) fail('skips the public index');
        else if (target === self || isApp) continue;
        else if (self === '@dm/contracts') fail('is not allowed: contracts depends on nothing');
        else if (target === '@dm/contracts') continue;
        else if (self === '@dm/platform') fail('is not allowed: the platform calls no module');
        else if (target !== '@dm/platform' && !rules[self]?.includes(target))
          fail(`is not in the "May call" list of ${self}`);
      }
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = check(resolve(toolDir, '..'));
  if (problems.length) {
    console.error(`Import boundary check failed:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log('Import boundary check passed');
}
