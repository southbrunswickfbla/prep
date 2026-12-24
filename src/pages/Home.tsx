import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { CLIENT_ID, DEMO, RCE_TESTING_DATE } from '../lib/config';
import { afterRce, daysUntil, eventMastery } from '../lib/format';
import { Bar, btn, Loading, Notice } from '../components/Layout';
import { ModeTiles, ScorePip, Shards } from '../components/Bits';

/** White card with one cut corner, like the chapter site's "Next up" panel. */
function Countdown({ compact = false }: { compact?: boolean }) {
  const days = daysUntil(RCE_TESTING_DATE);
  if (days < 0) return null;
  return (
    <aside className={`cut-corner relative animate-rise bg-white shadow-[0_30px_60px_-30px_rgba(0,0,0,0.6)] [animation-delay:120ms] ${compact ? 'px-6 py-5 [--cut:26px]' : 'p-7 [--cut:34px]'}`}>
      <h2 className="text-[17px] font-bold text-ink [font-stretch:112%]">RCE testing</h2>
      {days === 0
        ? <p className={`display mt-2 text-navy-900 ${compact ? 'text-[44px]' : 'text-[64px]'}`}>Today</p>
        : (
          <p className="mt-2 flex items-end gap-2.5">
            <span className={`display tabular-nums text-navy-900 ${compact ? 'text-[56px]' : 'text-[88px]'}`}>{days}</span>
            <span className={`font-semibold text-ink-2 ${compact ? 'pb-1 text-[15px]' : 'pb-2 text-[17px]'}`}>{days === 1 ? 'day left' : 'days left'}</span>
          </p>
        )}
    </aside>
  );
}

const MODES = [
  { to: '/practice', count: '45', title: 'Tests' },
  { to: '/present', count: '32', title: 'Presentations' },
  { to: '/roleplay', count: '12', title: 'Role plays' },
];

/** Shown over the open page when the sign-in runs out: nothing on the page is lost. */
export function SignInAgain() {
  const { renderButton, signOut, error } = useAuth();
  const btnRef = useRef<HTMLDivElement>(null);
  useEffect(() => { renderButton(btnRef.current); }, [renderButton]);
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-navy-950/55 p-5 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="signin-again">
      <div className="cut-corner w-full max-w-sm animate-rise bg-white p-7 shadow-[0_30px_60px_-30px_rgba(0,0,0,0.6)] [--cut:28px]">
        <h2 id="signin-again" className="display text-[30px] text-navy-900">Sign in again</h2>
        <p className="mt-3 text-[16px] text-ink-2">Your answers are saved. Sign in to keep going.</p>
        <div ref={btnRef} className="mt-6 min-h-[44px]" />
        {error && <div className="mt-4"><Notice tone="bad">{error}</Notice></div>}
        <button onClick={signOut} className={`${btn.link} mt-5 text-[14px]`}>Sign out instead</button>
      </div>
    </div>
  );
}

export function Landing() {
  const { renderButton, demoSignIn, error, status } = useAuth();
  const btnRef = useRef<HTMLDivElement>(null);
  useEffect(() => { renderButton(btnRef.current); }, [renderButton, status]);

  return (
    <div>
      <section className="ledger bleed cut-edge relative -mt-8 overflow-hidden [--cut:48px] sm:[--cut:96px]">
        <Shards tone="night" assemble className="pointer-events-none absolute -bottom-24 -right-28 w-[30rem] sm:w-[40rem] lg:-bottom-10 lg:-right-20 lg:w-[50rem]" />
        <div className="relative mx-auto grid max-w-6xl gap-12 px-5 pb-28 pt-14 sm:px-8 sm:pb-36 sm:pt-20 lg:grid-cols-[1.2fr_0.8fr] lg:items-center lg:gap-14 short:pb-24 short:pt-10">
          <div className="animate-rise">
            <h1 className="display text-[clamp(2.75rem,min(8vw,12vh),5.75rem)] text-white">Practice like it’s {afterRce() ? 'SLC' : 'RCE'}.</h1>
            <p className="mt-4 text-xl font-semibold text-gold [font-stretch:115%] sm:text-2xl">FBLA Prep</p>
            <div className="mt-9 short:mt-7">
              {DEMO
                ? <button className={btn.gold} onClick={demoSignIn}>Try the demo</button>
                : CLIENT_ID ? <div ref={btnRef} className="min-h-[44px]" /> : null}
            </div>
            {error && <div className="mt-5 max-w-xl"><Notice tone="bad">{error}</Notice></div>}
          </div>
          <div className="lg:justify-self-end lg:w-[340px]"><Countdown /></div>
        </div>
      </section>

      <section className="pt-14 sm:pt-16"><ModeTiles modes={MODES} /></section>
    </div>
  );
}

export function Dashboard() {
  const { profile } = useAuth();
  const { data, loading, error } = useData();
  if (loading && !data) return <Loading label="Loading…" />;
  if (error && !data) return <Notice tone="bad">{error}</Notice>;
  if (!data) return null;

  const practiced = data.events
    .map((e) => ({ e, m: eventMastery(data.mastery, e.id), last: data.recent.find((r) => r.eventId === e.id)?.submitted || '', missed: data.missed.find((x) => x.eventId === e.id)?.count || 0 }))
    .filter((x) => x.m.attempts > 0)
    .sort((a, b) => b.last.localeCompare(a.last));

  return (
    <div>
      <section className="ledger bleed cut-edge relative -mt-8 overflow-hidden [--cut:40px] sm:[--cut:72px]">
        <Shards tone="night" assemble className="pointer-events-none absolute -bottom-24 -right-20 w-[24rem] sm:w-[34rem] lg:-bottom-16 lg:right-[2%] lg:w-[38rem]" />
        <div className="relative mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-8 px-5 pb-20 pt-12 sm:px-8 sm:pb-28 sm:pt-14 short:pb-20 short:pt-9">
          <h1 className="display animate-rise text-[clamp(44px,6.4vw,80px)] text-white">Hi, {profile?.givenName || 'there'}.</h1>
          <div className="w-full sm:w-[260px]"><Countdown compact /></div>
        </div>
      </section>

      <div className="pt-12 short:pt-9"><ModeTiles modes={MODES} /></div>

      {practiced.length > 0 && (
        <section className="mt-16">
          <h2 className="font-semiwide text-[24px] font-bold text-ink">Your tests</h2>
          <ul className="mt-3 grid border-t border-line md:grid-cols-2 md:gap-x-10">
            {practiced.map(({ e, m, missed }) => (
              <li key={e.id} className="border-b border-line py-4">
                <div className="flex items-center justify-between gap-4">
                  <Link to={`/practice/${e.id}`} className="min-w-0 truncate text-[16px] font-semibold text-ink [font-stretch:106%] hover:text-blue">{e.name}</Link>
                  <ScorePip pct={m.pct} />
                </div>
                <div className="mt-2.5 flex items-center gap-4">
                  <div className="flex-1"><Bar pct={m.pct} /></div>
                  <Link to={`/practice/${e.id}?go=weak`} className="text-[13px] font-semibold text-blue hover:underline">Weak spots</Link>
                  {missed > 0 && <Link to={`/practice/${e.id}?go=review`} className="text-[13px] font-semibold text-blue hover:underline">{missed} missed</Link>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
