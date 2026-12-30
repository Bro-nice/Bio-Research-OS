import type { NegativeResultKind, ResearchProject } from './types';

const DB_NAME = 'bio-research-os-offline';
const DB_VERSION = 1;
const PROJECTS_STORE = 'projects';
const NOTES_STORE = 'annotations';
const QUEUE_STORE = 'sync_queue';

export interface OfflineAnnotation {
  id: string;
  projectId: string;
  targetId: string;
  text: string;
  authorName: string;
  createdAt: string;
  synced: boolean;
}

export interface QueuedSyncItem {
  id: string;
  type: 'negative_result';
  projectId: string;
  payload: {
    kind: NegativeResultKind;
    title: string;
    rationale: string;
    evidenceIds: string[];
  };
  createdAt: string;
  attempts: number;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
        db.createObjectStore(PROJECTS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(NOTES_STORE)) {
        db.createObjectStore(NOTES_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function cacheProjectsLocally(projects: ResearchProject[]): Promise<void> {
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PROJECTS_STORE, 'readwrite');
      const store = tx.objectStore(PROJECTS_STORE);
      for (const project of projects) {
        store.put(project);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Graceful degradation when storage quota is unavailable
  }
}

export async function loadCachedProjects(): Promise<ResearchProject[]> {
  if (!hasIndexedDb()) return [];
  try {
    const db = await openDb();
    const rows = await new Promise<ResearchProject[]>((resolve, reject) => {
      const tx = db.transaction(PROJECTS_STORE, 'readonly');
      const req = tx.objectStore(PROJECTS_STORE).getAll();
      req.onsuccess = () => resolve((req.result as ResearchProject[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows;
  } catch {
    return [];
  }
}

export async function saveOfflineAnnotation(note: OfflineAnnotation): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(NOTES_STORE, 'readwrite');
    tx.objectStore(NOTES_STORE).put(note);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function listOfflineAnnotations(projectId?: string): Promise<OfflineAnnotation[]> {
  if (!hasIndexedDb()) return [];
  try {
    const db = await openDb();
    const all = await new Promise<OfflineAnnotation[]>((resolve, reject) => {
      const tx = db.transaction(NOTES_STORE, 'readonly');
      const req = tx.objectStore(NOTES_STORE).getAll();
      req.onsuccess = () => resolve((req.result as OfflineAnnotation[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    const sorted = all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return projectId ? sorted.filter((n) => n.projectId === projectId) : sorted;
  } catch {
    return [];
  }
}

export async function enqueueOfflineAction(item: QueuedSyncItem): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(QUEUE_STORE, 'readwrite');
    tx.objectStore(QUEUE_STORE).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function listQueuedActions(): Promise<QueuedSyncItem[]> {
  if (!hasIndexedDb()) return [];
  try {
    const db = await openDb();
    const rows = await new Promise<QueuedSyncItem[]>((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readonly');
      const req = tx.objectStore(QUEUE_STORE).getAll();
      req.onsuccess = () => resolve((req.result as QueuedSyncItem[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}

export async function removeQueuedAction(id: string): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(QUEUE_STORE, 'readwrite');
    tx.objectStore(QUEUE_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function getOfflineCacheSummary(): Promise<{
  cachedProjects: number;
  annotations: number;
  queuedActions: number;
}> {
  const [projects, annotations, queue] = await Promise.all([
    loadCachedProjects(),
    listOfflineAnnotations(),
    listQueuedActions(),
  ]);
  return {
    cachedProjects: projects.length,
    annotations: annotations.length,
    queuedActions: queue.length,
  };
}
