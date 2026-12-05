import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const BACKUP_SCRIPT = path.join(REPO_ROOT, 'infra/scripts/backup-mongo.sh');
const RESTORE_SCRIPT = path.join(REPO_ROOT, 'infra/scripts/restore-mongo.sh');

describe('Encrypted mongodump --oplog backup & restore scripts', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsdukan-backup-test-'));

  afterAll(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('passes bash syntax validation and enforces --oplog / --oplogReplay flags', () => {
    execFileSync('bash', ['-n', BACKUP_SCRIPT]);
    execFileSync('bash', ['-n', RESTORE_SCRIPT]);

    const backupSrc = fs.readFileSync(BACKUP_SCRIPT, 'utf8');
    const restoreSrc = fs.readFileSync(RESTORE_SCRIPT, 'utf8');
    expect(backupSrc).toContain('--oplog');
    expect(backupSrc).toContain('-pass env:BACKUP_ENCRYPTION_KEY');
    expect(restoreSrc).toContain('--oplogReplay');
    expect(restoreSrc).toContain('--confirm-restore');
  });

  it('completes encrypted round-trip, blocks restore without --confirm-restore, and rejects tampered ciphertext', () => {
    const binDir = path.join(tempRoot, 'bin');
    const backupDir = path.join(tempRoot, 'backups');
    const restoredFile = path.join(tempRoot, 'restored-payload.bin');
    const restoreArgsLog = path.join(tempRoot, 'restore-args.log');
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });

    const payloadText = 'DSDUKAN_OPLOG_ARCHIVE_PAYLOAD_2026_VERIFIED';

    // Shim mongodump to verify --oplog and emit deterministic payload
    const mongodumpShim = path.join(binDir, 'mongodump');
    fs.writeFileSync(
      mongodumpShim,
      `#!/usr/bin/env bash
set -euo pipefail
echo "$*" | grep -q -- "--oplog"
printf '%s' "${payloadText}"
`,
      { mode: 0o755 },
    );

    // Shim mongorestore to verify --oplogReplay and capture decrypted stream
    const mongorestoreShim = path.join(binDir, 'mongorestore');
    fs.writeFileSync(
      mongorestoreShim,
      `#!/usr/bin/env bash
set -euo pipefail
echo "$*" >> "${restoreArgsLog}"
echo "$*" | grep -q -- "--oplogReplay"
cat > "${restoredFile}"
`,
      { mode: 0o755 },
    );

    const env = {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH ?? ''}`,
      MONGODB_URI: 'mongodb://127.0.0.1:27017/dsdukan?replicaSet=rs0',
      BACKUP_ENCRYPTION_KEY: 'test-backup-passphrase-32-chars-min',
    };

    const backupRun = spawnSync('bash', [BACKUP_SCRIPT, '--backup-dir', backupDir], {
      env,
      encoding: 'utf8',
    });
    expect(backupRun.status, backupRun.stderr).toBe(0);
    const encFile = backupRun.stdout.trim();
    expect(fs.existsSync(encFile)).toBe(true);
    expect(fs.existsSync(`${encFile}.sha256`)).toBe(true);
    expect(fs.readFileSync(encFile, 'utf8')).not.toContain(payloadText);

    // 1. Missing --confirm-restore MUST abort without calling mongorestore
    const noConfirm = spawnSync('bash', [RESTORE_SCRIPT, '--file', encFile], {
      env,
      encoding: 'utf8',
    });
    expect(noConfirm.status).not.toBe(0);
    expect(fs.existsSync(restoreArgsLog)).toBe(false);

    // 2. Valid restore with --confirm-restore decrypts exact payload and calls mongorestore --oplogReplay
    const validRestore = spawnSync(
      'bash',
      [RESTORE_SCRIPT, '--file', encFile, '--confirm-restore'],
      { env, encoding: 'utf8' },
    );
    expect(validRestore.status, validRestore.stderr).toBe(0);
    expect(fs.readFileSync(restoredFile, 'utf8')).toBe(payloadText);
    expect(fs.readFileSync(restoreArgsLog, 'utf8')).toContain('--oplogReplay');

    // 3. Tampering 1 byte of ciphertext MUST fail SHA-256 check before invoking mongorestore
    fs.unlinkSync(restoreArgsLog);
    const bytes = fs.readFileSync(encFile);
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xff;
    fs.writeFileSync(encFile, bytes);

    const tamperedRestore = spawnSync(
      'bash',
      [RESTORE_SCRIPT, '--file', encFile, '--confirm-restore'],
      { env, encoding: 'utf8' },
    );
    expect(tamperedRestore.status).not.toBe(0);
    expect(tamperedRestore.stderr).toMatch(/SHA-256 checksum verification failed/i);
    expect(fs.existsSync(restoreArgsLog)).toBe(false);
  });
});
