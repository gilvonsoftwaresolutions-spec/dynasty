// Task 46: every address that creates something uses the shared Idempotency port.
// A new @Post or @Put must either be @Idempotent() or be listed below with the reason.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/** Creates nothing a repeat could double, or answers with secrets that must not be stored. */
const NOT_CREATES = {
  'POST auth/login': 'answers with tokens',
  'POST auth/mfa/enrol': 'answers with secrets; the same session gets the same ones',
  'POST auth/mfa/verify': 'a session passes once; a code works once',
  'POST auth/refresh': 'answers with tokens; a token works once',
  'POST auth/logout': 'ends a session',
  'POST auth/password/forgot': 'sends a code; a resend wait stops a double press',
  'POST auth/password/reset': 'a code works once',
  'POST auth/password/change': 'changes a password',
  'POST auth/email/verify-request': 'sends a code; a resend wait stops a double press',
  'POST auth/email/verify': 'a code works once',
  'POST auth/phone/otp': 'sends a code; a resend wait stops a double press',
  'POST auth/phone/verify': 'a code works once',
  'POST admin/requests/:id/resolve': 'changes a status, once',
  'POST admin/users/:id/suspend': 'changes a status, once',
  'POST admin/users/:id/reactivate': 'changes a status, once',
  'POST me/deactivate': 'changes a status, once; it also ends the sign-in',
  'PUT admin/notification-templates': 'replaces the one template for its key',
  'PUT me/devices': 'one row for each session and token; sending it again changes nothing',
};

function sources(folder) {
  return readdirSync(root + folder, { withFileTypes: true }).flatMap((entry) => {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) {
      return ['node_modules', 'dist', 'tests', 'test'].includes(entry.name) ? [] : sources(path);
    }
    return /(?<!\.(spec|int-spec|d))\.ts$/.test(entry.name) ? [path] : [];
  });
}

/** One entry for each write address. Methods are separated by a blank line. */
function writeAddresses() {
  return ['modules', 'platform', 'apps/api/src'].flatMap(sources).flatMap((file) => {
    let controller = '';
    return readFileSync(root + file, 'utf8')
      .split(/\r?\n\s*\n/)
      .flatMap((block) => {
        controller = /^@Controller\('([^']*)'\)/m.exec(block)?.[1] ?? controller;
        const route = /^\s*@(Post|Put)\((?:'([^']*)')?\)/m.exec(block);
        if (!route) return [];
        const path = [controller, route[2]].filter(Boolean).join('/');
        const name = `${route[1].toUpperCase()} ${path}`;
        return [{ name, file, idempotent: /^\s*@Idempotent\(/m.test(block) }];
      });
  });
}

const found = writeAddresses();
const protectedNames = found.filter((a) => a.idempotent).map((a) => a.name);

test('every create address is @Idempotent()', () => {
  const missing = found.filter((a) => !a.idempotent && !Object.hasOwn(NOT_CREATES, a.name));
  assert.deepEqual(missing, []);
  assert.deepEqual(protectedNames.toSorted(), [
    'POST admin/staff',
    'POST auth/register',
    'POST files',
    'POST requests',
  ]);
});

test('the list of exceptions has no old entries', () => {
  const names = found.map((a) => a.name);
  assert.deepEqual(
    Object.keys(NOT_CREATES).filter((name) => !names.includes(name)),
    [],
  );
});

test('the contract says which addresses need a key', () => {
  const { paths } = JSON.parse(readFileSync(`${root}packages/contracts/openapi.json`, 'utf8'));
  const marked = Object.entries(paths).flatMap(([path, item]) =>
    Object.entries(item)
      .filter(([, operation]) => operation['x-idempotency-key'])
      .map(([method]) => `${method.toUpperCase()} ${path.replace('/api/v1/', '')}`),
  );
  assert.deepEqual(marked.toSorted(), protectedNames.toSorted());
});
