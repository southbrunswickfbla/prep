import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, errorText } from '../lib/api';
import { useCached } from '../lib/cache';
import { useData } from '../lib/data';
import { clock, eventMastery, LETTERS, LEVEL_LABEL, savedLevel, shortDate, topicMastery } from '../lib/format';
import { Bar, btn, Loading, Notice, PageHead } from '../components/Layout';
import { ScoreHero } from '../components/Bits';
import { beginSession } from './Practice';
import type { Results as ResultsT } from '../types';

export function Results() {
  const { sessionId = '' } = useParams();
  const navigate = useNavigate();
  const [first] = useState<ResultsT | null>(() => {
    try { return JSON.parse(sessionStorage.getItem('fblaprep.results.' + sessionId) || 'null') as ResultsT | null; } catch { return null; }
  });
  const cached = useCached<ResultsT>(first ? null : 'results.' + sessionId, () => api.results(sessionId), false);
  const res = first || cached.data || null;
  const [error, setError] = useState('');
  useEffect(() => { if (cached.error) setError(cached.error); }, [cached.error]);
  const [show, setShow] = useState<'missed' | 'all'>('missed');
  const [starting, setStarting] = useState(false);


  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!res) return <Loading label="Loading results…" />;

  const weakest = [...res.byTopic].sort((a, b) => a.correct / a.total - b.correct / b.total)[0];
  const missed = res.review.filter((r) => !r.correct);
  const items = show === 'missed' ? missed : res.review;

  async function drill(topic?: string) {
    setStarting(true);
    try {
      await beginSession(res!.eventId, topic ? 'drill' : 'weak', res!.level || savedLevel(res!.eventId), topic);
      navigate('/session');
    } catch (e) { setError(errorText(e)); setStarting(false); }
  }

  return (
    <div className="animate-rise">
      <ScoreHero pct={res.pct} title={res.eventName} line={`${res.correct}/${res.total} · ${clock(res.seconds)}`} />

      <div className="mt-8 flex flex-wrap gap-3">
        {weakest && weakest.correct < weakest.total && (
          <button className={btn.gold} disabled={starting} onClick={() => drill(weakest.topic)}>{starting ? 'Starting…' : `Drill ${weakest.topic}`}</button>
        )}
        {missed.length > 0 && <Link to={`/practice/${res.eventId}?go=review`} className={btn.quiet}>Mistakes</Link>}
        <Link to={`/practice/${res.eventId}`} className={btn.quiet}>Done</Link>
      </div>

      <section className="mt-12">
        <h2 className="font-semiwide text-[24px] font-bold text-ink">By topic</h2>
        <div className="cut mt-4 divide-y divide-line bg-white">
          {[...res.byTopic].sort((a, b) => a.correct / a.total - b.correct / b.total).map((t) => {
            const pct = Math.round((t.correct / t.total) * 100);
            return (
              <div key={t.topic} className="grid items-center gap-3 px-5 py-4 sm:grid-cols-[1fr_240px_70px]">
                <span className="font-bold text-navy-950">{t.topic}</span>
                <Bar pct={pct} />
                <span className="text-right text-[14px] font-bold text-ink-2">{t.correct}/{t.total}</span>
              </div>
            );
          })}
        </div>
      </section>

      <section className="mt-12">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex gap-1">
            {(['missed', 'all'] as const).map((k) => (
              <button key={k} onClick={() => setShow(k)} aria-pressed={show === k}
                className={`rounded-full border px-4 py-2 text-[14px] font-semibold transition-colors ${show === k ? 'border-navy-900 bg-navy-900 text-white' : 'border-line bg-white text-ink-2 hover:border-ink hover:text-ink'}`}>
                {k === 'missed' ? `Missed (${missed.length})` : `All (${res.review.length})`}
              </button>
            ))}
          </div>
        </div>
        {items.length === 0 && <p className="mt-4 text-ink-2">None.</p>}
        <ol className="mt-4 grid gap-4">
          {items.map((r) => (
            <li key={r.id} className="cut bg-white p-6">
              <p className="font-semiwide text-[17px] font-semibold text-ink"><span className="text-ink-3">{res.review.indexOf(r) + 1}. </span>{r.stem}</p>
              <ul className="mt-3 grid gap-1.5">
                {r.choices.map((c, i) => (
                  <li key={i} className={`flex gap-3 rounded-[10px] px-3 py-2 text-[15px] ${i === r.answer ? 'bg-good-100 font-semibold' : i === r.chosen ? 'bg-bad-100' : ''}`}>
                    <b className="w-4">{LETTERS[i]}</b>
                    <span>{c}{i === r.chosen ? <b className="ml-2 text-[12px] text-ink-3">YOU</b> : null}</span>
                  </li>
                ))}
              </ul>
              {r.explanation && <p className="mt-3 text-[15px] text-ink-2">{r.explanation}</p>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

export function Progress() {
  const { data, loading, error } = useData();
  if (loading && !data) return <Loading />;
  if (error && !data) return <Notice tone="bad">{error}</Notice>;
  if (!data) return null;
  const practiced = data.events.filter((e) => eventMastery(data.mastery, e.id).attempts > 0);

  return (
    <div className="animate-rise">
      <PageHead title="Progress" />
      {practiced.length === 0 && <Link to="/practice" className={btn.navy}>Start a test</Link>}
      <div className="grid gap-6">
        {practiced.map((e) => {
          const m = eventMastery(data.mastery, e.id);
          return (
            <section key={e.id} className="cut bg-white p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <Link to={`/practice/${e.id}`} className="font-semiwide text-xl font-bold text-ink hover:text-blue">{e.name}</Link>
                <span className="display text-[34px] tabular-nums text-navy-900">{m.pct}%</span>
              </div>
              {data.bests.some((b) => b.eventId === e.id) && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {(['rce', 'slc', 'nlc'] as const).map((l) => {
                    const b = data.bests.find((x) => x.eventId === e.id && x.level === l);
                    return b ? <span key={l} className="rounded-full bg-blue-50 px-2.5 py-1 text-[12px] font-semibold text-navy-800">{LEVEL_LABEL[l]} best {b.best}%</span> : null;
                  })}
                </div>
              )}
              <div className="mt-4 grid gap-3">
                {e.topics.map((t) => {
                  const tm = topicMastery(data.mastery, e.id, t.name);
                  return (
                    <div key={t.name} className="grid items-center gap-2 sm:grid-cols-[1fr_260px_90px]">
                      <span className="text-[15px] font-semibold">{t.name}</span>
                      <Bar pct={tm.pct} />
                      <span className="text-right text-[13px] font-bold text-ink-2">{tm.pct === null ? '' : `${tm.pct}%`}</span>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {data.recent.length > 0 && (
        <section className="mt-12">
          <h2 className="font-semiwide text-[24px] font-bold text-ink">History</h2>
          <div className="cut mt-4 overflow-x-auto bg-white">
            <table className="w-full border-collapse text-left text-[15px]">
              <thead><tr className="border-b border-line bg-mist text-[13px] text-ink-2">
                <th className="px-4 py-3 font-semibold">Date</th><th className="px-4 py-3 font-semibold">Event</th><th className="px-4 py-3 text-right font-semibold">Score</th>
              </tr></thead>
              <tbody>
                {data.recent.map((r) => (
                  <tr key={r.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-3">{shortDate(r.submitted)}</td>
                    <td className="px-4 py-3"><Link to={`/results/${r.id}`} className="font-semibold text-ink hover:text-blue">{r.eventName}</Link></td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums">{r.pct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
