// The safety rules of the deployment scripts (task 321), run with a stand-in for Docker.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The scripts run on Linux (CI and the servers), not in Windows PowerShell.
const skip = process.platform === 'win32' ? 'needs Linux or macOS' : false;
const deploy = fileURLToPath(new URL('../deploy/', import.meta.url));
const run = (script, args, env = {}) =>
  spawnSync('bash', [join(deploy, script), ...args], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...env },
  });

test('build and deploy refuse a wrong environment or tag', { skip }, () => {
  const env = { IMAGE_PREFIX: 'ghcr.io/a/b', API_DOMAIN: 'api.x.test', DEPLOY_HOST: 'x.test' };
  for (const script of ['build.sh', 'deploy.sh']) {
    assert.match(run(script, ['prod', 'v1.0.0'], env).stderr, /staging or production/);
    for (const tag of ['latest', '1.0.0', 'v1', 'v1.0.0;rm -rf /', "v1.0.0'"]) {
      assert.match(run(script, ['staging', tag], env).stderr, /Tag must look like/);
    }
  }
});

test('an image address with shell characters is refused', { skip }, () => {
  const result = run('deploy.sh', ['staging', 'v1.0.0'], {
    IMAGE_PREFIX: "a.io/b';id;'",
    DEPLOY_HOST: 'x.test',
  });
  assert.match(result.stderr, /IMAGE_PREFIX/);
});

/** A pretend server: a settings file, release folders and a fake `docker` and `flock`. */
function server(appEnv = 'staging') {
  const root = mkdtempSync(join(tmpdir(), 'dm-deploy-'));
  writeFileSync(join(root, '.env'), `APP_ENV=${appEnv}\n`);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  // BAD_TAG starts but its containers keep restarting. BAD_MIGRATION fails the database update.
  const docker = `#!/usr/bin/env bash
echo "$TAG $*" >>"$FAKE_LOG"
if [[ "$1" == inspect ]]; then
  if [[ "$4" == id-"$BAD_TAG" ]]; then echo "restarting 3"; else echo "running 0"; fi
elif [[ " $* " == *" ps --quiet "* ]]; then
  echo "id-$TAG"
elif [[ " $* " == *" run --rm -T migrate "* && "$TAG" == "$BAD_MIGRATION" ]]; then
  exit 1
fi
`;
  for (const [name, text] of [
    ['docker', docker],
    ['flock', '#!/bin/sh\nexit ${FLOCK_EXIT:-0}\n'],
  ]) {
    writeFileSync(join(bin, name), text);
    chmodSync(join(bin, name), 0o755);
  }
  const log = join(root, 'docker.log');
  writeFileSync(log, '');
  const release = (tag, args = ['staging', tag, 'ghcr.io/a/b'], env = {}) => {
    const dir = join(root, 'releases', tag);
    mkdirSync(dir, { recursive: true });
    const files = ['remote.sh', 'lib.sh', 'compose.yml'];
    for (const file of [...files, 'backup.sh', 'restore.sh', 'backup-lib.sh']) {
      cpSync(join(deploy, file), join(dir, file));
    }
    return spawnSync('bash', [join(dir, 'remote.sh'), ...args], {
      encoding: 'utf8',
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        DEPLOY_ROOT: root,
        SETTLE_SECONDS: '0',
        FAKE_LOG: log,
        ...env,
      },
    });
  };
  const current = () => readFileSync(join(root, 'current'), 'utf8').split(' ')[0];
  return { root, release, current, log: () => readFileSync(log, 'utf8') };
}

test('a good release updates the database before the new version starts', { skip }, () => {
  const s = server();
  const result = s.release('v1.0.0');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(s.current(), 'v1.0.0');
  const log = s.log();
  assert.ok(log.indexOf('run --rm -T migrate') < log.indexOf('--remove-orphans'));
  assert.doesNotMatch(log, /db\/cli\.mjs (reset|seed)/);
  for (const file of ['backup.sh', 'restore.sh', 'backup-lib.sh', 'lib.sh']) {
    assert.ok(existsSync(join(s.root, 'bin', file)), `${file} is installed for the backup timer`);
  }
});

test('a staging release is refused on the production server', { skip }, () => {
  const s = server('production');
  const result = s.release('v1.0.0');
  assert.match(result.stderr, /not the staging server/);
  assert.equal(s.log(), '');
});

test('two deployments cannot run at the same time', { skip }, () => {
  const s = server();
  const result = s.release('v1.0.0', undefined, { FLOCK_EXIT: '1' });
  assert.match(result.stderr, /Another deployment/);
  assert.equal(s.log(), '');
});

test('a failed database update does not replace the running version', { skip }, () => {
  const s = server();
  s.release('v1.0.0');
  const result = s.release('v1.1.0', undefined, { BAD_MIGRATION: 'v1.1.0' });
  assert.match(result.stderr, /running version was not replaced/);
  assert.equal(s.current(), 'v1.0.0');
  assert.doesNotMatch(s.log(), /^v1\.1\.0 .*--remove-orphans/m);
});

test('a version that keeps restarting is replaced by the previous one', { skip }, () => {
  const s = server();
  s.release('v1.0.0');
  const result = s.release('v1.1.0', undefined, { BAD_TAG: 'v1.1.0' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /v1\.0\.0 is running again/);
  assert.equal(s.current(), 'v1.0.0');
  const starts = s
    .log()
    .split('\n')
    .filter((line) => line.includes('--remove-orphans'));
  assert.match(starts.at(-1), /^v1\.0\.0 /);
});
