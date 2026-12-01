import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertEncryptedBackupFile, backupKey, decryptBackup, encryptBackup } from './backup-archive.mjs';

test('encrypted backup can be restored with the saved key', () => {
  const key = backupKey(randomBytes(32).toString('base64'));
  const original = Buffer.from('database and storage archive');
  const encrypted = encryptBackup(original, key);
  assert.ok(!encrypted.includes(original));
  assert.deepEqual(decryptBackup(encrypted, key), original);
});

test('backup rejects corruption, wrong keys, and invalid key lengths', () => {
  const key = randomBytes(32);
  const encrypted = encryptBackup(Buffer.from('archive'), key);
  assert.throws(() => decryptBackup(encrypted, randomBytes(32)));
  encrypted[encrypted.length - 1] ^= 1;
  assert.throws(() => decryptBackup(encrypted, key));
  assert.throws(() => backupKey('short'));
});

test('upload guard rejects plaintext even if it is renamed to .enc', async (t) => {
  const parent = resolve(tmpdir());
  const directory = await mkdtemp(join(parent, 'life-backup-'));
  t.after(async () => {
    assert.equal(dirname(resolve(directory)), parent);
    await rm(directory, { recursive: true, force: true });
  });
  const archive = join(directory, 'backup.tar.gz.enc');
  await writeFile(archive, Buffer.from('plaintext database and authentication records'.repeat(2)));
  await assert.rejects(assertEncryptedBackupFile(archive), /Invalid encrypted backup header/);
  const upload = spawnSync(process.execPath, [fileURLToPath(new URL('./backup-to-drive.mjs', import.meta.url))], {
    env: { BACKUP_ARCHIVE: archive }, encoding: 'utf8',
  });
  assert.equal(upload.status, 1);
  assert.match(upload.stderr, /Invalid encrypted backup header/);
  await assert.rejects(assertEncryptedBackupFile(join(directory, 'backup.tar.gz')), /Only encrypted/);
  await writeFile(archive, encryptBackup(Buffer.from('archive'), randomBytes(32)));
  await assert.doesNotReject(assertEncryptedBackupFile(archive));
});
