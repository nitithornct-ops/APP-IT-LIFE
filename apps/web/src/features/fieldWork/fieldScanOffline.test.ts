import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LocalFieldScanItem } from './fieldScanOffline';

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

function item(clientRef: string): LocalFieldScanItem {
  return { clientRef, campaignId: 'campaign', assetId: null, assetCode: clientRef, assetName: clientRef,
    assetType: null, serialNumber: null, expectedLocation: '', actualLocation: '', expectedCustodianEmployeeId: null,
    expectedCustodianName: null, actualCustodianEmployeeId: null, result: 'found', note: '', scannedAt: '2026-11-02T00:00:00Z',
    photoDataUrl: null, serverId: null, syncState: 'pending', photoUploaded: false };
}

function storage() {
  const rows = new Map<string, LocalFieldScanItem>();
  const control = { abort: false, complete: true, finish: () => {} };
  const close = vi.fn();
  const db = {
    close,
    transaction: (_store: string, mode: string) => {
      const changes: Array<() => void> = [];
      const tx = {
        error: null, oncomplete: null as null | (() => void), onerror: null as null | (() => void), onabort: null as null | (() => void),
        objectStore: () => ({
          put: (value: LocalFieldScanItem) => { changes.push(() => rows.set(value.clientRef, { ...value })); return {}; },
          delete: (ref: string) => { changes.push(() => rows.delete(ref)); return {}; },
          getAll: () => ({ result: [...rows.values()] }),
        }),
      };
      const finish = () => {
        if (mode === 'readwrite' && control.abort) tx.onabort?.();
        else { changes.forEach((change) => change()); tx.oncomplete?.(); }
      };
      control.finish = finish;
      // Requests can succeed before the transaction commits or aborts.
      setTimeout(() => { if (control.complete) finish(); }, 0);
      return tx;
    },
  };
  vi.stubGlobal('indexedDB', { open: () => {
    const request = { result: db, onsuccess: null as null | (() => void) };
    queueMicrotask(() => request.onsuccess?.());
    return request;
  } });
  return { rows, control, close };
}

it('does not resolve a save until the whole transaction commits', async () => {
  const { control, close } = storage();
  control.complete = false;
  const queue = await import('./fieldScanOffline');
  queue.setFieldScanOwner('test-owner');
  let resolved = false;
  const saved = queue.saveFieldScanItem(item('one')).then(() => { resolved = true; });
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(resolved).toBe(false);
  expect(queue.isFieldScanStoragePersistent()).toBe(false);
  control.finish();
  await saved;
  expect(queue.isFieldScanStoragePersistent()).toBe(true);
  expect(close).toHaveBeenCalledOnce();
});

it('preserves aborted writes in memory and flushes them together with later writes on recovery', async () => {
  const { control } = storage();
  const queue = await import('./fieldScanOffline');
  queue.setFieldScanOwner('test-owner');
  control.abort = true;
  await queue.saveFieldScanItem(item('one'));
  expect(queue.isFieldScanStoragePersistent()).toBe(false);
  expect(await queue.readFieldScanQueue('campaign')).toEqual([item('one')]);
  control.abort = false;
  await queue.saveFieldScanItem(item('two'));
  expect(queue.isFieldScanStoragePersistent()).toBe(true);
  expect((await queue.readFieldScanQueue('campaign')).map((row) => row.clientRef)).toEqual(['one', 'two']);
});

it('retains deletions across storage failure so a recovered read does not resurrect removed scans', async () => {
  const { control } = storage();
  const queue = await import('./fieldScanOffline');
  queue.setFieldScanOwner('test-owner');
  await queue.saveFieldScanItem(item('one'));
  control.abort = true;
  await queue.removeFieldScanItem('one');
  expect(queue.isFieldScanStoragePersistent()).toBe(false);
  control.abort = false;
  expect(await queue.readFieldScanQueue('campaign')).toEqual([]);
  expect(queue.isFieldScanStoragePersistent()).toBe(true);
});

it('keeps captures available in the current tab without IndexedDB and announces limited storage', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const queue = await import('./fieldScanOffline');
  queue.setFieldScanOwner('test-owner');
  const listener = vi.fn();
  window.addEventListener(queue.FIELD_SCAN_STORAGE_EVENT, listener);
  try {
    await queue.saveFieldScanItem(item('one'));
    expect(queue.isFieldScanStoragePersistent()).toBe(false);
    expect(await queue.readFieldScanQueue('campaign')).toEqual([item('one')]);
    expect(listener).toHaveBeenCalled();
    await queue.removeFieldScanItem('one');
    expect(await queue.readFieldScanQueue('campaign')).toEqual([]);
  } finally {
    window.removeEventListener(queue.FIELD_SCAN_STORAGE_EVENT, listener);
  }
});

it('isolates volatile queues and ignores a stale callback from a previous account', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const queue = await import('./fieldScanOffline');
  queue.setFieldScanOwner('owner-one');
  await queue.saveFieldScanItem(item('private-one'), 'owner-one');
  expect(await queue.prepareFieldScanSignOut()).toBe(false);
  queue.setFieldScanOwner('owner-two');
  await queue.saveFieldScanItem(item('stale-write'), 'owner-one');
  expect(await queue.readFieldScanQueue('campaign', 'owner-two')).toEqual([]);
  await queue.saveFieldScanItem(item('private-two'), 'owner-two');
  expect((await queue.readFieldScanQueue('campaign', 'owner-two')).map((row) => row.clientRef)).toEqual(['private-two']);
  queue.setFieldScanOwner('owner-one');
  expect((await queue.readFieldScanQueue('campaign', 'owner-one')).map((row) => row.clientRef)).toEqual(['private-one']);
});
