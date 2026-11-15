import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, errorText } from '../lib/api';
import { useData } from '../lib/data';
import { clock, LETTERS, LEVEL_LABEL, MODE_LABEL, plural } from '../lib/format';
import { btn, Notice, useFocusMode } from '../components/Layout';
import { SESSION_KEY } from './Practice';
import type { Question, StartRes } from '../types';

type Saved = {
  start: StartRes;
  answers: Record<string, number>;
  checked: Record<string, boolean>;
  review: string[];
  index: number;
  startedAt: number;
};

function loadSaved(): Saved | null {
  try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null') as Saved | null; } catch { return null; }
}

const REASONS = [
  'The answer marked correct is wrong',
  'More than one answer is right',
  'The question is confusing',
  'It isn’t about this event',
  'Something else',
];

function Report({ q }: { q: Question }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(REASONS[0]);
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  useEffect(() => { setOpen(false); setState('idle'); }, [q.id]);
  if (state === 'sent') return <p className="text-[14px] font-semibold text-good">Reported. Thanks.</p>;
  if (!open) return <button className="text-[14px] font-bold text-ink-3 hover:text-navy-950" onClick={() => setOpen(true)}>Report</button>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select value={reason} onChange={(e) => setReason(e.target.value)} className="px-3 py-2 text-[14px] font-semibold" aria-label="What’s wrong">
        {REASONS.map((r) => <option key={r}>{r}</option>)}
      </select>
      <button className={btn.quiet} disabled={state === 'sending'} onClick={async () => {
        setState('sending');
        try { await api.flag(q.id, reason); setState('sent'); } catch { setState('error'); }
      }}>{state === 'sending' ? 'Sending…' : 'Send report'}</button>
      <button className="text-[14px] font-bold text-ink-3" onClick={() => setOpen(false)}>Cancel</button>
      {state === 'error' && <span className="text-[14px] font-semibold text-bad">Couldn’t send. Try again.</span>}
    </div>
  );
}

export function Session() {
  const navigate = useNavigate();
  const { refresh } = useData();
  const [s, setS] = useState<Saved | null>(loadSaved);
  const [now, setNow] = useState(Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const submittedRef = useRef(false);

  const update = useCallback((fn: (prev: Saved) => Saved) => {
    setS((prev) => {
      if (!prev) return prev;
      const next = fn(prev);
      try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  const submit = useCallback(async () => {
    if (!s || submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true); setError(''); setConfirming(false);
    try {
      const seconds = Math.round((Date.now() - s.startedAt) / 1000);
      const res = await api.submit(s.start.sessionId, s.answers, seconds);
      try { sessionStorage.setItem('fblaprep.results.' + res.sessionId, JSON.stringify(res)); } catch { /* ignore */ }
      sessionStorage.removeItem(SESSION_KEY);
      void refresh();
      navigate(`/results/${res.sessionId}`, { replace: true });
    } catch (e) {
      submittedRef.current = false;
      setSubmitting(false);
      setError(errorText(e) + ' Your answers are still saved on this device.');
    }
  }, [s, navigate, refresh]);

  const isFull = s?.start.mode === 'full';
  const elapsed = s ? (now - s.startedAt) / 1000 : 0;
  const remaining = s && s.start.timeLimit ? s.start.timeLimit - elapsed : null;

  // Time's up on a full test: submit what's there.
  useEffect(() => { if (isFull && remaining !== null && remaining <= 0 && !submittedRef.current) void submit(); }, [isFull, remaining, submit]);

  const q = s ? s.start.questions[s.index] : undefined;
  const chosen = q && s ? s.answers[q.id] : undefined;
  const checked = !!(q && s?.checked[q.id]);
  const last = s ? s.index === s.start.questions.length - 1 : false;

  const choose = useCallback((i: number) => {
    if (!q || submitting) return;
    update((p) => (p.checked[q.id] ? p : { ...p, answers: { ...p.answers, [q.id]: i } }));
  }, [q, submitting, update]);

  const check = useCallback(() => {
    if (!q || chosen === undefined) return;
    update((p) => ({ ...p, checked: { ...p.checked, [q.id]: true } }));
  }, [q, chosen, update]);

  const go = useCallback((i: number) => {
    update((p) => ({ ...p, index: Math.max(0, Math.min(p.start.questions.length - 1, i)) }));
    window.scrollTo({ top: 0 });
  }, [update]);

  // Keyboard: 1–4 or A–D to choose, Enter to check or move on.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!s || !q || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t.tagName === 'SELECT' || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      const idx = ['1', '2', '3', '4'].indexOf(k) >= 0 ? Number(k) - 1 : ['a', 'b', 'c', 'd'].indexOf(k);
      if (idx >= 0 && idx < q.choices.length) { e.preventDefault(); choose(idx); return; }
      if (e.key === 'Enter') {
        if (t.tagName === 'BUTTON') return;
        e.preventDefault();
        if (isFull) { if (!last) go(s.index + 1); }
        else if (!checked) check();
        else if (last) void submit();
        else go(s.index + 1);
      }
      if (isFull && e.key === 'ArrowRight' && !last) go(s.index + 1);
      if (isFull && e.key === 'ArrowLeft' && s.index > 0) go(s.index - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [s, q, isFull, last, checked, choose, check, go, submit]);

  useFocusMode(true);

  if (!s || !q) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-16">
        <h1 className="font-wide text-3xl font-black text-navy-950">No practice in progress</h1>
        <Link to="/practice" className={`${btn.navy} mt-6`}>Pick a test</Link>
      </div>
    );
  }

  const total = s.start.questions.length;
  const answered = s.start.questions.filter((x) => s.answers[x.id] !== undefined).length;
  const right = s.start.questions.filter((x) => s.checked[x.id] && s.answers[x.id] === x.answer).length;
  const checkedCount = Object.keys(s.checked).length;
  const flaggedForReview = s.review.includes(q.id);
  const lowTime = remaining !== null && remaining < 300;
  const subtitle = `${MODE_LABEL[s.start.mode]}${s.start.mode !== 'review' && s.start.level ? `, ${LEVEL_LABEL[s.start.level]}` : ''}`;

  const action = isFull ? (
    <div className="flex flex-wrap items-center gap-2">
      <button className={btn.quiet} disabled={s.index === 0} onClick={() => go(s.index - 1)}>Previous</button>
      {!last ? <button className={btn.navy} onClick={() => go(s.index + 1)}>Next</button> : <button className={btn.gold} disabled={submitting} onClick={() => (answered < total ? setConfirming(true) : void submit())}>{submitting ? 'Grading…' : 'Submit test'}</button>}
      <button className={`ml-1 text-[14px] font-bold ${flaggedForReview ? 'text-navy-950' : 'text-ink-3 hover:text-navy-950'}`}
        onClick={() => update((p) => ({ ...p, review: flaggedForReview ? p.review.filter((x) => x !== q.id) : [...p.review, q.id] }))}>
        {flaggedForReview ? '★ Marked for review' : '☆ Mark for review'}
      </button>
    </div>
  ) : !checked ? (
    <button className={btn.navy} disabled={chosen === undefined} onClick={check}>Check answer</button>
  ) : last ? (
    <button className={btn.gold} disabled={submitting} onClick={() => void submit()}>{submitting ? 'Saving…' : 'See results'}</button>
  ) : (
    <button className={btn.navy} onClick={() => go(s.index + 1)}>Next question</button>
  );

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_300px]">
      {/* Side panel: timer, score, and (on full tests) the question map */}
      <aside className="ledger order-first px-5 py-4 text-white lg:order-last lg:min-h-dvh lg:px-7 lg:py-8">
        <div className="flex items-center justify-between gap-4 lg:block">
          <div>
            <div className="text-[12px] font-bold text-navy-200">{remaining !== null ? 'Time left' : 'Time'}</div>
            <div className={`font-wide text-[34px] font-black leading-none tabular-nums lg:text-[52px] ${lowTime ? 'text-bad' : 'text-gold'}`}>{remaining !== null ? clock(remaining) : clock(elapsed)}</div>
          </div>
          <div className="text-right lg:mt-6 lg:text-left">
            <div className="text-[12px] font-bold text-navy-200">{isFull ? 'Answered' : 'Right so far'}</div>
            <div className="font-wide text-[22px] font-black tabular-nums lg:text-[28px]">{isFull ? `${answered}/${total}` : `${right}/${checkedCount}`}</div>
          </div>
        </div>
        {isFull && (
          <div className="mt-6 hidden lg:block">
            <div className="text-[12px] font-bold text-navy-200">Questions</div>
            <div className="mt-2 grid grid-cols-6 gap-1" aria-label="Jump to a question">
              {s.start.questions.map((x, i) => {
                const done = s.answers[x.id] !== undefined;
                const rev = s.review.includes(x.id);
                return (
                  <button key={x.id} onClick={() => go(i)} aria-label={`Question ${i + 1}${done ? ', answered' : ''}${rev ? ', marked for review' : ''}`}
                    className={`h-8 text-[12px] font-black tabular-nums ${i === s.index ? 'outline-2 outline-gold' : ''} ${rev ? 'bg-gold text-navy-950' : done ? 'bg-white text-navy-950' : 'bg-white/10 text-white/70 hover:bg-white/20'}`}>{i + 1}</button>
                );
              })}
            </div>
            {confirming ? (
              <div className="mt-5 grid gap-2">
                <p className="text-[14px] font-bold text-gold-300">{plural(total - answered, 'question')} unanswered.</p>
                <button className={btn.gold} onClick={() => void submit()}>Submit anyway</button>
                <button className="text-[14px] font-bold text-navy-100" onClick={() => setConfirming(false)}>Keep going</button>
              </div>
            ) : (
              <button className={`${btn.gold} mt-5 w-full`} disabled={submitting} onClick={() => (answered < total ? setConfirming(true) : void submit())}>{submitting ? 'Grading…' : 'Submit test'}</button>
            )}
          </div>
        )}
        <p className="mt-6 hidden text-[12px] leading-relaxed text-navy-200 lg:block">
          Keys: <b className="text-white">1–4</b> to answer{isFull ? <>, <b className="text-white">← →</b> to move</> : <>, <b className="text-white">Enter</b> to check and continue</>}.
        </p>
      </aside>

      <section className="px-5 py-5 sm:px-10 lg:py-8">
        <div className="mx-auto max-w-3xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link to={`/practice/${s.start.eventId}`} className="inline-flex items-center gap-1.5 text-[14px] font-bold text-ink-2 hover:text-navy-950">
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><path d="M13 8H4M8 3.5 3.5 8 8 12.5" /></svg>
              Leave
            </Link>
            <span className="truncate text-[14px] font-semibold text-ink-2">{s.start.eventName}, {subtitle}</span>
          </div>

          <div className="mt-4 flex items-center gap-3">
            <div className="h-1.5 flex-1 bg-navy-100"><div className="h-full bg-gold transition-[width]" style={{ width: `${((s.index + 1) / total) * 100}%` }} /></div>
            <span className="text-[13px] font-bold tabular-nums text-ink-2">{s.index + 1} / {total}</span>
          </div>

          <article className="mt-6">
            <div className="text-[13px] font-bold text-blue">{q.topic}</div>
            <h1 className="mt-1.5 font-semiwide text-[clamp(19px,2.1vw,24px)] font-bold leading-snug text-navy-950">{q.stem}</h1>
            <div className="mt-5 grid gap-2" role="radiogroup" aria-label="Answer choices">
              {q.choices.map((c, i) => {
                const picked = chosen === i;
                const isAnswer = checked && i === q.answer;
                const isWrongPick = checked && picked && i !== q.answer;
                const tone = isAnswer ? 'border-good bg-good-100' : isWrongPick ? 'border-bad bg-bad-100' : picked ? 'border-navy-900 bg-navy-100' : 'border-line bg-white hover:border-navy-200';
                const badge = isAnswer ? 'bg-good text-white' : isWrongPick ? 'bg-bad text-white' : picked ? 'bg-navy-900 text-gold' : 'bg-paper text-navy-900';
                return (
                  <button key={i} role="radio" aria-checked={picked} disabled={checked || submitting} onClick={() => choose(i)}
                    className={`flex items-center gap-3.5 border-2 px-3.5 py-3 text-left text-[16px] transition-colors ${tone} disabled:cursor-default`}>
                    <span className={`grid h-7 w-7 shrink-0 place-items-center font-wide text-[13px] font-black ${badge}`}>{LETTERS[i]}</span>
                    <span className="font-medium text-ink">{c}</span>
                  </button>
                );
              })}
            </div>

            {checked && (
              <div className={`mt-4 border-l-4 px-4 py-3 ${chosen === q.answer ? 'border-good bg-good-100' : 'border-bad bg-bad-100'}`} role="status">
                <div className={`font-semiwide font-extrabold ${chosen === q.answer ? 'text-good' : 'text-bad'}`}>
                  {chosen === q.answer ? 'Correct.' : `Not quite. The answer is ${LETTERS[q.answer ?? 0]}.`}
                </div>
                {q.explanation && <p className="mt-1 text-[15px] text-ink">{q.explanation}</p>}
              </div>
            )}

            <div className="sticky bottom-0 -mx-5 mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-paper/95 px-5 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:px-0 sm:py-0">
              {action}
              <Report q={q} />
            </div>
          </article>

          {isFull && confirming && <div className="mt-4 lg:hidden"><Notice tone="bad">{plural(total - answered, 'question')} unanswered. <button className={btn.link} onClick={() => void submit()}>Submit anyway</button></Notice></div>}
          {error && <div className="mt-6"><Notice tone="bad">{error}</Notice></div>}
        </div>
      </section>
    </div>
  );
}
