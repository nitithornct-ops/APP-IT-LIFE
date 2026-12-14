export type FieldScanResult = 'found' | 'not_found' | 'wrong_location' | 'wrong_custodian';

export interface LocalFieldScanItem {
  clientRef: string;
  campaignId: string;
  assetId: string | null;
  assetCode: string;
  assetName: string;
  assetType: string | null;
  serialNumber: string | null;
  expectedLocation: string;
  actualLocation: string;
  expectedCustodianEmployeeId: string | null;
  expectedCustodianName: string | null;
  actualCustodianEmployeeId: string | null;
  result: FieldScanResult;
  note: string;
  scannedAt: string;
  photoDataUrl: string | null;
  serverId: string | null;
  syncState: 'pending' | 'synced';
  photoUploaded: boolean;
}

const STORE_NAME = 'verification-queue';
export const FIELD_SCAN_STORAGE_EVENT = 'field-scan-storage-change';

// Pending writes stay in memory until the entire IndexedDB transaction commits.
// Never fall back to localStorage, which would expose custodian data as plain text.
interface QueueState {
  owner: string | null;
  writes: Map<string, LocalFieldScanItem>;
  deletes: Set<string>;
  unavailable: boolean;
  operations: Promise<unknown>;
}
const newState = (owner: string | null): QueueState => ({ owner, writes: new Map(), deletes: new Set(), unavailable: false, operations: Promise.resolve() });
let active = newState(null);
const ownerStates = new Map<string | null, QueueState>([[null, active]]);

export function setFieldScanOwner(owner: string | null): void {
  if (active.owner === owner) return;
  active = ownerStates.get(owner) ?? newState(owner);
  ownerStates.set(owner, active);
  notifyStorage(active);
}

export async function prepareFieldScanSignOut(): Promise<boolean> {
  const state = active;
  await serialize(state, () => persistPending(state));
  return !state.writes.size && !state.deletes.size;
}

export function isFieldScanStoragePersistent(): boolean {
  return active.owner !== null && typeof indexedDB !== 'undefined' && !active.unavailable && !active.writes.size && !active.deletes.size;
}

function notifyStorage(state: QueueState): void {
  if (state === active && typeof window !== 'undefined') window.dispatchEvent(new Event(FIELD_SCAN_STORAGE_EVENT));
}

function serialize<T>(state: QueueState, run: () => Promise<T>): Promise<T> {
  const result = state.operations.then(run);
  state.operations = result.catch(() => undefined);
  return result;
}

function openDb(state: QueueState): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!state.owner) { reject(new Error('Field scan owner is required')); return; }
    const request = indexedDB.open('itlife-field-scan-v2:' + encodeURIComponent(state.owner), 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'clientRef' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('เปิด offline queue ไม่สำเร็จ'));
    request.onblocked = () => reject(new Error('offline queue ถูกใช้งานโดยแท็บอื่น'));
  });
}

async function flushPending(state: QueueState, db: IDBDatabase): Promise<void> {
  if (!state.writes.size && !state.deletes.size) return;
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('บันทึก offline queue ไม่สำเร็จ'));
    transaction.onerror = () => reject(transaction.error ?? new Error('บันทึก offline queue ไม่สำเร็จ'));
    const store = transaction.objectStore(STORE_NAME);
    for (const ref of state.deletes) store.delete(ref);
    for (const item of state.writes.values()) store.put(item);
  });
  state.writes.clear();
  state.deletes.clear();
}

async function persistPending(state: QueueState): Promise<void> {
  let db: IDBDatabase | undefined;
  try {
    if (typeof indexedDB === 'undefined') throw new Error('IndexedDB unavailable');
    db = await openDb(state);
    await flushPending(state, db);
    state.unavailable = false;
  } catch {
    state.unavailable = true;
  } finally {
    db?.close();
    notifyStorage(state);
  }
}

export function readFieldScanQueue(campaignId: string, owner = active.owner): Promise<LocalFieldScanItem[]> {
  if (owner !== active.owner) return Promise.resolve([]);
  const state = active;
  return serialize(state, async () => {
    let db: IDBDatabase | undefined;
    try {
      if (typeof indexedDB === 'undefined') throw new Error('IndexedDB unavailable');
      db = await openDb(state);
      await flushPending(state, db);
      const items = await new Promise<LocalFieldScanItem[]>((resolve, reject) => {
        const transaction = db!.transaction(STORE_NAME, 'readonly');
        const request = transaction.objectStore(STORE_NAME).getAll();
        transaction.oncomplete = () => resolve(request.result as LocalFieldScanItem[]);
        transaction.onabort = () => reject(transaction.error ?? new Error('อ่าน offline queue ไม่สำเร็จ'));
        transaction.onerror = () => reject(transaction.error ?? new Error('อ่าน offline queue ไม่สำเร็จ'));
      });
      state.unavailable = false;
      return items.filter((item) => item.campaignId === campaignId);
    } catch {
      state.unavailable = true;
      return [...state.writes.values()].filter((item) => item.campaignId === campaignId).map((item) => ({ ...item }));
    } finally {
      db?.close();
      notifyStorage(state);
    }
  });
}

export function saveFieldScanItem(item: LocalFieldScanItem, owner = active.owner): Promise<void> {
  if (owner !== active.owner) return Promise.resolve();
  const snapshot = { ...item };
  const state = active;
  return serialize(state, async () => {
    state.deletes.delete(snapshot.clientRef);
    state.writes.set(snapshot.clientRef, snapshot);
    await persistPending(state);
  });
}

export function removeFieldScanItem(clientRef: string, owner = active.owner): Promise<void> {
  if (owner !== active.owner) return Promise.resolve();
  const state = active;
  return serialize(state, async () => {
    state.writes.delete(clientRef);
    state.deletes.add(clientRef);
    await persistPending(state);
  });
}

/** Preserve unowned legacy data without silently attaching it to a new account. */
export async function hasLegacyFieldScanQueue(): Promise<boolean> {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return false;
  try {
    const databases = await indexedDB.databases();
    if (!databases.some((database) => database.name === 'itlife-field-scan')) return false;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('itlife-field-scan');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      if (!db.objectStoreNames.contains(STORE_NAME)) return false;
      return await new Promise<boolean>((resolve, reject) => {
        const request = db.transaction(STORE_NAME).objectStore(STORE_NAME).count();
        request.onsuccess = () => resolve(request.result > 0);
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  } catch { return false; }
}

/** ลดรูปภาพหลักฐานก่อนเก็บลง IndexedDB เพื่อไม่ให้ quota ของมือถือเต็มจากภาพต้นฉบับ */
export function compressEvidencePhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('อ่านรูปหลักฐานไม่สำเร็จ'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('อ่านรูปหลักฐานไม่สำเร็จ'));
      image.onload = () => {
        const maxSide = 1280;
        const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function dataUrlToFile(dataUrl: string, filename: string): File {
  const [header, data] = dataUrl.split(',', 2);
  const mime = /data:([^;]+)/.exec(header)?.[1] ?? 'image/jpeg';
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  return new File([bytes], filename, { type: mime });
}
