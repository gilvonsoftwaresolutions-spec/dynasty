// Fails when a password, key or private file is about to be committed (task 217).
// It reports the file, the line and the kind of problem, and never prints the secret itself.
// To allow a harmless line (for example a test value), end that line with: secret-scan: allow
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The scanner's own test file is skipped because it holds made-up secrets on purpose.
const SKIP_FILES =
  /(^|\/)(pnpm-lock\.yaml|pubspec\.lock|check-secrets\.test\.mjs)$|\.(png|jpe?g|gif|webp|ico|pdf|zip|jar)$/i;
const ENV_FILE = /(^|\/)\.env(\..+)?$/;
const PLACEHOLDER =
  /dynasty_local|example|changeme|change_me|placeholder|your[-_]|x{4,}|<[^>]+>|\$\{|\{\{/i;

const RULES = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['live payment key', /\b(sk|rk)_live_[0-9A-Za-z]{16,}/],
];

// Names that usually hold a secret, with a long value after "=" or ":".
const NAMED_SECRET =
  /\b[A-Za-z0-9_]*(secret|token|passw(or)?d|passkey|api_?key|app_?key|private_?key|consumer_?key)[A-Za-z0-9_]*['"]?\s*[:=]\s*['"]?([A-Za-z0-9+/_=.~-]{16,})['"]?/i;
const URL_PASSWORD = /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:([^\s@/]+)@/i;

/** files: [{ path, text }]. Returns a list of "path:line: kind" lines. */
export function scan(files) {
  const found = [];
  for (const { path, text } of files) {
    if (ENV_FILE.test(path) && !path.endsWith('.env.example')) {
      found.push(`${path}: environment file must not be committed`);
    }
    if (SKIP_FILES.test(path) || text.includes('\0')) continue;
    text.split('\n').forEach((line, index) => {
      if (line.includes('secret-scan: allow')) return;
      const where = `${path}:${index + 1}`;
      for (const [kind, pattern] of RULES) {
        if (pattern.test(line)) found.push(`${where}: ${kind}`);
      }
      const named = NAMED_SECRET.exec(line);
      if (named && !PLACEHOLDER.test(named[3])) found.push(`${where}: secret value in a setting`);
      const url = URL_PASSWORD.exec(line);
      if (url && !PLACEHOLDER.test(url[1])) found.push(`${where}: password inside an address`);
    });
  }
  return found;
}

/** Every file Git tracks, plus new files Git does not ignore. */
export function repositoryFiles(root) {
  const names = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  )
    .split('\0')
    .filter(Boolean);
  return names.flatMap((path) => {
    try {
      if (statSync(join(root, path)).size > 1_000_000) return [];
      return [{ path, text: readFileSync(join(root, path), 'utf8') }];
    } catch {
      return []; // removed or unreadable: nothing to scan
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const problems = scan(repositoryFiles(root));
  if (problems.length) {
    console.error(`Secret check failed:\n  ${problems.join('\n  ')}`);
    console.error('Move the value to your .env file or the server settings.');
    process.exit(1);
  }
  console.log('Secret check passed');
}
