'use client';

/**
 * Demo identity switcher storage.
 *
 * Each identity is a separate anonymous Supabase session. We keep the refresh
 * token locally so the evaluator can hop between "Aman" and "Riya" without
 * signing in again. These tokens grant exactly the same (RLS-limited) access
 * as any browser session — they cannot reach a trip the identity never joined.
 */
export interface StoredIdentity {
  userId: string;
  name: string;
  accessToken: string;
  refreshToken: string;
}

const KEY = 'tripsplit.identities.v1';

export function loadIdentities(): StoredIdentity[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (value): value is StoredIdentity =>
        typeof value === 'object' &&
        value !== null &&
        typeof (value as StoredIdentity).userId === 'string' &&
        typeof (value as StoredIdentity).name === 'string',
    );
  } catch {
    return [];
  }
}

function write(identities: StoredIdentity[]) {
  window.localStorage.setItem(KEY, JSON.stringify(identities));
  window.dispatchEvent(new Event('tripsplit:identities'));
}

export function saveIdentity(identity: StoredIdentity): StoredIdentity[] {
  const existing = loadIdentities().filter((i) => i.userId !== identity.userId);
  const next = [identity, ...existing];
  write(next);
  return next;
}

export function removeIdentity(userId: string): StoredIdentity[] {
  const next = loadIdentities().filter((i) => i.userId !== userId);
  write(next);
  return next;
}

export function clearIdentities(): void {
  window.localStorage.removeItem(KEY);
  window.dispatchEvent(new Event('tripsplit:identities'));
}
