import { useCallback, useEffect, useState } from 'react';
import { api, errorText } from '../lib/api';
import { keep, peek } from '../lib/cache';
import { useData } from '../lib/data';
import { LETTERS, plural } from '../lib/format';
import { btn, External, Loading, Notice, PageHead } from '../components/Layout';
import type { AdminOverview, EventSummary, ModelStatus, ProviderStatus, ReadinessRow, Topic, UsageDay } from '../types';

const input = 'w-full px-3 py-2.5 text-[15px]';

function EventEditor({ ev, target, onChanged }: { ev: EventSummary; target: number; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(ev.name);
  const [category, setCategory] = useState(ev.category);
  const [topics, setTopics] = useState<Topic[]>(ev.topics.length ? ev.topics : []);
  const [guide, setGuide] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ tone: 'info' | 'bad'; text: string } | null>(null);

  useEffect(() => { setName(ev.name); setCategory(ev.category); setTopics(ev.topics); }, [ev]);
  const totalWeight = topics.reduce((n, t) => n + (Number(t.weight) || 0), 0);

  async function run(label: string, fn: () => Promise<string | void>) {
    setBusy(label); setMsg(null);
    try { const text = await fn(); if (text) setMsg({ tone: 'info', text }); }
    catch (e) { setMsg({ tone: 'bad', text: errorText(e) }); }
    finally { setBusy(''); }
  }

  const ready = ev.topics.length > 0;
  return (
    <div className="cut bg-white">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-4 text-left">
        <span>
          <span className="block font-semiwide text-[17px] font-extrabold text-navy-950">{ev.name}</span>
          <span className="text-[13px] text-ink-2">{ready ? `${ev.topics.length} topics · ${ev.bank} questions` : 'No topics'}</span>
        </span>
        <span className={`cut-sm px-3 py-1 text-[13px] font-black ${!ready ? 'bg-bad-100 text-bad' : ev.bank >= ev.topics.length * target ? 'bg-good-100 text-good' : 'bg-gold-100 text-navy-950'}`}>
          {!ready ? 'Empty' : ev.bank >= ev.topics.length * target ? 'Full' : 'Filling'}
        </span>
      </button>

      {open && (
        <div className="border-t border-line px-5 pb-6 pt-5">
          {ev.note && <div className="mb-4"><Notice tone={/^(Check|Couldn)/.test(ev.note) ? 'bad' : 'info'}>{ev.note}</Notice></div>}
          {ev.guide && (
            <div className="mb-5 flex flex-wrap items-center gap-3">
              <External href={ev.guide} className={btn.link}>Guidelines</External>
              <button className={btn.quiet} disabled={!!busy} onClick={() => {
                if (ev.topics.length && !window.confirm(`Replace ${ev.name}’s topics?`)) return;
                void run('reload', async () => {
                  const r = await api.admin.reloadTopics(ev.id);
                  setTopics(r.topics);
                  await onChanged();
                  return `Loaded ${plural(r.topics.length, 'topic')}.`;
                });
              }}>{busy === 'reload' ? 'Reading…' : ev.topics.length ? 'Reload topics' : 'Load topics'}</button>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-[13px] font-bold text-ink-2">Name<input className={input} value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="grid gap-1 text-[13px] font-bold text-ink-2">Category<input className={input} value={category} onChange={(e) => setCategory(e.target.value)} /></label>
          </div>

          <h3 className="mt-6 font-semiwide text-[16px] font-extrabold text-navy-950">Topics</h3>
          <div className="mt-3 grid gap-2">
            {topics.map((t, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1.2fr_90px_1.6fr_auto]">
                <input className={input} value={t.name} placeholder="Topic" aria-label="Topic name" onChange={(e) => setTopics(topics.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <input className={input} type="number" min={0} max={100} value={t.weight} aria-label="Weight percent" onChange={(e) => setTopics(topics.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) } : x)))} />
                <input className={input} value={t.objectives || ''} placeholder="Objectives" aria-label="Objectives" onChange={(e) => setTopics(topics.map((x, j) => (j === i ? { ...x, objectives: e.target.value } : x)))} />
                <button className="text-[14px] font-bold text-bad" onClick={() => setTopics(topics.filter((_, j) => j !== i))}>Remove</button>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button className={btn.quiet} onClick={() => setTopics([...topics, { name: '', weight: 0, objectives: '' }])}>Add topic</button>
            <span className={`text-[14px] font-bold ${totalWeight === 100 ? 'text-good' : 'text-bad'}`}>{totalWeight}%</span>
          </div>

          <details className="cut-sm mt-5 bg-paper p-4">
            <summary className="cursor-pointer font-bold text-navy-950">Fill with AI</summary>
            <textarea className={`${input} mt-3 min-h-28`} value={guide} onChange={(e) => setGuide(e.target.value)} placeholder="Paste guidelines text (optional)" />
            <button className={`${btn.navy} mt-3`} disabled={!!busy} onClick={() => run('suggest', async () => {
              const r = await api.admin.suggestTopics(name, guide);
              setTopics(r.topics);
              return `${plural(r.topics.length, 'topic')}. Check, then save.`;
            })}>{busy === 'suggest' ? 'Reading…' : 'Fill'}</button>
          </details>

          <div className="mt-5 flex flex-wrap gap-3">
            <button className={btn.gold} disabled={!!busy || !name.trim()} onClick={() => run('save', async () => {
              const clean = topics.filter((t) => t.name.trim()).map((t) => ({ name: t.name.trim(), weight: Number(t.weight) || 0, objectives: (t.objectives || '').trim() }));
              await api.admin.saveEvent({ id: ev.id, name: name.trim(), category: category.trim(), topics: clean, active: true });
              await onChanged();
              return 'Saved.';
            })}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
            <button className="text-[14px] font-bold text-bad" disabled={!!busy} onClick={() => {
              if (!window.confirm(`Delete ${ev.name}?`)) return;
              void run('delete', async () => { await api.admin.deleteEvent(ev.id); await onChanged(); });
            }}>Delete</button>
          </div>

          {ready && (
            <>
              <h3 className="mt-8 font-semiwide text-[16px] font-extrabold text-navy-950">Questions</h3>
              <div className="mt-3 divide-y divide-line">
                {ev.topics.map((t) => {
                  const n = ev.bankByTopic[t.name] || 0;
                  return (
                    <div key={t.name} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                      <span className="text-[15px] font-semibold">{t.name}</span>
                      <span className="flex items-center gap-3">
                        <span className={`text-[14px] font-bold ${n >= target ? 'text-good' : 'text-ink-2'}`}>{n} / {target}</span>
                        <button className={btn.quiet} disabled={!!busy} onClick={() => run('gen' + t.name, async () => {
                          const r = await api.admin.generate(ev.id, t.name, 10);
                          await onChanged();
                          return `+${r.added} ${t.name}`;
                        })}>{busy === 'gen' + t.name ? 'Writing…' : '+10'}</button>
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
          {msg && <div className="mt-4"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
        </div>
      )}
    </div>
  );
}

function UsagePanel({ days, models = [], providers = [] }: { days: UsageDay[]; models?: ModelStatus[]; providers?: ProviderStatus[] }) {
  const today = days[0];
  const total = (d: UsageDay) => d.labels.reduce((n, l) => n + l.tokens, 0);
  const calls = (d: UsageDay) => d.labels.reduce((n, l) => n + l.calls, 0);
  const speech = (d: UsageDay) => d.labels.reduce((n, l) => n + l.seconds, 0);
  const max = Math.max(1, ...days.map(total));
  const fmt = (n: number) => (n >= 1000000 ? (n / 1000000).toFixed(1) + 'M' : n >= 1000 ? Math.round(n / 1000) + 'k' : String(n));
  return (
    <section className="cut mb-6 bg-white p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="font-semiwide text-xl font-extrabold text-navy-950">AI today</h2>
        <span className="text-[14px] font-bold text-ink-2">{fmt(total(today))} tokens · {calls(today)} calls{speech(today) ? ` · ${Math.round(speech(today) / 60)} min audio` : ''}</span>
      </div>
      {today.labels.length === 0 ? <p className="mt-3 text-ink-2">None yet.</p> : (
        <ul className="mt-3 divide-y divide-line">
          {today.labels.map((l) => (
            <li key={l.label} className="flex justify-between gap-4 py-2 text-[14px]">
              <span className="font-semibold text-navy-950">{l.label}</span>
              <span className="text-ink-2">{l.seconds ? `${Math.round(l.seconds / 60)} min` : fmt(l.tokens)} · {l.calls}</span>
            </li>
          ))}
        </ul>
      )}
      {providers.length > 0 && (
        <div className="mt-5 flex flex-wrap gap-2">
          {providers.map((p) => (
            <span key={p.name} className={`cut-sm px-3 py-1.5 text-[13px] font-bold ${p.spent ? 'bg-bad-100 text-bad' : p.main ? 'bg-navy-900 text-white' : 'bg-navy-100 text-navy-900'}`}>
              {p.name}{p.spent ? ': used up' : ''}
            </span>
          ))}
        </div>
      )}
      {models.length > 0 && (
        <div className="mt-5">
          <ul className="grid gap-2 sm:grid-cols-2">
            {models.map((m) => {
              const use = today.models?.find((x) => x.model === m.model);
              return (
                <li key={m.model} className={`cut-sm flex items-center justify-between gap-3 px-3 py-2 text-[14px] ${m.spent ? 'bg-bad-100' : 'bg-paper'}`}>
                  <span className="min-w-0 truncate"><b className="text-navy-950">{m.model}</b></span>
                  <span className={`shrink-0 text-[13px] font-bold ${m.spent ? 'text-bad' : 'text-ink-2'}`}>{m.spent ? 'Used up' : use ? fmt(use.tokens) : '–'}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <div className="mt-5 flex items-end gap-2" aria-label="Tokens per day, last 7 days">
        {[...days].reverse().map((d) => (
          <div key={d.date} className="flex flex-1 flex-col items-center gap-1">
            <div className="flex h-16 w-full items-end bg-navy-100"><div className="w-full bg-navy-900" style={{ height: `${(total(d) / max) * 100}%` }} title={`${fmt(total(d))} tokens`} /></div>
            <span className="text-[11px] font-bold text-ink-3">{d.date.slice(5).replace('-', '/')}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Admin() {
  const { data, refresh } = useData();
  const [ov, setOv] = useState<AdminOverview | null>(() => peek<AdminOverview>('admin.overview') || null);
  const [error, setError] = useState('');
  const [fbla, setFbla] = useState<{ running: boolean; loaded: number; remaining: number | null; failed: { name: string; error: string }[]; error: string; waiting?: string } | null>(null);

  async function loadAll() {
    const skip: string[] = [];
    let loaded = 0;
    let failed: { id: string; name: string; error: string }[] = [];
    setFbla({ running: true, loaded: 0, remaining: null, failed: [], error: '' });
    let busyRounds = 0;
    try {
      for (let round = 0; round < 80; round++) {
        const r = await api.admin.loadFbla(skip);
        loaded += r.loaded.length;
        failed = failed.concat(r.failed);
        skip.push(...r.failed.map((f) => f.id));
        if (r.daily) {
          setFbla({ running: false, loaded, remaining: r.remaining, failed, error: 'AI limit used up. The rest load tomorrow.' });
          await load();
          break;
        }
        if (r.busy) {
          // Google's AI is overloaded or rate-limited. Wait, then keep going, up to about 10 minutes of waiting.
          busyRounds++;
          if (busyRounds > 10) {
            setFbla({ running: false, loaded, remaining: r.remaining, failed, error: 'AI busy. The rest will load in the background.' });
            break;
          }
          for (let s = 45; s > 0; s--) {
            setFbla({ running: true, loaded, remaining: r.remaining, failed, error: '', waiting: `AI busy. Retrying in ${s}s…` });
            await new Promise((res) => setTimeout(res, 1000));
          }
          continue;
        }
        busyRounds = 0;
        const stop = r.remaining === 0 || (r.loaded.length === 0 && r.failed.length === 0);
        setFbla({ running: !stop, loaded, remaining: r.remaining, failed, error: '' });
        await load();
        if (stop) break;
      }
    } catch (e) {
      setFbla({ running: false, loaded, remaining: null, failed, error: errorText(e) });
    }
    void refresh();
  }

  const [ready, setReady] = useState<ReadinessRow[] | null>(null);
  const [judging, setJudging] = useState<{ ready: number; total: number } | null>(null);
  const [jLoad, setJLoad] = useState<{ running: boolean; text: string; tone: 'gold' | 'bad' } | null>(null);
  const loadJudgingCounts = useCallback(() => {
    api.present.events().then((evs) => setJudging({ ready: evs.filter((e) => e.ready).length, total: evs.length })).catch(() => {});
  }, []);
  useEffect(() => { loadJudgingCounts(); }, [loadJudgingCounts]);

  async function loadAllJudging() {
    const skip: string[] = [];
    let loaded = 0, busyRounds = 0;
    const failed: string[] = [];
    setJLoad({ running: true, text: 'Loading…', tone: 'gold' });
    try {
      for (let round = 0; round < 60; round++) {
        const r = await api.admin.loadJudging(skip);
        loaded += r.loaded.length;
        r.failed.forEach((f) => { skip.push(f.id); failed.push(`${f.name}: ${f.error}`); });
        setJudging({ ready: r.ready, total: r.total });
        if (r.daily) { setJLoad({ running: false, text: 'AI limit used up. The rest load tomorrow.', tone: 'bad' }); return; }
        if (r.busy) {
          if (++busyRounds > 10) { setJLoad({ running: false, text: 'AI busy. The rest will load in the background.', tone: 'bad' }); return; }
          for (let sec = 45; sec > 0; sec--) { setJLoad({ running: true, text: `AI busy. Retrying in ${sec}s…`, tone: 'gold' }); await new Promise((res) => setTimeout(res, 1000)); }
          continue;
        }
        busyRounds = 0;
        setJLoad({ running: true, text: `${loaded} loaded, ${r.remaining} left. Keep this open.`, tone: 'gold' });
        if (r.remaining === 0 || (!r.loaded.length && !r.failed.length)) break;
      }
      setJLoad({ running: false, text: `Done. ${loaded} loaded.${failed.length ? ' ' + failed.join(' ') : ''}`, tone: failed.length ? 'bad' : 'gold' });
    } catch (e) { setJLoad({ running: false, text: errorText(e), tone: 'bad' }); }
  }
  const load = useCallback(async () => {
    try { const o = await api.admin.overview(); keep('admin.overview', o); setOv(o); setError(''); } catch (e) { setError(errorText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api.admin.readiness().then(setReady).catch(() => setReady([])); }, []);
  const changed = useCallback(async () => { await load(); void refresh(); }, [load, refresh]);

  if (data && !data.me.admin) return <Notice tone="bad">Officers only.</Notice>;
  if (error && !ov) return <Notice tone="bad">{error}</Notice>;
  if (!ov) return <Loading label="Loading…" />;
  const topicsWant = ov.events.filter((e) => e.guide).length || 45;
  const topicsHave = ov.events.filter((e) => e.guide && e.topics.length).length;

  return (
    <div className="animate-rise">
      <PageHead title="Admin" />
      {!ov.aiReady && <div className="mb-6"><Notice tone="bad">AI not connected. Add GROQ_API_KEY in Script properties.</Notice></div>}
      {error && <div className="mb-6"><Notice tone="bad">{error}</Notice></div>}

      {ov.usage && <UsagePanel days={ov.usage} models={ov.models} providers={ov.providers} />}

      <section className="ledger cut-corner grid gap-6 p-6 text-white [--cut:30px] sm:grid-cols-2 sm:p-8">
        <div>
          <h2 className="font-semiwide text-xl font-extrabold text-gold">Tests</h2>
          <p className="mt-2 text-[14px] font-bold text-navy-100">Topics {topicsHave}/{topicsWant}</p>
          {ov.bank && ov.bank.want > 0 && (
            <div className="mt-2">
              <p className="text-[14px] font-bold text-navy-100">Checked questions {ov.bank.have.toLocaleString()}/{ov.bank.want.toLocaleString()}</p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-gold" style={{ width: `${Math.round((ov.bank.have / ov.bank.want) * 100)}%` }} /></div>
            </div>
          )}
          {ov.older ? <p className="mt-2 text-[13px] text-navy-100">{ov.older.toLocaleString()} older questions being replaced with harder State-level ones</p> : null}
          {(ov.checks?.written || ov.legacy) ? (
            <p className="mt-3 text-[13px] text-navy-100">
              {ov.checks?.written ? `Today: ${ov.checks.kept || 0} kept, ${(ov.checks.giveaway || 0) + (ov.checks.failed || 0)} thrown out` : ''}
              {ov.checks?.written && ov.legacy ? ' · ' : ''}
              {ov.legacy ? `${ov.legacy.toLocaleString()} to check` : ''}
            </p>
          ) : null}
          {(topicsHave < topicsWant || fbla) && (
            <button className={`${btn.gold} mt-4`} disabled={!!fbla?.running} onClick={() => void loadAll()}>{fbla?.running ? 'Loading…' : 'Load tests'}</button>
          )}
          {fbla && (
            <div className="mt-4 grid gap-2">
              <Notice tone={fbla.error ? 'bad' : 'gold'}>
                {fbla.error || fbla.waiting || (fbla.running
                  ? `${fbla.loaded} loaded${fbla.remaining !== null ? `, ${fbla.remaining} left` : ''}. Keep this open.`
                  : `Done. ${fbla.loaded} loaded.${fbla.remaining ? ` ${fbla.remaining} left.` : ''}`)}
              </Notice>
              {fbla.failed.length > 0 && <Notice tone="bad">{fbla.failed.map((f) => `${f.name}: ${f.error}`).join(' ')}</Notice>}
            </div>
          )}
        </div>
        <div>
          <h2 className="font-semiwide text-xl font-extrabold text-gold">Rating sheets</h2>
          {judging && <p className="mt-2 text-[14px] font-bold text-navy-100">{judging.ready}/{judging.total}</p>}
          {(!judging || judging.ready < judging.total || jLoad) && (
            <button className={`${btn.gold} mt-4`} disabled={!!jLoad?.running} onClick={() => void loadAllJudging()}>{jLoad?.running ? 'Loading…' : 'Load rating sheets'}</button>
          )}
          {jLoad && <div className="mt-4"><Notice tone={jLoad.tone}>{jLoad.text}</Notice></div>}
        </div>
      </section>

      <section className="mt-10">
        <h2 className="font-semiwide text-2xl font-extrabold text-navy-950">Chapter</h2>
        {!ready ? <Loading label="Loading…" /> : ready.filter((r) => r.members > 0).length === 0 ? (
          <p className="mt-4 text-ink-2">None yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse bg-white text-left text-[14px]">
              <thead><tr className="border-b border-line bg-mist text-[13px] text-ink-2">
                <th className="px-4 py-3 font-bold">Event</th>
                <th className="px-4 py-3 text-right font-bold">Members</th>
                <th className="px-4 py-3 text-right font-bold">Answered</th>
                <th className="px-4 py-3 text-right font-bold">Right</th>
                {(['RCE', 'SLC', 'NLC'] as const).map((l) => <th key={l} className="px-4 py-3 text-right font-bold">{l} avg / best</th>)}
              </tr></thead>
              <tbody>
                {ready.filter((r) => r.members > 0).map((r) => (
                  <tr key={r.eventId} className="border-b border-line">
                    <td className="px-4 py-3 font-bold text-navy-950">{r.eventName}</td>
                    <td className="px-4 py-3 text-right">{r.members}</td>
                    <td className="px-4 py-3 text-right">{r.answered}</td>
                    <td className="px-4 py-3 text-right font-bold">{r.accuracy === null ? '–' : `${r.accuracy}%`}</td>
                    {(['rce', 'slc', 'nlc'] as const).map((l) => {
                      const b = r.byLevel[l];
                      return <td key={l} className="px-4 py-3 text-right text-ink-2">{b.tests ? `${b.avg} / ${b.best}%` : '–'}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="mt-10">
        <h2 className="font-semiwide text-2xl font-extrabold text-navy-950">Events ({ov.events.length})</h2>
        <div className="mt-4 grid gap-3">
          {ov.events.map((ev) => <EventEditor key={ev.id} ev={ev} target={ov.target} onChanged={changed} />)}
        </div>
      </section>

      <section className="mt-12">
        <h2 className="font-semiwide text-2xl font-extrabold text-navy-950">Reported ({ov.flagged.length})</h2>
        {ov.flagged.length === 0 && <p className="mt-4 text-ink-2">None.</p>}
        <div className="mt-4 grid gap-4">
          {ov.flagged.map((q) => (
            <div key={q.id} className="cut bg-white p-6">
              <div className="text-[13px] font-bold text-blue">{q.eventName} · {q.topic} · {q.flags}{q.status === 'hidden' ? ' · hidden' : ''}</div>
              <p className="mt-2 font-semiwide text-[17px] font-bold text-navy-950">{q.stem}</p>
              <ul className="mt-2 grid gap-1 text-[15px]">
                {q.choices.map((c, i) => <li key={i} className={i === q.answer ? 'font-bold text-good' : ''}>{LETTERS[i]}. {c}{i === q.answer ? ' ✓' : ''}</li>)}
              </ul>
              <p className="mt-2 text-[14px] text-ink-2">{q.explanation}</p>
              {q.reasons.length > 0 && <p className="mt-2 text-[14px] font-semibold text-bad">{q.reasons.join('; ')}</p>}
              <div className="mt-4 flex gap-3">
                <button className={btn.quiet} onClick={async () => { await api.admin.setQuestionStatus(q.id, 'active'); await changed(); }}>Restore</button>
                <button className="text-[14px] font-bold text-bad" onClick={async () => { await api.admin.setQuestionStatus(q.id, 'deleted'); await changed(); }}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
