import { useEffect, useState } from 'react';
import { errorText } from './api';

/*
 * Every page shows the last reply it got right away, then refreshes it in the background. Replies are kept in
 * memory and on this device, per signed-in member, and wiped on Sign out (school computers are shared).
 */
const PREFIX = 'fblaprep.c.';
const mem = new Map<string, unknown>();
let owner = '';

/** Called by the auth provider with whoever is signed in. Another member's saved replies are dropped. */
export function setCacheOwner(email: string) {
  if (email === owner) return;
  owner = email;
  mem.clear();
  try {
    const tag = email ? PREFIX + email + '.' : '';
    Object.keys(localStorage).forEach((k) => { if (k.startsWith(PREFIX) && (!tag || !k.startsWith(tag))) localStorage.removeItem(k); });
  } catch { /* storage blocked: memory only */ }
}
export function forgetAll() { setCacheOwner(''); }

const full = (key: string) => PREFIX + owner + '.' + key;

export function peek<T>(key: string): T | undefined {
  if (!owner) return undefined;
  if (mem.has(key)) return mem.get(key) as T;
  try {
    const raw = localStorage.getItem(full(key));
    if (raw) { const v = JSON.parse(raw) as T; mem.set(key, v); return v; }
  } catch { /* ignore */ }
  return undefined;
}
export function keep<T>(key: string, value: T) {
  if (!owner) return;
  mem.set(key, value);
  try {
    const s = JSON.stringify(value);
    if (s.length < 500_000) localStorage.setItem(full(key), s);
  } catch { /* full or blocked: memory only */ }
}

/** Loads something now unless it's already saved, so the next tab opens instantly. */
export function prefetch<T>(key: string, load: () => Promise<T>) {
  if (peek(key) !== undefined) return;
  load().then((v) => keep(key, v)).catch(() => { /* the page will try again */ });
}

/** Runs a little later, when the browser is idle. */
export function whenIdle(fn: () => void) {
  const w = window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void };
  if (w.requestIdleCallback) w.requestIdleCallback(fn, { timeout: 3000 }); else setTimeout(fn, 1200);
}

/**
 * Shows the saved reply for `key` at once and refreshes it. `fresh: false` skips the refresh when something is
 * saved (for things that never change, like a finished result).
 */
export function useCached<T>(key: string | null, load: () => Promise<T>, fresh = true) {
  const [data, setData] = useState<T | undefined>(() => (key ? peek<T>(key) : undefined));
  const [error, setError] = useState('');
  useEffect(() => {
    if (!key) return;
    let live = true;
    const saved = peek<T>(key);
    setData(saved);
    setError('');
    if (saved !== undefined && !fresh) return;
    load()
      .then((v) => { if (live) { keep(key, v); setData(v); } })
      .catch((e) => { if (live && saved === undefined) setError(errorText(e)); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const set = (v: T) => { if (key) keep(key, v); setData(v); };
  return { data, error, set };
}
