import { createContext, Suspense, useContext, useEffect, useState, type ReactNode } from 'react';
import { NavLink, Link, Outlet, useLocation } from 'react-router';
import { useAuth } from '../lib/auth';
import { useDataMaybe } from '../lib/data';
import { DEMO, mainSite } from '../lib/config';
import { Shards } from './Bits';

/* ---------- Small shared pieces ---------- */

const base = 'inline-flex items-center justify-center gap-2 rounded-[10px] font-semibold [font-stretch:108%] transition-[background-color,color,border-color,transform,box-shadow] duration-150 hover:-translate-y-px hover:shadow-[0_12px_24px_-16px_rgba(21,29,71,0.7)] active:translate-y-px disabled:pointer-events-none disabled:opacity-50';
export const btn = {
  gold: `${base} min-h-11 px-5 text-[15px] bg-gold text-navy-900 hover:bg-[#f2c45e]`,
  navy: `${base} min-h-11 px-5 text-[15px] bg-blue text-white hover:bg-navy-700`,
  quiet: `${base} min-h-10 px-4 text-[14px] border border-line bg-white text-ink hover:border-ink`,
  light: `${base} min-h-11 px-5 text-[15px] border border-white/35 text-white hover:border-white hover:bg-white/5`,
  link: 'font-semibold text-blue underline-offset-4 hover:underline',
};

export function Logo({ light = false, className = 'h-[52px]' }: { light?: boolean; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <span className={`whitespace-nowrap font-wide text-lg font-black ${light ? 'text-white' : 'text-navy-900'}`}>SBHS FBLA</span>;
  }
  return <img src={light ? mainSite.logoLight : mainSite.logo} alt="South Brunswick High School FBLA" className={`${className} w-auto select-none object-contain`} draggable={false} onError={() => setFailed(true)} />;
}

export function Bar({ pct, tone }: { pct: number | null; tone?: 'auto' | 'navy' }) {
  const v = pct ?? 0;
  const color = tone === 'navy' ? 'bg-blue' : pct === null ? 'bg-line' : v >= 80 ? 'bg-good' : v >= 60 ? 'bg-gold' : 'bg-bad';
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-navy-100" role="presentation">
      <div className={`h-full rounded-full ${color} transition-[width] duration-500`} style={{ width: `${pct === null ? 0 : Math.max(3, v)}%` }} />
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'bad' | 'gold'; children: ReactNode }) {
  const cls = tone === 'bad' ? 'border-bad/20 bg-bad-100 text-bad' : tone === 'gold' ? 'border-gold-300 bg-gold-100 text-ink' : 'border-blue/15 bg-blue-50 text-navy-800';
  return <div className={`rounded-[10px] border px-4 py-3 text-[15px] font-medium ${cls}`} role={tone === 'bad' ? 'alert' : 'status'}>{children}</div>;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 py-16 text-ink-2" role="status">
      <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-blue border-t-transparent" />
      <span className="font-medium">{label}</span>
    </div>
  );
}

export function BackLink({ to, label, className = '' }: { to: string; label: string; className?: string }) {
  return (
    <Link to={to} className={`inline-flex items-center gap-1.5 text-[14px] font-semibold text-ink-2 hover:text-blue ${className}`}>
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M13 8H4M8 3.5 3.5 8 8 12.5" /></svg>
      {label}
    </Link>
  );
}

/** The chapter site's page band: light, with a slanted bottom edge and the FBLA mark faintly on the right. */
export function PageHead({ title, sub, right, back }: { title: string; sub?: ReactNode; right?: ReactNode; back?: { to: string; label: string } }) {
  return (
    <div className="bleed cut-edge relative -mt-8 mb-10 overflow-hidden bg-mist [--cut:28px] sm:[--cut:44px] short:mb-7">
      <Shards tone="quiet" className="pointer-events-none absolute -bottom-20 -right-16 w-[20rem] sm:-bottom-24 sm:right-[6%] sm:w-[26rem]" />
      <div className="relative mx-auto max-w-6xl px-5 pb-14 pt-9 sm:px-8 sm:pb-[4.5rem] sm:pt-11 short:pb-12 short:pt-7">
        {back && <BackLink to={back.to} label={back.label} className="mb-3" />}
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div className="min-w-0 animate-rise">
            <h1 className="display text-[clamp(34px,4.4vw,54px)] text-navy-900">{title}</h1>
            {sub && <p className="mt-3 max-w-[60ch] text-[17px] text-ink-2">{sub}</p>}
          </div>
          {right}
        </div>
      </div>
    </div>
  );
}

function ExternalIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M6 3H3v10h10v-3M9 2h5v5M14 2 7 9" />
    </svg>
  );
}
export function External({ href, children, className = '' }: { href: string; children: ReactNode; className?: string }) {
  return <a href={href} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 ${className}`}>{children}<ExternalIcon /></a>;
}

/* ---------- Layout ---------- */

function useNav() {
  const data = useOptionalAdmin();
  return [
    { to: '/practice', label: 'Tests' },
    { to: '/present', label: 'Presentations' },
    { to: '/roleplay', label: 'Role plays' },
    { to: '/progress', label: 'Progress' },
    ...(data?.admin ? [{ to: '/admin', label: 'Admin' }] : []),
  ];
}

function Header() {
  const { status, profile, signOut } = useAuth();
  const nav = useNav();
  const location = useLocation();
  const [scrolled, setScrolled] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const signedIn = status === 'signedIn';

  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 8);
      if (Math.abs(y - last) < 6) return;
      setHidden(y > 160 && y > last);
      last = y;
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => { setOpen(false); }, [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const show = !hidden || open;
  const avatar = profile && (profile.picture
    ? <img src={profile.picture} alt="" className="h-9 w-9 rounded-full" referrerPolicy="no-referrer" />
    : <span className="grid h-9 w-9 place-items-center rounded-full bg-navy-900 text-sm font-bold text-gold">{profile.givenName.slice(0, 1) || '?'}</span>);

  return (
    <header
      onFocusCapture={() => setHidden(false)}
      className={`sticky top-0 z-50 w-full border-t-[3px] border-gold bg-white/90 backdrop-blur-md transition-[transform,box-shadow] duration-300 ease-out ${show ? '' : '-translate-y-full'}`}
      style={{ boxShadow: scrolled ? '0 1px 0 0 var(--color-line), 0 8px 24px -20px rgba(21,29,71,0.35)' : '0 1px 0 0 var(--color-line)' }}
    >
      <div className="mx-auto flex h-[72px] max-w-6xl items-center justify-between gap-6 px-5 sm:px-8 lg:h-[80px] short:lg:h-[70px]">
        <Link to="/" className="flex shrink-0 items-center gap-3.5" aria-label="FBLA Prep home">
          <Logo className="h-[50px] lg:h-[58px] short:lg:h-[50px]" />
          <span className="h-9 w-px bg-line" aria-hidden="true" />
          <span className="display text-[22px] text-navy-900">Prep</span>
        </Link>
        {signedIn && (
          <nav className="hidden items-stretch gap-0.5 self-stretch lg:flex xl:gap-1" aria-label="Main">
            {nav.map((n) => (
              <NavLink key={n.to} to={n.to} className={({ isActive }) => `group relative flex items-center whitespace-nowrap px-3 text-[15px] font-semibold [font-stretch:106%] xl:px-4 ${isActive ? 'text-ink' : 'text-ink-2'}`}>
                {({ isActive }) => (
                  <>
                    <span className="transition-colors group-hover:text-ink">{n.label}</span>
                    <span aria-hidden="true" className={`absolute inset-x-3 bottom-0 h-[3px] origin-left bg-gold transition-transform duration-200 xl:inset-x-4 ${isActive ? 'scale-x-100' : 'scale-x-0'}`} />
                  </>
                )}
              </NavLink>
            ))}
          </nav>
        )}
        {signedIn && profile && (
          <div className="hidden items-center gap-3 lg:flex">
            {avatar}
            <button onClick={signOut} className={btn.quiet}>Sign out</button>
          </div>
        )}
        {signedIn && (
          <button type="button" className="inline-flex h-10 w-10 items-center justify-center rounded-full text-navy-900 hover:bg-navy-100 lg:hidden"
            aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} aria-controls="mobile-menu" onClick={() => setOpen((o) => !o)}>
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              {open ? <path d="M18 6 6 18M6 6l12 12" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
        )}
        {!signedIn && (
          <External href={mainSite.home} className="hidden text-[15px] font-semibold text-ink-2 hover:text-ink sm:inline-flex">Chapter site</External>
        )}
      </div>
      {signedIn && (
        <div id="mobile-menu" inert={!open} className={`overflow-hidden transition-[max-height,opacity] duration-300 ease-in-out lg:hidden ${open ? 'max-h-[30rem] opacity-100' : 'max-h-0 opacity-0'}`}>
          <div className="mx-auto flex max-w-6xl flex-col gap-1 px-5 pb-6 pt-2 sm:px-8">
            {nav.map((n) => (
              <NavLink key={n.to} to={n.to}
                className={({ isActive }) => `flex items-center rounded-[10px] px-4 py-3 text-lg font-semibold text-ink [font-stretch:108%] ${isActive ? 'bg-mist shadow-[inset_3px_0_0_var(--color-gold)]' : ''}`}>
                {n.label}
              </NavLink>
            ))}
            {profile && (
              <div className="mt-3 flex items-center justify-between gap-3 px-1">
                <span className="flex items-center gap-3 font-semibold">{avatar}{profile.givenName}</span>
                <button onClick={signOut} className={btn.quiet}>Sign out</button>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
}

/** The header renders outside the data provider when signed out, so read admin status defensively. */
function useOptionalAdmin(): { admin: boolean } | null {
  const d = useDataMaybe();
  return d?.data ? { admin: d.data.me.admin } : null;
}

function Footer() {
  const { status } = useAuth();
  const nav = useNav();
  const link = 'text-[15px] font-semibold text-white/85 underline-offset-4 transition-colors [font-stretch:106%] hover:text-white hover:underline';
  return (
    <footer className="relative mt-auto overflow-hidden bg-navy-900">
      <Shards tone="night" className="pointer-events-none absolute -bottom-28 -right-24 w-[26rem] opacity-30 sm:w-[34rem]" />
      <div className="relative mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-14">
        <div className="flex flex-col gap-8 md:flex-row md:items-end md:justify-between">
          <Link to="/" aria-label="FBLA Prep home"><Logo light className="h-20" /></Link>
          <nav aria-label="Footer">
            <ul className="flex flex-wrap gap-x-7 gap-y-3">
              {status === 'signedIn' && nav.map((n) => <li key={n.to}><Link to={n.to} className={link}>{n.label}</Link></li>)}
              <li><External href={mainSite.home} className={link}>Chapter site</External></li>
            </ul>
          </nav>
        </div>
        <div className="mt-10 h-px bg-white/12" />
        <p className="mt-5 text-sm text-white/60">© {new Date().getFullYear()} SBHS FBLA</p>
      </div>
    </footer>
  );
}

/** Focus mode: tests and presentations hide the site menu and footer so everything fits on one screen. */
const FocusContext = createContext<(on: boolean) => void>(() => {});
export function useFocusMode(on: boolean) {
  const set = useContext(FocusContext);
  useEffect(() => { set(on); return () => set(false); }, [on, set]);
}

export function Layout() {
  const [focus, setFocus] = useState(false);
  return (
    <FocusContext.Provider value={setFocus}>
      <div className="@container flex min-h-dvh flex-col overflow-x-clip">
        {DEMO && !focus && (
          <div className="bg-gold px-5 py-1.5 text-center text-[13px] font-semibold text-navy-900">Demo mode</div>
        )}
        {!focus && <Header />}
        <main className={focus ? 'w-full flex-1' : 'mx-auto w-full max-w-6xl flex-1 px-5 pb-20 pt-8 sm:px-8'}>
          <Suspense fallback={<Loading />}><Outlet /></Suspense>
        </main>
        {!focus && <Footer />}
      </div>
    </FocusContext.Provider>
  );
}
