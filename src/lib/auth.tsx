import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ALLOWED_DOMAINS, CLIENT_ID, DEMO } from './config';
import { connectAuth } from './api';
import { forgetAll, setCacheOwner } from './cache';

type GoogleId = {
  initialize: (o: Record<string, unknown>) => void;
  renderButton: (el: HTMLElement, o: Record<string, unknown>) => void;
  prompt: () => void;
  disableAutoSelect: () => void;
};
declare global { interface Window { google?: { accounts?: { id?: GoogleId } } } }

export type Profile = { email: string; name: string; givenName: string; picture: string };
type Status = 'loading' | 'signedOut' | 'signedIn';
type AuthState = {
  status: Status;
  /** The sign-in ran out while a page was open. The page stays put and asks to sign in again on top. */
  needsSignIn: boolean;
  profile: Profile | null;
  error: string;
  signOut: () => void;
  renderButton: (el: HTMLElement | null) => void;
  demoSignIn: () => void;
};

const AuthContext = createContext<AuthState | null>(null);
/** Saved on this device so members stay signed in for 30 days. The backend renews it as they use the site. */
const STORE = 'fblaprep.signin';
/** Set when someone presses Sign out, so Google doesn't sign them straight back in. */
const SIGNED_OUT = 'fblaprep.signedout';
const flag = (k: string, v?: boolean) => {
  try { if (v === undefined) return localStorage.getItem(k) === '1'; if (v) localStorage.setItem(k, '1'); else localStorage.removeItem(k); } catch { /* ignore */ }
  return false;
};
type Saved = { session: string; profile: Profile };

function decode(jwt: string): Record<string, unknown> | null {
  try {
    const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(atob(part).split('').map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join(''));
    return JSON.parse(json) as Record<string, unknown>;
  } catch { return null; }
}
function profileFrom(claims: Record<string, unknown>): Profile {
  const email = String(claims.email || '').toLowerCase();
  return {
    email,
    name: String(claims.name || email.split('@')[0]),
    givenName: String(claims.given_name || claims.name || '').split(' ')[0],
    picture: String(claims.picture || ''),
  };
}
function readSaved(): Saved | null {
  try { const v = JSON.parse(localStorage.getItem(STORE) || 'null') as Saved | null; return v && v.session && v.profile ? v : null; } catch { return null; }
}

let gisPromise: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!gisPromise) {
    gisPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { gisPromise = null; reject(new Error('gis')); };
      document.head.appendChild(s);
    });
  }
  return gisPromise;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const saved = useRef<Saved | null>(DEMO ? null : readSaved());
  const [profile, setProfile] = useState<Profile | null>(saved.current?.profile || null);
  const [status, setStatus] = useState<Status>(saved.current ? 'signedIn' : 'loading');
  const [error, setError] = useState('');
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const idToken = useRef<string | null>(null);
  const session = useRef<string | null>(saved.current?.session || null);
  const profileRef = useRef<Profile | null>(saved.current?.profile || null);
  const ready = useRef(false);
  const silentTried = useRef(false);

  /** Asks Google to sign a returning member back in without a click. Once per page load, and never after Sign out. */
  const trySilent = useCallback(() => {
    if (DEMO || !CLIENT_ID || silentTried.current || flag(SIGNED_OUT)) return;
    silentTried.current = true;
    loadGis().then(() => { if (ready.current) window.google?.accounts?.id?.prompt(); }).catch(() => {});
  }, []);

  const clear = useCallback(() => {
    idToken.current = null; session.current = null; profileRef.current = null;
    setProfile(null); setStatus('signedOut'); setNeedsSignIn(false);
    try { localStorage.removeItem(STORE); } catch { /* ignore */ }
  }, []);

  const accept = useCallback((jwt: string) => {
    const claims = decode(jwt);
    if (!claims) { setError('Sign-in didn’t work. Try again.'); return; }
    const p = profileFrom(claims);
    const domain = p.email.split('@')[1] || '';
    if (!ALLOWED_DOMAINS.includes(domain)) {
      setError(`Use your @${ALLOWED_DOMAINS[0]} account.`);
      window.google?.accounts?.id?.disableAutoSelect();
      clear();
      return;
    }
    setError('');
    flag(SIGNED_OUT, false);
    idToken.current = jwt; session.current = null; profileRef.current = p;
    setProfile(p); setStatus('signedIn'); setNeedsSignIn(false);
  }, [clear]);

  // Connected during render, not in an effect: pages ask for data in their own effects, which React runs
  // before this provider's effects. Connecting late sent the first request with no sign-in on every return visit.
  setCacheOwner(profile?.email || '');
  connectAuth(
    () => ({ idToken: idToken.current, session: session.current }),
    () => {
      // Keep whatever page is open (a test in progress stays on screen) and ask to sign in again on top of it.
      idToken.current = null; session.current = null;
      try { localStorage.removeItem(STORE); } catch { /* ignore */ }
      if (!profileRef.current) { clear(); return; }
      setNeedsSignIn(true);
      silentTried.current = false;
      trySilent();
    },
    (s) => {
      session.current = s;
      if (profileRef.current) { try { localStorage.setItem(STORE, JSON.stringify({ session: s, profile: profileRef.current })); } catch { /* ignore */ } }
    },
  );

  useEffect(() => {
    if (DEMO) { if (!saved.current) setStatus('signedOut'); return; }
    if (!saved.current) setStatus('signedOut');
    if (!CLIENT_ID) { setError('Sign-in isn’t set up yet.'); return; }
    loadGis().then(() => {
      if (ready.current) return;
      ready.current = true;
      window.google!.accounts!.id!.initialize({
        client_id: CLIENT_ID,
        callback: (r: { credential?: string }) => { if (r.credential) accept(r.credential); },
        auto_select: true,
        cancel_on_tap_outside: true,
        use_fedcm_for_prompt: true,
        itp_support: true,
      });
      if (!saved.current) trySilent();
    }).catch(() => setError('Google sign-in couldn’t load.'));
  }, [accept, trySilent]);

  const renderButton = useCallback((el: HTMLElement | null) => {
    if (!el || DEMO || !CLIENT_ID) return;
    loadGis().then(() => {
      const id = window.google?.accounts?.id;
      if (!id) return;
      el.innerHTML = '';
      id.renderButton(el, { theme: 'filled_blue', size: 'large', shape: 'rectangular', text: 'signin_with', logo_alignment: 'left', width: 280 });
    }).catch(() => {});
  }, []);

  const signOut = useCallback(() => {
    window.google?.accounts?.id?.disableAutoSelect();
    flag(SIGNED_OUT, true);
    forgetAll();
    clear();
  }, [clear]);

  const demoSignIn = useCallback(() => {
    session.current = 'demo';
    const p = { email: 'demo@sbstudents.org', name: 'Demo Member', givenName: 'Demo', picture: '' };
    profileRef.current = p;
    setProfile(p);
    setStatus('signedIn');
  }, []);

  const value = useMemo<AuthState>(() => ({ status, needsSignIn, profile, error, signOut, renderButton, demoSignIn }), [status, needsSignIn, profile, error, signOut, renderButton, demoSignIn]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
