(function (root) {
  'use strict';

  const DB_NAME = 'ringer-db';
  const DB_VERSION = 1;
  const STORE_NAME = 'customAudio';
  const RECORD_KEY = 'active';
  const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

  function openDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB is unavailable in this context.'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB.'));
    });
  }

  function validateAudioBlob(blob, meta) {
    if (!blob || typeof blob.size !== 'number') {
      throw new Error('Invalid audio file.');
    }
    if (blob.size === 0) {
      throw new Error('Selected audio file is empty.');
    }
    if (blob.size > MAX_BYTES) {
      throw new Error('Audio file exceeds the 10 MB limit.');
    }
    const mime = (meta && meta.mimeType) || blob.type || '';
    const name = (meta && meta.name) || '';
    const extOk = /\.(mp3|wav|ogg|m4a|webm|aac|flac)$/i.test(name);
    if (!mime.startsWith('audio/') && !extOk) {
      throw new Error('Please select a valid audio file (MP3, WAV, OGG, M4A, WEBM, AAC, or FLAC).');
    }
  }

  async function saveCustomAudio(blob, meta) {
    validateAudioBlob(blob, meta);
    const db = await openDb();
    const record = {
      blob,
      name: (meta && meta.name) || 'Custom Sound',
      mimeType: (meta && meta.mimeType) || blob.type || 'audio/mpeg',
      size: blob.size,
      updatedAt: Date.now()
    };

    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record, RECORD_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Failed to save custom audio.'));
        tx.onabort = () => reject(tx.error || new Error('Saving custom audio was aborted.'));
      });
    } finally {
      db.close();
    }

    return {
      name: record.name,
      mimeType: record.mimeType,
      size: record.size,
      updatedAt: record.updatedAt
    };
  }

  async function getCustomAudio() {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error || new Error('Failed to read custom audio.'));
      });
    } finally {
      db.close();
    }
  }

  async function getCustomAudioMeta() {
    const record = await getCustomAudio();
    if (!record) return null;
    return {
      name: record.name,
      mimeType: record.mimeType,
      size: record.size,
      updatedAt: record.updatedAt
    };
  }

  async function deleteCustomAudio() {
    const db = await openDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(RECORD_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Failed to delete custom audio.'));
      });
    } finally {
      db.close();
    }
  }

  const audioStore = {
    saveCustomAudio,
    getCustomAudio,
    getCustomAudioMeta,
    deleteCustomAudio
  };

  root.Ringer = Object.assign(root.Ringer || {}, { audioStore });
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = audioStore;
  }
})(globalThis);
