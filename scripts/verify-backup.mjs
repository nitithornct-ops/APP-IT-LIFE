import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const BUCKETS = ['attachments', 'branding'];

class BackupVerificationError extends Error {}

function check(condition, message) {
  if (!condition) throw new BackupVerificationError(message);
}

async function listFiles(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    check(!entry.isSymbolicLink(), 'Backup contains a symbolic link');
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await listFiles(join(directory, entry.name), relative));
    else {
      check(entry.isFile(), 'Backup contains a non-regular file');
      files.push(relative);
    }
  }
  return files;
}

/** Offline integrity check; a successful database restore still needs an isolated restore drill. */
export async function verifyBackupDirectory(directory) {
  const root = resolve(directory);
  const actualFiles = new Set(await listFiles(root));
  const expectedFiles = new Set(['db-public.sql', 'db-auth.sql', 'manifest.json']);
  for (const name of expectedFiles) {
    check(actualFiles.has(name), 'Backup is missing a database file or storage manifest');
    const info = await lstat(join(root, name));
    check(info.isFile() && info.size > 0, 'Backup contains an empty database file or storage manifest');
  }

  const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
  check(manifest && typeof manifest === 'object' && typeof manifest.generatedAt === 'string'
    && Number.isFinite(Date.parse(manifest.generatedAt)), 'Backup manifest has an invalid timestamp');
  check(manifest.buckets && typeof manifest.buckets === 'object' && !Array.isArray(manifest.buckets)
    && Object.keys(manifest.buckets).length === BUCKETS.length, 'Backup manifest must cover every supported storage bucket');

  let storageFiles = 0;
  let storageBytes = 0;
  for (const bucket of BUCKETS) {
    const inventory = manifest.buckets[bucket];
    check(inventory && Array.isArray(inventory.files) && Number.isSafeInteger(inventory.fileCount)
      && inventory.fileCount === inventory.files.length, 'Backup manifest has an invalid storage file count');
    for (const entry of inventory.files) {
      check(entry && typeof entry.path === 'string' && entry.path.length > 0
        && !/[\\:\u0000-\u001f]/.test(entry.path)
        && entry.path.split('/').every((part) => part && part !== '.' && part !== '..'), 'Backup manifest contains an unsafe storage path');
      check(Number.isSafeInteger(entry.bytes) && entry.bytes >= 0 && typeof entry.sha256 === 'string'
        && /^[a-f0-9]{64}$/.test(entry.sha256), 'Backup manifest has invalid storage integrity metadata');
      const relative = `${bucket}/${entry.path}`;
      check(!expectedFiles.has(relative), 'Backup manifest contains a duplicate storage file');
      expectedFiles.add(relative);
      check(actualFiles.has(relative), 'Backup is missing a storage file');
      const path = join(root, ...relative.split('/'));
      check((await lstat(path)).size === entry.bytes, 'Backup storage file size does not match its manifest');
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(path)) hash.update(chunk);
      check(hash.digest('hex') === entry.sha256, 'Backup storage checksum does not match its manifest');
      storageFiles += 1;
      storageBytes += entry.bytes;
    }
  }
  check(actualFiles.size === expectedFiles.size, 'Backup contains files not listed in its manifest');
  return { databaseFiles: 2, storageFiles, storageBytes, generatedAt: manifest.generatedAt };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new BackupVerificationError('Usage: node scripts/verify-backup.mjs EXTRACTED_BACKUP_DIRECTORY');
    const result = await verifyBackupDirectory(process.argv[2]);
    console.log(`Backup integrity verified: ${result.databaseFiles} database files, ${result.storageFiles} storage files, ${result.storageBytes} storage bytes`);
  } catch (error) {
    console.error(error instanceof BackupVerificationError ? error.message : 'Cannot read backup files or parse the storage manifest');
    process.exitCode = 1;
  }
}
