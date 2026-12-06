'use client';
// Client-side group structure: the list of entities (parent + subsidiaries) and the entity the user
// is currently looking at. The scope is shared by the Dashboard, Transaction History, Reports and
// Accounts pages through the header switcher, and remembered per user in this browser.
//
// Scope values: 'all' (consolidated), 'parent', or a subsidiary id — the same values the APIs take
// as the `entity` query param.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useAuth } from '@/context/AuthContext';
import { getSubsidiaries } from '@/lib/api';

export const ALL_ENTITIES = 'all';
export const PARENT_ENTITY = 'parent';

const SCOPE_EVENT = 'entity-scope-changed';
const ENTITIES_EVENT = 'entities-changed';
const CACHE_MS = 60000;

let cache = { data: null, at: 0, promise: null, companyId: null };

/** Fetches (and briefly caches) { parent, subsidiaries } for the signed-in company. */
export function loadEntities({ force = false, companyId = null } = {}) {
  const fresh = cache.data && cache.companyId === companyId && Date.now() - cache.at < CACHE_MS;
  if (!force && fresh) return Promise.resolve(cache.data);
  if (!force && cache.promise && cache.companyId === companyId) return cache.promise;

  cache.companyId = companyId;
  cache.promise = getSubsidiaries()
    .then(res => {
      cache = { data: res.data, at: Date.now(), promise: null, companyId };
      return res.data;
    })
    .catch(err => {
      cache.promise = null;
      throw err;
    });
  return cache.promise;
}

/** Call after creating/editing subsidiaries so every picker and switcher refreshes. */
export function invalidateEntities() {
  cache = { data: null, at: 0, promise: null, companyId: null };
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ENTITIES_EVENT));
}

/** The company's entities: { parent, subsidiaries, hasSubsidiaries, loading, reload }. */
export function useEntities() {
  const { user } = useAuth();
  const companyId = user?.companyId || null;
  const [data, setData] = useState(cache.companyId === companyId ? cache.data : null);
  const [loading, setLoading] = useState(!data);

  const reload = useCallback((force = false) => {
    if (!companyId) return Promise.resolve();
    return loadEntities({ force, companyId })
      .then(setData)
      .catch(() => setData(d => d || { parent: { name: 'Parent Company' }, subsidiaries: [] }))
      .finally(() => setLoading(false));
  }, [companyId]);

  useEffect(() => {
    reload();
    const onChange = () => reload(true);
    window.addEventListener(ENTITIES_EVENT, onChange);
    return () => window.removeEventListener(ENTITIES_EVENT, onChange);
  }, [reload]);

  const subsidiaries = data?.subsidiaries || [];
  return {
    parent: data?.parent || { name: user?.companyName || 'Parent Company' },
    subsidiaries,
    activeSubsidiaries: subsidiaries.filter(s => s.status === 'active'),
    hasSubsidiaries: subsidiaries.length > 0,
    loading,
    reload,
  };
}

const storageKey = (userId) => `arionys_entity_scope:${userId || 'anon'}`;

/** Sets the entity scope from anywhere (e.g. "View dashboard" on a subsidiary card). */
export function setEntityScope(userId, scope) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(storageKey(userId), scope || ALL_ENTITIES);
  window.dispatchEvent(new CustomEvent(SCOPE_EVENT, { detail: scope || ALL_ENTITIES }));
}

/**
 * The entity currently in view and a setter: [scope, setScope, ready].
 * A remembered subsidiary that no longer exists falls back to the consolidated view.
 * `ready` is false until the remembered choice and the entity list are loaded, so pages can wait
 * before fetching (avoids loading consolidated data and then refetching for the chosen entity).
 */
const subscribeScope = (onChange) => {
  window.addEventListener(SCOPE_EVENT, onChange);
  window.addEventListener('storage', onChange); // other tabs
  return () => {
    window.removeEventListener(SCOPE_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
};

export function useEntityScope() {
  const { user } = useAuth();
  const userId = user?._id;
  const { subsidiaries, loading } = useEntities();
  // The remembered choice lives in localStorage; null while rendering on the server or before sign-in
  const stored = useSyncExternalStore(
    subscribeScope,
    () => (userId ? localStorage.getItem(storageKey(userId)) || ALL_ENTITIES : null),
    () => null,
  );

  const valid = stored === ALL_ENTITIES || stored === PARENT_ENTITY || subsidiaries.some(s => s._id === stored);
  const scope = stored && !loading ? (valid ? stored : ALL_ENTITIES) : ALL_ENTITIES;
  const setScope = useCallback((next) => setEntityScope(userId, next), [userId]);

  return [scope, setScope, stored !== null && !loading];
}

/** Display name for an entity id ('parent'/null = parent company). */
export function entityName(entities, id) {
  if (!id || id === PARENT_ENTITY) return entities?.parent?.name || 'Parent Company';
  if (id === ALL_ENTITIES) return 'Consolidated';
  const sub = entities?.subsidiaries?.find(s => s._id === String(id?._id || id));
  return sub?.name || 'Unknown entity';
}

/** Entity choices for a scope switcher: consolidated, parent, then each subsidiary. */
export function scopeOptions({ parent, subsidiaries }) {
  return [
    { value: ALL_ENTITIES, label: 'Consolidated', subtext: 'All entities in the group' },
    { value: PARENT_ENTITY, label: parent?.name || 'Parent Company', subtext: 'Parent company' },
    ...subsidiaries.map(s => ({
      value: s._id,
      label: s.name,
      subtext: `${s.code}${s.status === 'inactive' ? ' · Inactive' : ''}`,
    })),
  ];
}

/** Entity choices for posting a record: parent and active subsidiaries only. */
export function postingOptions({ parent, activeSubsidiaries }) {
  return [
    { value: PARENT_ENTITY, label: parent?.name || 'Parent Company', subtext: 'Parent company' },
    ...activeSubsidiaries.map(s => ({ value: s._id, label: s.name, subtext: `Subsidiary · ${s.code}` })),
  ];
}

/** Turns a posting choice into the subsidiaryId sent to the API (null = parent). */
export const toSubsidiaryId = (value) => (!value || value === PARENT_ENTITY ? null : value);

/** Whether an account/transaction belongs to the entity (value 'parent' or a subsidiary id). */
export const belongsTo = (record, value) =>
  String(record?.subsidiaryId?._id || record?.subsidiaryId || '') === String(toSubsidiaryId(value) || '');
