// Backup and restore scripts (task 327). Real bash, tar, gpg and checksums; stand-ins for Docker,
// rclone and curl. The real PostgreSQL round trip is deploy/rehearse-restore.sh.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const skip =
  process.platform === 'win32' || spawnSync('gpg', ['--version']).status !== 0
    ? 'needs Linux or macOS with gpg'
    : false;
const deploy = fileURLToPath(new URL('../deploy/', import.meta.url));

const FAKES = {
  docker: `#!/usr/bin/env bash
echo "$*" >>"$FAKE_LOG"
args=" $* "
case "$args" in
  *" run --rm --no-deps -T files "*)
    while [[ $1 != files ]]; do shift; done
    shift
    command=()
    for a in "$@"; do [[ $a == /files ]] && a=$FAKE_FILES; command+=("$a"); done
    exec "\${command[@]}" ;;
  *" pg_dump "*) [[ -z "\${FAIL_DUMP:-}" ]] || exit 1; echo "the database" ;;
  *" pg_restore --list "*) cat >/dev/null ;;
  *" pg_restore "*) cat >"$FAKE_LOG.restored"; [[ -z "\${FAIL_RESTORE:-}" ]] ;;
  *"FROM schema_migrations"*) echo 0001_enable_postgis.sql ;;
  *" ps --status running "*) [[ $args != *" api " ]] || echo id-api ;;
  *" psql "*) [[ $args == *" -c "* ]] || cat >>"$FAKE_LOG.sql" ;;
esac
`,
  rclone: `#!/usr/bin/env bash
echo "rclone $*" >>"$FAKE_LOG"
[[ -z "\${FAIL_UPLOAD:-}" ]] || exit 1
if [[ $1 == copyto ]]; then mkdir -p "$(dirname "$3")" && cp "$2" "$3"; fi
`,
  curl: `#!/usr/bin/env bash
echo "curl $*" >>"$FAKE_LOG"
`,
};

let gnupg;
let publicKey;
before(() => {
  if (skip) return;
  gnupg = mkdtempSync(join(tmpdir(), 'dm-gpg-'));
  const gpg = (...args) => {
    const result = spawnSync('gpg', ['--homedir', gnupg, '--batch', ...args], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const user = 'test@example.invalid';
  gpg('--passphrase', '', '--quick-generate-key', user, 'rsa3072', 'encr', 'never');
  publicKey = gpg('--armor', '--export', user);
});

/** A pretend server with a deployed release and two uploaded files. */
function server({ appEnv = 'staging', remote = true, key = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dm-backup-'));
  const [bin, files, offsite] = ['bin-fake', 'volume', 'offsite'].map((d) => join(root, d));
  for (const dir of [bin, files, offsite, join(files, 'proof'), join(root, 'releases/v1.0.0')]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(join(files, 'proof/photo.bin'), Buffer.from([0, 1, 2, 255]));
  writeFileSync(join(files, 'name with space.txt'), 'kept');
  cpSync(join(deploy, 'compose.yml'), join(root, 'releases/v1.0.0/compose.yml'));
  writeFileSync(join(root, 'current'), 'v1.0.0 ghcr.io/a/b\n');
  writeFileSync(
    join(root, '.env'),
    `APP_ENV=${appEnv}\nBACKUP_REMOTE=${remote ? offsite : ''}\nBACKUP_KEEP_DAYS=14\n` +
      'ALERT_WEBHOOK_URL=https://alerts.invalid/x\n',
  );
  if (key) writeFileSync(join(root, 'backup-public-key.asc'), publicKey);
  for (const [name, text] of Object.entries(FAKES)) {
    writeFileSync(join(bin, name), text);
    chmodSync(join(bin, name), 0o755);
  }
  const log = join(root, 'calls.log');
  writeFileSync(log, '');
  const run = (script, args = [], env = {}) =>
    spawnSync('bash', [join(deploy, script), ...args], {
      encoding: 'utf8',
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        DEPLOY_ROOT: root,
        FAKE_LOG: log,
        FAKE_FILES: files,
        ...env,
      },
    });
  const saved = () => {
    const dir = join(root, 'backups');
    return existsSync(dir) ? readdirSync(dir).filter((n) => n.startsWith('dynasty-')) : [];
  };
  const decrypted = () => {
    const out = join(root, 'plain.tar');
    const result = spawnSync('gpg', [
      ...['--homedir', gnupg, '--batch', '--yes', '--output', out],
      ...['--decrypt', join(offsite, saved()[0])],
    ]);
    assert.equal(result.status, 0, String(result.stderr));
    return out;
  };
  return { root, files, offsite, run, saved, decrypted, log: () => readFileSync(log, 'utf8') };
}

const restoreArgs = (file, env = 'staging') => [file, '--replace-data', env];

test('a backup is encrypted, copied off the server and leaves no plain copy', { skip }, () => {
  const s = server();
  const result = s.run('backup.sh');
  assert.equal(result.status, 0, result.stderr);
  const [name] = s.saved();
  assert.match(name, /^dynasty-staging-\d{8}T\d{6}Z\.tar\.gpg$/);
  assert.deepEqual(readdirSync(s.offsite), [name]);
  assert.deepEqual(readdirSync(join(s.root, 'backups')).sort(), [name, 'last-success']);
  assert.doesNotMatch(readFileSync(join(s.offsite, name), 'latin1'), /the database|kept/);
  assert.doesNotMatch(s.log(), /curl/);
});

test('restore brings back the same files and swaps the database', { skip }, () => {
  const s = server();
  s.run('backup.sh');
  const file = s.decrypted();
  writeFileSync(join(s.files, 'name with space.txt'), 'damaged');
  writeFileSync(join(s.files, 'added-later'), 'x');
  const result = s.run('restore.sh', restoreArgs(file));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(s.files, 'name with space.txt'), 'utf8'), 'kept');
  assert.deepEqual([...readFileSync(join(s.files, 'proof/photo.bin'))], [0, 1, 2, 255]);
  assert.equal(existsSync(join(s.files, 'added-later')), false);
  assert.equal(readFileSync(join(s.root, 'calls.log.restored'), 'utf8'), 'the database\n');
  assert.match(readFileSync(join(s.root, 'calls.log.sql'), 'utf8'), /dynasty_restore RENAME TO/);
  const kept = readdirSync(join(s.root, 'backups')).filter((n) => n.startsWith('before-restore-'));
  assert.equal(kept.length, 1);
  const log = s.log();
  // Only what was running is started again, after the newer migrations.
  assert.match(log, / stop api\n/);
  assert.ok(log.indexOf('run --rm -T migrate') < log.indexOf('up --detach --wait --wait-timeout'));
});

test('a restore that cannot load the database changes nothing', { skip }, () => {
  const s = server();
  s.run('backup.sh');
  const file = s.decrypted();
  writeFileSync(join(s.files, 'name with space.txt'), 'current');
  const result = s.run('restore.sh', restoreArgs(file), { FAIL_RESTORE: '1' });
  assert.match(result.stderr, /current data is unchanged/);
  assert.equal(readFileSync(join(s.files, 'name with space.txt'), 'utf8'), 'current');
  assert.doesNotMatch(s.log(), / stop |FLUSHALL/);
});

test('restore refuses a wrong confirmation and an encrypted or damaged file', { skip }, () => {
  const s = server();
  s.run('backup.sh');
  const file = s.decrypted();
  const calls = s.log();
  assert.match(s.run('restore.sh', restoreArgs(file, 'production')).stderr, /Nothing was changed/);
  const encrypted = join(s.offsite, s.saved()[0]);
  assert.match(s.run('restore.sh', restoreArgs(encrypted)).stderr, /Decrypt it first/);
  const bytes = readFileSync(file);
  bytes[bytes.indexOf('the database')] ^= 1;
  writeFileSync(file, bytes);
  assert.match(s.run('restore.sh', restoreArgs(file)).stderr, /damaged/);
  assert.equal(s.log(), calls);
});

test('a staging backup cannot replace production data', { skip }, () => {
  const s = server();
  s.run('backup.sh');
  const file = s.decrypted();
  const production = server({ appEnv: 'production' });
  const result = production.run('restore.sh', restoreArgs(file, 'production'));
  assert.match(result.stderr, /must not replace production/);
  assert.equal(production.log(), '');
});

test('a failed backup saves nothing, keeps older ones and sends an alert', { skip }, () => {
  const s = server();
  const old = join(s.root, 'backups/dynasty-staging-20200101T000000Z.tar.gpg');
  mkdirSync(join(s.root, 'backups'));
  writeFileSync(old, 'old');
  utimesSync(old, new Date(2020, 0, 1), new Date(2020, 0, 1));
  for (const failure of ['FAIL_DUMP', 'FAIL_UPLOAD']) {
    const result = s.run('backup.sh', [], { [failure]: '1' });
    assert.notEqual(result.status, 0);
    assert.ok(existsSync(old), failure);
    assert.equal(existsSync(join(s.root, 'backups/last-success')), false);
  }
  assert.match(s.log(), /curl .*backup: The backup FAILED/);
});

test('old backups are removed only after a new one succeeds', { skip }, () => {
  const s = server();
  mkdirSync(join(s.root, 'backups'));
  const [old, recent] = ['old', 'recent'].map((n) =>
    join(s.root, `backups/dynasty-staging-${n}.tar.gpg`),
  );
  writeFileSync(old, 'x');
  writeFileSync(recent, 'x');
  utimesSync(old, new Date(2020, 0, 1), new Date(2020, 0, 1));
  assert.equal(s.run('backup.sh').status, 0);
  assert.equal(existsSync(old), false);
  assert.ok(existsSync(recent));
  assert.match(s.log(), /rclone delete --min-age 14d --include dynasty-staging-\*/);
});

test('nothing leaves unencrypted, and production needs an outside copy', { skip }, () => {
  const noKey = server({ key: false });
  assert.match(noKey.run('backup.sh').stderr, /never leave the server unencrypted/);
  assert.deepEqual(readdirSync(noKey.offsite), []);

  const production = server({ appEnv: 'production', remote: false });
  const result = production.run('backup.sh');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /must be copied off the server/);
  assert.equal(production.saved().length, 1); // the local copy is still made

  assert.equal(server({ remote: false }).run('backup.sh').status, 0); // staging only warns
});
