import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { verifyBackupDirectory } from './verify-backup.mjs';

async function fixture(t) {
  const parent = resolve(tmpdir());
  const directory = await mkdtemp(join(parent, 'life-restore-check-'));
  t.after(async () => {
    assert.equal(dirname(resolve(directory)), parent);
    await rm(directory, { recursive: true, force: true });
  });
  await mkdir(join(directory, 'attachments', 'example'), { recursive: true });
  const content = Buffer.from('synthetic attachment');
  await writeFile(join(directory, 'db-public.sql'), '-- synthetic public database');
  await writeFile(join(directory, 'db-auth.sql'), '-- synthetic authentication database');
  await writeFile(join(directory, 'attachments', 'example', 'note.txt'), content);
  const manifest = {
    generatedAt: '2026-11-23T00:00:00Z',
    buckets: {
      attachments: { fileCount: 1, files: [{ path: 'example/note.txt', bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') }] },
      branding: { fileCount: 0, files: [] },
    },
  };
  await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest));
  return { directory, manifest };
}

test('restore integrity check covers both database files and every storage checksum', async (t) => {
  const { directory } = await fixture(t);
  assert.deepEqual(await verifyBackupDirectory(directory), {
    databaseFiles: 2, storageFiles: 1, storageBytes: 20, generatedAt: '2026-11-23T00:00:00Z',
  });
});

test('restore integrity check rejects same-size corrupted storage content', async (t) => {
  const { directory } = await fixture(t);
  const path = join(directory, 'attachments', 'example', 'note.txt');
  const bytes = await readFile(path);
  bytes[0] ^= 1;
  await writeFile(path, bytes);
  await assert.rejects(verifyBackupDirectory(directory), /checksum/);
});

test('restore integrity check rejects missing authentication data and unexpected files', async (t) => {
  const { directory } = await fixture(t);
  await writeFile(join(directory, 'db-auth.sql'), '');
  await assert.rejects(verifyBackupDirectory(directory), /empty database file/);
  await writeFile(join(directory, 'db-auth.sql'), '-- restored fixture');
  await writeFile(join(directory, 'unexpected.txt'), 'unlisted');
  await assert.rejects(verifyBackupDirectory(directory), /not listed/);
});

test('restore integrity check rejects a missing storage object', async (t) => {
  const { directory, manifest } = await fixture(t);
  manifest.buckets.attachments.files[0].path = 'missing.txt';
  await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest));
  await assert.rejects(verifyBackupDirectory(directory), /missing a storage file/);
});

test('restore integrity check rejects traversal and duplicate manifest entries', async (t) => {
  const { directory, manifest } = await fixture(t);
  const entry = manifest.buckets.attachments.files[0];
  entry.path = '../db-public.sql';
  await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest));
  await assert.rejects(verifyBackupDirectory(directory), /unsafe storage path/);
  entry.path = 'example/note.txt';
  manifest.buckets.attachments.files.push({ ...entry });
  manifest.buckets.attachments.fileCount = 2;
  await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest));
  await assert.rejects(verifyBackupDirectory(directory), /duplicate storage file/);
});
