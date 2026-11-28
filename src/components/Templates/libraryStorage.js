/**
 * Fundi Studio — Engineering Library Local Storage & Offline Cache
 * Persists cached catalogue metadata, saved favourites, recent resources, and
 * workspace handoff configuration.
 */

export const CATALOGUE_CACHE_KEY = 'fundi_library_catalogue_v2';
export const SAVED_RESOURCES_KEY = 'fundi_library_saved_v1';
export const RECENT_RESOURCES_KEY = 'fundi_library_recent_v1';
export const WORKSPACE_HANDOFF_KEY = 'fundi_library_handoff_v1';

const safeReadJson = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
};

const safeWriteJson = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore quota errors */
  }
};

export function loadCachedGenerators() {
  const data = safeReadJson(CATALOGUE_CACHE_KEY, null);
  return Array.isArray(data) ? data : [];
}

export function saveCachedGenerators(list) {
  if (Array.isArray(list)) safeWriteJson(CATALOGUE_CACHE_KEY, list);
}

export function loadSavedIds() {
  const data = safeReadJson(SAVED_RESOURCES_KEY, []);
  return Array.isArray(data) ? data : [];
}

export function toggleSavedId(id) {
  const current = loadSavedIds();
  const next = current.includes(id)
    ? current.filter((item) => item !== id)
    : [id, ...current];
  safeWriteJson(SAVED_RESOURCES_KEY, next);
  return next;
}

export function loadRecentEntries() {
  const data = safeReadJson(RECENT_RESOURCES_KEY, []);
  return Array.isArray(data) ? data : [];
}

export function recordRecentResource(resourceId, config = {}) {
  const current = loadRecentEntries().filter((e) => e.id !== resourceId);
  const next = [{ id: resourceId, config, openedAt: Date.now() }, ...current].slice(0, 12);
  safeWriteJson(RECENT_RESOURCES_KEY, next);
  return next;
}

export function writeWorkspaceHandoff(resource, config = {}) {
  safeWriteJson(WORKSPACE_HANDOFF_KEY, {
    resourceId: resource.id,
    generatorKey: resource.generatorKey || null,
    name: resource.name,
    discipline: resource.discipline,
    resourceType: resource.resourceType,
    route: resource.route,
    config,
    timestamp: Date.now(),
  });
}

export function readWorkspaceHandoff() {
  return safeReadJson(WORKSPACE_HANDOFF_KEY, null);
}
