import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { load } from 'js-yaml';

const workflow = load(await readFile(new URL('../.github/workflows/maintenance.yml', import.meta.url), 'utf8'));
const steps = workflow.jobs.backup.steps;
const step = (name) => {
  const found = steps.find((entry) => entry.name === name);
  assert.ok(found, `Missing backup step: ${name}`);
  return found;
};

test('backup can only be started manually', () => {
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
});

test('every remote backup destination receives the encrypted archive', () => {
  const packaging = step('Package and verify encrypted backup').run;
  assert.match(packaging, /ARCHIVE="\$PLAIN_ARCHIVE\.enc"/);
  assert.match(packaging, /backup-archive\.mjs encrypt "\$PLAIN_ARCHIVE" "\$ARCHIVE"/);
  assert.equal(step('Store encrypted recovery archive').with.path, '${{ env.ARCHIVE }}');
  const upload = step('Upload to Cloudflare R2 when enabled').run;
  assert.match(upload, /object put "\$R2_BUCKET\/\$ARCHIVE"/);
  assert.match(upload, /--file "\$ARCHIVE" --content-type application\/octet-stream/);
  assert.equal(step('Copy the archive to Google Drive').env.BACKUP_ARCHIVE, '${{ env.ARCHIVE }}');
  const readback = step('Verify the uploaded archive can be read back').run;
  assert.match(readback, /cmp "\$ARCHIVE" r2-verify\.tar\.gz\.enc/);
  assert.match(readback, /backup-archive\.mjs decrypt r2-verify\.tar\.gz\.enc r2-verify\.tar\.gz/);
});

test('backup verifies all storage files before packaging and uploading', () => {
  const verification = steps.indexOf(step('Verify database files and every storage checksum'));
  assert.ok(verification > steps.indexOf(step('Download storage files')));
  assert.ok(verification < steps.indexOf(step('Package and verify encrypted backup')));
  assert.match(steps[verification].run, /verify-backup\.mjs "backup\/\$STAMP"/);
});
