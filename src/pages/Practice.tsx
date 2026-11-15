import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useData } from '../lib/data';
import { api, errorText } from '../lib/api';
import { mainSite } from '../lib/config';
import { eventMastery, LEVEL_LABEL, LEVELS, plural, savedLevel, saveLevel, topicMastery } from '../lib/format';
import { CONNECT_URL, STUDY_LABEL, STUDY_LINKS } from '../data/studyLinks';
import { Bar, btn, External, Loading, Notice, PageHead } from '../components/Layout';
import { RowSections, ScorePip } from '../components/Bits';
import type { Level, Mode, StartRes } from '../types';

export const SESSION_KEY = 'fblaprep.session';

/** Starts a practice session and saves it so the session page (and a reload) can pick it up. */
export async function beginSession(eventId: string, mode: Mode, level: Level, topic?: string): Promise<StartRes> {
  const res = await api.start(eventId, mode, level, topic);
  if (!res.questions.length) throw new Error('No questions yet. Try again soon.');
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ start: res, answers: {}, checked: {}, review: [], index: 0, startedAt: Date.now() }));
  return res;
}

const ORDER = ['Objective tests', '9th & 10th grade tests', 'Role play tests', 'Presentation events with a test'];
const rank = (g: string) => (ORDER.indexOf(g) < 0 ? 99 : ORDER.indexOf(g));

export function EventList() {
  const { data, loading, error } = useData();
  const [q, setQ] = useState('');
  if (loading && !data) return <Loading label="Loading tests…" />;
  if (error && !data) return <Notice tone="bad">{error}</Notice>;
  if (!data) return null;

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = data.events.filter((e) => words.every((w) => `${e.name} ${e.category}`.toLowerCase().includes(w)));
  const groups = [...new Set(list.map((e) => e.category || 'Other'))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));

  return (
    <div>
      <PageHead
        title="Tests"
        right={<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tests" aria-label="Search tests" className="w-72 max-w-full px-4 py-2.5 text-[15px]" />}
      />
      {data.events.length === 0 && <Notice>No tests yet.</Notice>}
      {data.events.length > 0 && list.length === 0 && <p className="text-ink-2">No tests match “{q}”.</p>}
      <RowSections sections={groups.map((g) => ({
        title: g,
        rows: list.filter((e) => (e.category || 'Other') === g).map((e) => {
          const m = eventMastery(data.mastery, e.id);
          const best = LEVELS.map((l) => data.bests.find((b) => b.eventId === e.id && b.level === l.id)).filter(Boolean).pop();
          return {
            key: e.id, to: `/practice/${e.id}`, name: e.name, dim: !e.topics.length,
            meta: !e.topics.length ? 'Loading topics' : best ? `${best.level.toUpperCase()} test best ${best.best}%` : m.attempts ? `${plural(m.attempts, 'question')} answered` : `${plural(e.topics.length, 'topic')}`,
            right: <ScorePip pct={m.pct} />,
          };
        }),
      }))} />
    </div>
  );
}

function LevelPicker({ value, onChange }: { value: Level; onChange: (l: Level) => void }) {
  const current = LEVELS.find((l) => l.id === value)!;
  return (
    <div>
      <div role="radiogroup" aria-label="Level" className="inline-grid grid-cols-3 border-[1.5px] border-navy-900">
        {LEVELS.map((l) => {
          const on = value === l.id;
          return (
            <button key={l.id} role="radio" aria-checked={on} onClick={() => onChange(l.id)}
              className={`px-5 py-2 font-wide text-[15px] font-black transition-colors ${on ? 'bg-navy-900 text-gold' : 'bg-white text-navy-900 hover:bg-navy-100'}`}>
              {l.label}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-[13px] text-ink-2">{current.name} · {current.desc}</p>
    </div>
  );
}

export function EventDetail() {
  const { eventId = '' } = useParams();
  const [params] = useSearchParams();
  const { data, loading, error } = useData();
  const navigate = useNavigate();
  const [level, setLevel] = useState<Level>(() => savedLevel(eventId));
  const [starting, setStarting] = useState('');
  const [startError, setStartError] = useState('');
  const auto = useRef(false);

  const event = data?.events.find((e) => e.id === eventId);
  const practiced = useMemo(() => (data && event ? eventMastery(data.mastery, event.id).attempts : 0), [data, event]);
  const missed = data?.missed.find((m) => m.eventId === eventId)?.count || 0;

  function pickLevel(l: Level) { setLevel(l); saveLevel(eventId, l); }

  async function start(mode: Mode, topic?: string) {
    if (!event) return;
    setStarting(mode + (topic || '')); setStartError('');
    try { await beginSession(event.id, mode, level, topic); navigate('/session'); }
    catch (e) { setStartError(errorText(e)); setStarting(''); }
  }

  // Links like /practice/accounting?go=weak start right away.
  useEffect(() => {
    const go = params.get('go');
    if (event && !auto.current && (go === 'weak' || go === 'drill' || go === 'review')) { auto.current = true; void start(go); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <Notice tone="bad">{error}</Notice>;
  if (!data) return null;
  if (!event) return <Notice tone="bad">That event isn’t available. <Link to="/practice" className={btn.link}>See all events</Link></Notice>;

  const ready = event.topics.length > 0;
  const study = STUDY_LINKS[event.name];
  const bests = data.bests.filter((b) => b.eventId === event.id);
  const lv = LEVEL_LABEL[level];
  const modes: { mode: Mode; title: string; body: string; note?: string; disabled?: boolean }[] = [
    { mode: 'drill', title: 'Quick drill', body: '10 questions' },
    { mode: 'weak', title: 'Weak spots', body: 'Your weakest topics', note: practiced ? undefined : 'Do a quick drill first.', disabled: !practiced },
    { mode: 'review', title: 'Mistakes', body: 'Questions you missed', note: missed ? `${missed} waiting` : 'Nothing to review', disabled: !missed },
  ];

  return (
    <div className="animate-rise">
      <PageHead title={event.name} sub={event.category || undefined} back={{ to: '/practice', label: 'Tests' }} />

      {!ready && <Notice>Topics are loading.</Notice>}
      {startError && <div className="mb-5"><Notice tone="bad">{startError}</Notice></div>}
      {starting && <div className="mb-5"><Notice tone="gold">Getting questions ready…</Notice></div>}

      {ready && (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
          <section>
            <div className="cut bg-white p-6 shadow-[inset_0_0_0_1px_var(--color-line)]">
              <LevelPicker value={level} onChange={pickLevel} />
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <button className={`${btn.gold} justify-between py-3.5`} disabled={!!starting} onClick={() => start('drill')}>
                  <span className="text-left"><span className="block">{starting === 'drill' ? 'Starting…' : 'Quick drill'}</span><span className="block text-[12px] font-semibold text-navy-900/75">10 questions</span></span>
                  <span aria-hidden="true">→</span>
                </button>
                <button className={`${btn.navy} justify-between py-3.5`} disabled={!!starting || event.bank < 10} onClick={() => start('full')}>
                  <span className="text-left"><span className="block">{starting === 'full' ? 'Starting…' : `Full ${lv} test`}</span><span className="block text-[12px] font-semibold text-navy-200">{event.bank >= 100 ? '100 questions, 50 minutes' : event.bank >= 10 ? `${Math.min(100, event.bank)} questions so far` : 'Not ready yet'}</span></span>
                  <span aria-hidden="true">→</span>
                </button>
              </div>
              <ul className="mt-4 divide-y divide-line border-t border-line">
                {modes.filter((m) => m.mode !== 'drill').map((m) => (
                  <li key={m.mode} className="flex items-center justify-between gap-3 py-3">
                    <span className="min-w-0"><span className="block font-bold text-navy-950">{m.title}</span><span className="block text-[13px] text-ink-2">{m.note || m.body}</span></span>
                    <button className={btn.quiet} disabled={!!starting || m.disabled} onClick={() => start(m.mode)}>{starting === m.mode ? 'Starting…' : 'Start'}</button>
                  </li>
                ))}
              </ul>
              {bests.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {LEVELS.filter((l) => bests.some((b) => b.level === l.id)).map((l) => {
                    const b = bests.find((x) => x.level === l.id)!;
                    return <span key={l.id} className="bg-navy-100 px-2 py-1 text-[12px] font-bold text-navy-900">{l.label} test best {b.best}%, last {b.last}%</span>;
                  })}
                </div>
              )}
            </div>
            <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-[14px]">
              {event.guide && <External href={event.guide} className={btn.link}>Guidelines</External>}
              {study && <External href={study.url} className={btn.link}>{STUDY_LABEL[study.kind]}</External>}
              <External href={CONNECT_URL} className={btn.link}>Sample questions</External>
              <External href={mainSite.competitions(event.name)} className={btn.link}>Chapter site</External>
            </div>
          </section>

          <section>
            <div className="flex items-baseline justify-between border-b-[3px] border-navy-900 pb-2">
              <h2 className="font-wide text-[18px] font-black text-navy-950">Topics</h2>
            </div>
            <ul className="divide-y divide-line">
              {event.topics.map((t) => {
                const m = topicMastery(data.mastery, event.id, t.name);
                return (
                  <li key={t.name} className="py-3">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 font-bold text-navy-950">{t.name}</span>
                      <span className="shrink-0 text-[13px] font-bold tabular-nums text-ink-2">{m.pct === null ? 'Not tried' : `${m.pct}%`}</span>
                    </div>
                    <div className="mt-2 flex items-center gap-4">
                      <div className="flex-1"><Bar pct={m.pct} /></div>
                      <Link to={`/study/${event.id}/${encodeURIComponent(t.name)}`} className="text-[13px] font-bold text-blue hover:underline">Study</Link>
                      <button className="text-[13px] font-bold text-blue hover:underline disabled:opacity-40" disabled={!!starting} onClick={() => start('drill', t.name)}>
                        {starting === 'drill' + t.name ? 'Starting…' : 'Drill'}
                      </button>
                    </div>
                    {t.items ? <div className="mt-1 text-[12px] text-ink-3">{t.items} on the test</div> : null}
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}
