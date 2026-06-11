const CACHE_KEY = "roundlab.rounds.v1";
const SYNC_KEY = "roundlab.syncedAt.v1";
const SYNC_META_KEY = "roundlab.syncMeta.v1";

export function loadCachedRounds() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveCachedRounds(rounds, syncedAt = new Date().toISOString(), syncMeta = null) {
  localStorage.setItem(CACHE_KEY, JSON.stringify(rounds));
  localStorage.setItem(SYNC_KEY, syncedAt);
  if (syncMeta) {
    localStorage.setItem(SYNC_META_KEY, JSON.stringify(syncMeta));
  } else {
    localStorage.removeItem(SYNC_META_KEY);
  }
}

export function loadSyncedAt() {
  return localStorage.getItem(SYNC_KEY);
}

export function loadSyncMeta() {
  try {
    const raw = localStorage.getItem(SYNC_META_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearCache() {
  localStorage.removeItem(CACHE_KEY);
  localStorage.removeItem(SYNC_KEY);
  localStorage.removeItem(SYNC_META_KEY);
}
