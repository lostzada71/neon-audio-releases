/* Biblioteca local persistente (IndexedDB) com fallback em memória. */
(function () {
  'use strict';
  const DB_NAME = 'lost-player-web';
  const STORE = 'tracks';
  let dbPromise = null;
  let memory = [];

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('IndexedDB indisponível')); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function tx(mode, run) {
    return open().then((db) => new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const out = run(t.objectStore(STORE));
      t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
      t.onerror = () => reject(t.error);
    }));
  }

  const api = {
    async all() {
      try { return await tx('readonly', (s) => s.getAll()); }
      catch (e) { return memory.slice(); }
    },
    async put(track) {
      try { await tx('readwrite', (s) => s.put(track)); }
      catch (e) {
        const i = memory.findIndex((t) => t.id === track.id);
        if (i >= 0) memory[i] = track; else memory.push(track);
      }
    },
    async del(id) {
      try { await tx('readwrite', (s) => s.delete(id)); }
      catch (e) { memory = memory.filter((t) => t.id !== id); }
    },
    async clear() {
      try { await tx('readwrite', (s) => s.clear()); }
      catch (e) { memory = []; }
    }
  };

  window.LostStore = api;
})();
