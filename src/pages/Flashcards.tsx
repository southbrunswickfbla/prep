import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../lib/api';
import { keep, peek, useCached } from '../lib/cache';
import { useData } from '../lib/data';
import { LETTERS, plural } from '../lib/format';
import { BackLink, Bar, btn, Loading, Notice } from '../components/Layout';
import { Report } from './Session';
import type { FlashDeck, Flashcard } from '../types';

const LEVEL_NAME: Record<Flashcard['difficulty'], string> = { easy: 'Regional', medium: 'State', hard: 'National' };

function shuffle<T>(a: T[]): T[] {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
  return b;
}

/** Keyboard on a card: Space or Enter turns it over; once it's turned, ← is "Again" and → is "Got it". */
function useKeys(on: boolean, flipped: boolean, flip: () => void, again: () => void, got: () => void) {
  useEffect(() => {
    if (!on) return;
    const handler = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const typing = !!t?.closest('input, textarea, select');
      if (typing) return;
      const onControl = !!t?.closest('button, a'); // those already act on Space and Enter themselves
      if ((e.key === ' ' || e.key === 'Enter') && !onControl) { e.preventDefault(); flip(); }
      else if (flipped && (e.key === 'ArrowLeft' || e.key === '1')) { e.preventDefault(); again(); }
      else if (flipped && (e.key === 'ArrowRight' || e.key === '2')) { e.preventDefault(); got(); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [on, flipped, flip, again, got]);
}

function Card({ card, flipped, onFlip }: { card: Flashcard; flipped: boolean; onFlip: () => void }) {
  const letter = card.choices ? card.choices.indexOf(card.answer) : -1;
  return (
    <div className={`flip ${flipped ? 'is-flipped' : ''}`}>
      <button type="button" data-card onClick={onFlip} aria-label={flipped ? 'Show the question' : 'Show the answer'}
        className="flip-inner w-full text-left outline-none [&:focus-visible>*]:outline-3 [&:focus-visible>*]:outline-offset-2 [&:focus-visible>*]:outline-gold">
        <div aria-hidden={flipped} className="cut flex min-h-[300px] flex-col bg-white p-6 sm:min-h-[340px] sm:p-9">
          <div className="flex items-center justify-between gap-3 text-[13px] font-semibold">
            <span className="truncate text-blue">{card.topic}</span>
            <span className="shrink-0 rounded-full bg-mist px-2.5 py-0.5 text-ink-2">{LEVEL_NAME[card.difficulty] || 'Regional'}</span>
          </div>
          <p className="mt-4 font-semiwide text-[clamp(19px,2.2vw,25px)] font-semibold leading-snug text-ink">{card.front}</p>
          {card.choices && (
            <ul className="mt-5 grid gap-1.5">
              {card.choices.map((c, i) => (
                <li key={i} className="flex items-start gap-3 text-[15px] text-ink">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-mist text-[12px] font-bold text-navy-900">{LETTERS[i]}</span>
                  <span className="pt-0.5">{c}</span>
                </li>
              ))}
            </ul>
          )}
          <span className="mt-auto pt-6 text-[13px] font-semibold text-ink-3">Tap to see the answer</span>
        </div>
        <div aria-hidden={!flipped} className="flip-back ledger flex min-h-[300px] flex-col rounded-2xl p-6 text-white shadow-[var(--shadow-card)] sm:min-h-[340px] sm:p-9">
          <span className="text-[13px] font-bold text-gold">Answer</span>
          <p className="mt-3 font-wide text-[clamp(24px,3vw,34px)] font-extrabold leading-tight text-white">
            {letter >= 0 && <span className="text-gold">{LETTERS[letter]}. </span>}{card.answer}
          </p>
          {card.explanation && <p className="mt-4 text-[16px] leading-relaxed text-navy-100">{card.explanation}</p>}
          <span className="mt-auto pt-6 text-[13px] font-semibold text-navy-200">Tap to see the question</span>
        </div>
      </button>
    </div>
  );
}

export function Flashcards() {
  const { eventId = '', topic: rawTopic = '' } = useParams();
  const topic = rawTopic ? decodeURIComponent(rawTopic) : '';
  const { data: dash } = useData();
  const event = dash?.events.find((e) => e.id === eventId);
  const deck = useCached<FlashDeck>(`cards.${eventId}.${topic}`, () => api.flashcards(eventId, topic || undefined));
  const knownKey = `cardsKnown.${eventId}.${topic}`;

  const [known, setKnown] = useState<string[]>(() => peek<string[]>(knownKey) || []);
  const [queue, setQueue] = useState<string[] | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [missed, setMissed] = useState<string[]>([]);
  const [done, setDone] = useState(0);

  // Right after switching topics the hook still holds the last deck for a moment: only use a deck that matches.
  const data = deck.data && deck.data.eventId === eventId && (deck.data.topic || '') === topic ? deck.data : undefined;
  const cards = useMemo(() => data?.cards || [], [data]);
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);

  // A new deck (or a new topic) starts with the cards this member doesn't know yet, in a random order.
  useEffect(() => {
    const k = peek<string[]>(knownKey) || [];
    setKnown(k);
    setQueue(null);
    setMissed([]);
    setDone(0);
    setFlipped(false);
  }, [knownKey]);
  useEffect(() => {
    if (!data || queue !== null) return;
    setQueue(shuffle(data.cards.map((c) => c.id).filter((id) => !known.includes(id))));
  }, [data, queue, known]);

  const live = (queue || []).filter((id) => byId.has(id));
  const current = live.length ? byId.get(live[0])! : null;
  const knownHere = cards.filter((c) => known.includes(c.id)).length;

  const saveKnown = (next: string[]) => { setKnown(next); keep(knownKey, next); };
  const flip = () => { if (current) setFlipped((f) => !f); };
  const got = () => {
    if (!current || queue === null) return;
    if (!known.includes(current.id)) saveKnown([...known, current.id]);
    setQueue((q) => (q || []).filter((x) => x !== current.id));
    setDone((n) => n + 1);
    setFlipped(false);
  };
  const again = () => {
    if (!current || queue === null) return;
    if (!missed.includes(current.id)) setMissed([...missed, current.id]);
    setQueue((q) => {
      const rest = (q || []).filter((x) => x !== current.id);
      const at = Math.min(3, rest.length); // comes back a few cards later
      return [...rest.slice(0, at), current.id, ...rest.slice(at)];
    });
    setFlipped(false);
  };
  const startOver = (only?: string[]) => {
    const ids = only && only.length ? only : cards.map((c) => c.id);
    saveKnown(known.filter((id) => !ids.includes(id)));
    setQueue(shuffle(ids));
    setMissed([]);
    setDone(0);
    setFlipped(false);
  };
  useKeys(!!current, flipped, flip, again, got);

  const title = topic || event?.name || data?.eventName || 'Flashcards';
  const back = topic ? { to: `/study/${eventId}/${encodeURIComponent(topic)}`, label: topic } : { to: `/practice/${eventId}`, label: event?.name || 'Back' };
  const pct = cards.length ? Math.round((knownHere / cards.length) * 100) : 0;

  return (
    <div className="mx-auto max-w-3xl animate-rise">
      <BackLink to={back.to} label={back.label} />
      <p className="mt-4 text-[13px] font-bold text-blue">Flashcards</p>
      <h1 className="display mt-1 text-[clamp(30px,4.2vw,44px)] text-navy-900">{title}</h1>

      {event && event.topics.length > 1 && (
        <nav aria-label="Topics" className="-mx-5 mt-4 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none]">
          {[{ name: '', label: 'All topics' }, ...event.topics.map((t) => ({ name: t.name, label: t.name }))].map((t) => {
            const on = t.name === topic;
            return (
              <Link key={t.name || 'all'} to={t.name ? `/cards/${eventId}/${encodeURIComponent(t.name)}` : `/cards/${eventId}`} aria-current={on ? 'page' : undefined}
                className={`shrink-0 rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition-colors ${on ? 'border-navy-900 bg-navy-900 text-gold' : 'border-line bg-white text-ink-2 hover:border-ink hover:text-ink'}`}>
                {t.label}
              </Link>
            );
          })}
        </nav>
      )}

      {deck.error && !data && <div className="mt-6"><Notice tone="bad">{deck.error}</Notice></div>}
      {!data && !deck.error && <Loading label="Loading cards…" />}

      {data && cards.length === 0 && (
        <div className="mt-6"><Notice>No flashcards here yet. They’re made from checked questions, and more are being written.</Notice></div>
      )}

      {data && cards.length > 0 && (
        <>
          <div className="mt-6 flex items-center gap-3">
            <div className="flex-1"><Bar pct={pct} tone="navy" /></div>
            <span className="shrink-0 text-[13px] font-bold tabular-nums text-ink-2">{knownHere}/{cards.length} known</span>
          </div>

          {current ? (
            <div className="mt-5">
              <Card key={current.id} card={current} flipped={flipped} onFlip={flip} />
              <div className="sr-only" aria-live="polite">{flipped ? `Answer: ${current.answer}` : ''}</div>
              <div className="mt-4 grid min-h-11 grid-cols-2 gap-3">
                {flipped ? (
                  <>
                    <button className={btn.quiet + ' min-h-11'} onClick={again}>Again</button>
                    <button className={btn.gold} onClick={got}>Got it</button>
                  </>
                ) : (
                  <button className={`${btn.navy} col-span-2`} onClick={flip}>Show answer</button>
                )}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <span className="text-[13px] text-ink-3">{plural(live.length, 'card')} to go<span className="hidden sm:inline"> · Space flips · ← again · → got it</span></span>
                <Report q={current} />
              </div>
            </div>
          ) : queue !== null && (
            <section className="cut mt-5 bg-white p-7 sm:p-9">
              {done > 0 ? (
                <>
                  <h2 className="display text-[clamp(28px,3.5vw,38px)] text-navy-900">Deck done.</h2>
                  <p className="mt-3 text-[16px] text-ink-2">
                    {done - missed.length > 0 ? `${plural(done - missed.length, 'card')} right away` : 'Every card took another look'}
                    {missed.length > 0 ? `, ${missed.length} after another look.` : '.'}
                  </p>
                </>
              ) : (
                <>
                  <h2 className="display text-[clamp(28px,3.5vw,38px)] text-navy-900">You know all {cards.length}.</h2>
                  <p className="mt-3 text-[16px] text-ink-2">Start over to go through them again.</p>
                </>
              )}
              <div className="mt-6 flex flex-wrap gap-3">
                {missed.length > 0 && <button className={btn.gold} onClick={() => startOver(missed)}>Go over the {missed.length} again</button>}
                <button className={missed.length > 0 ? btn.quiet : btn.gold} onClick={() => startOver()}>Start over</button>
                <Link to={`/practice/${eventId}`} className={btn.quiet}>Practice test</Link>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
