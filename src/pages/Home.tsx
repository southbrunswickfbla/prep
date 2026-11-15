import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { CLIENT_ID, DEMO, RCE_TESTING_DATE } from '../lib/config';
import { daysUntil, eventMastery } from '../lib/format';
import { Bar, btn, Loading, Notice } from '../components/Layout';
import { AnswerSheet, ModeTiles, ScorePip } from '../components/Bits';

function Countdown() {
  const days = daysUntil(RCE_TESTING_DATE);
  if (days < 0) return null;
  return (
    <div className="cut inline-flex items-center gap-3 bg-gold py-2.5 pl-4 pr-5 text-navy-950">
      <span className="font-wide text-[34px] font-black leading-none tabular-nums">{days}</span>
      <span className="text-[15px] font-black leading-tight">{days === 0 ? 'RCE is today' : `${days === 1 ? 'day' : 'days'} to RCE`}</span>
    </div>
  );
}

const MODES = [
  { to: '/practice', count: '45', title: 'Tests' },
  { to: '/present', count: '32', title: 'Presentations' },
  { to: '/roleplay', count: '12', title: 'Role plays' },
];

export function Landing() {
  const { renderButton, demoSignIn, error, status } = useAuth();
  const btnRef = useRef<HTMLDivElement>(null);
  useEffect(() => { renderButton(btnRef.current); }, [renderButton, status]);

  return (
    <div>
      <section className="ledger cut-lg grid gap-10 overflow-hidden px-6 py-12 pl-[72px] text-white sm:px-10 sm:pl-[100px] lg:grid-cols-[1fr_auto] lg:items-center lg:py-12 short:py-8">
        <div className="animate-rise">
          <h1 className="font-wide text-[clamp(40px,6.2vw,80px)] font-black leading-[0.9] tracking-[-0.03em]">Practice like<br />it’s RCE.</h1>
          <div className="mt-8">
            {DEMO
              ? <button className={btn.gold} onClick={demoSignIn}>Try the demo</button>
              : CLIENT_ID ? <div ref={btnRef} className="min-h-[44px]" /> : null}
          </div>
          {error && <div className="mt-5 max-w-xl"><Notice tone="bad">{error}</Notice></div>}
          <div className="mt-10"><Countdown /></div>
        </div>
        <div className="hidden pr-4 lg:block"><AnswerSheet /></div>
      </section>

      <div className="mt-6"><ModeTiles modes={MODES} /></div>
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
      <section className="ledger cut-lg flex flex-wrap items-center justify-between gap-6 px-6 py-7 pl-[72px] text-white sm:px-10 sm:pl-[100px]">
        <h1 className="font-wide text-[clamp(30px,4.4vw,48px)] font-black leading-none tracking-[-0.03em]">Hi, {profile?.givenName || 'there'}.</h1>
        <Countdown />
      </section>

      <div className="mt-6"><ModeTiles modes={MODES} /></div>

      {practiced.length > 0 && (
        <section className="mt-12">
          <h2 className="border-b-[3px] border-navy-900 pb-2 font-wide text-[19px] font-black text-navy-950">Your tests</h2>
          <ul className="grid md:grid-cols-2 md:gap-x-10">
            {practiced.map(({ e, m, missed }) => (
              <li key={e.id} className="border-b border-line py-3.5">
                <div className="flex items-center justify-between gap-4">
                  <Link to={`/practice/${e.id}`} className="min-w-0 truncate text-[16px] font-bold text-navy-950 hover:text-blue">{e.name}</Link>
                  <ScorePip pct={m.pct} />
                </div>
                <div className="mt-2 flex items-center gap-4">
                  <div className="flex-1"><Bar pct={m.pct} /></div>
                  <Link to={`/practice/${e.id}?go=weak`} className="text-[13px] font-bold text-blue hover:underline">Weak spots</Link>
                  {missed > 0 && <Link to={`/practice/${e.id}?go=review`} className="text-[13px] font-bold text-blue hover:underline">{missed} missed</Link>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
