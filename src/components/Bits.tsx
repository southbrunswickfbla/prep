import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router';

/* The FBLA mark as three shards (navy, blue, gold), drawn the way the chapter site draws it. */
const TONES = {
  full: { navy: '#283470', blue: '#3F64B8', gold: '#E8B340', navyOp: 1, blueOp: 1, goldOp: 1 },
  night: { navy: '#2C3A82', blue: '#4A70CC', gold: '#E8B340', navyOp: 0.55, blueOp: 0.42, goldOp: 0.95 },
  quiet: { navy: '#283470', blue: '#3F64B8', gold: '#E8B340', navyOp: 0.045, blueOp: 0.07, goldOp: 0.4 },
};
const FLY: CSSProperties[] = [
  { '--dx': '-46px', '--dy': '-34px', '--rot': '-16deg', animationDelay: '0.15s' } as CSSProperties,
  { '--dx': '52px', '--dy': '-40px', '--rot': '18deg', animationDelay: '0.32s' } as CSSProperties,
  { '--dx': '0px', '--dy': '56px', '--rot': '-9deg', animationDelay: '0.5s' } as CSSProperties,
];
export function Shards({ className = '', tone = 'full', assemble = false }: { className?: string; tone?: keyof typeof TONES; assemble?: boolean }) {
  const t = TONES[tone];
  const fly = (i: number) => (assemble ? { className: 'shard', style: FLY[i] } : {});
  return (
    <svg viewBox="0 0 190 165" className={className} aria-hidden="true" focusable="false">
      <g strokeLinejoin="round" strokeWidth={7}>
        <path d="M14 134 L82 15 L110 77 L93 82 L24 136 Z" fill={t.navy} stroke={t.navy} opacity={t.navyOp} {...fly(0)} />
        <path d="M104 13 L176 129 L113 119 L107 112 L127 99 Z" fill={t.blue} stroke={t.blue} opacity={t.blueOp} {...fly(1)} />
        <path d="M79 104 L34 152 L165 152 L160 142 L89 131 Z" fill={t.gold} stroke={t.gold} opacity={t.goldOp} {...fly(2)} />
      </g>
    </svg>
  );
}

function Arrow({ className = 'h-4 w-4' }: { className?: string }) {
  return <svg viewBox="0 0 16 16" className={className} fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M3 8h9M8 3.5 12.5 8 8 12.5" /></svg>;
}

/** The three ways to practice, as cards with a colored rule on top (gold, navy, blue). */
export type Mode = { to: string; count: string; title: string };
const RULES = ['bg-gold', 'bg-navy-700', 'bg-blue'];
export function ModeTiles({ modes }: { modes: Mode[] }) {
  return (
    <div className="grid gap-5 md:grid-cols-3">
      {modes.map((m, i) => (
        <Link key={m.to} to={m.to}
          className="group relative flex min-h-[148px] flex-col justify-between overflow-hidden rounded-2xl bg-white p-6 shadow-[0_0_0_1px_var(--color-line),var(--shadow-card)] transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-[0_0_0_1px_var(--color-line),var(--shadow-card-hover)] short:min-h-[124px]">
          <span className={`absolute inset-x-0 top-0 h-1 ${RULES[i % 3]}`} aria-hidden="true" />
          <div className="display text-[52px] tabular-nums text-navy-900">{m.count}</div>
          <div className="mt-5 flex items-center justify-between gap-3">
            <h2 className="font-semiwide text-[20px] font-bold text-ink">{m.title}</h2>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-mist text-navy-900 transition-[transform,background-color,color] group-hover:translate-x-1 group-hover:bg-blue group-hover:text-white" aria-hidden="true"><Arrow /></span>
          </div>
        </Link>
      ))}
    </div>
  );
}

/** Event rows grouped by section, like the chapter site's competitions list. */
export type Row = { key: string; to: string; name: string; meta?: string; right?: ReactNode; dim?: boolean };
export function RowSections({ sections }: { sections: { title: string; rows: Row[] }[] }) {
  return (
    <div className="grid gap-12">
      {sections.filter((s) => s.rows.length).map((s) => (
        <section key={s.title}>
          <h2 className="font-semiwide text-[24px] font-bold text-ink">{s.title}</h2>
          <ul className="mt-3 grid border-t border-line md:grid-cols-2 md:gap-x-10">
            {s.rows.map((r) => (
              <li key={r.key} className="border-b border-line">
                <Link to={r.to} className={`group flex items-center justify-between gap-4 py-4 ${r.dim ? 'opacity-55' : ''}`}>
                  <span className="min-w-0">
                    <span className="block truncate text-[16px] font-semibold text-ink transition-colors [font-stretch:106%] group-hover:text-blue">{r.name}</span>
                    {r.meta && <span className="mt-0.5 block truncate text-[13px] text-ink-2">{r.meta}</span>}
                  </span>
                  <span className="flex shrink-0 items-center gap-3">
                    {r.right}
                    <Arrow className="h-4 w-4 text-ink-3 transition-[transform,color] group-hover:translate-x-0.5 group-hover:text-blue" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** A small score pill used on the right of a row. */
export function ScorePip({ pct, label }: { pct: number | null; label?: string }) {
  if (pct === null) return label ? <span className="text-[13px] font-semibold text-ink-3">{label}</span> : null;
  const tone = pct >= 80 ? 'bg-good-100 text-good' : pct >= 60 ? 'bg-gold-100 text-gold-700' : 'bg-bad-100 text-bad';
  return <span className={`inline-block min-w-[50px] rounded-full px-2.5 py-1 text-center text-[13px] font-bold tabular-nums [font-stretch:108%] ${tone}`}>{pct}%</span>;
}

/** The score panel at the top of a results page: navy, one cut corner, the FBLA mark. */
export function ScoreHero({ pct, title, line }: { pct: number; title: string; line: ReactNode }) {
  return (
    <section className="ledger cut-corner relative grid gap-5 overflow-hidden px-6 py-8 text-white [--cut:36px] sm:px-10 sm:py-10 md:grid-cols-[auto_1fr] md:items-end md:gap-8">
      <Shards tone="night" assemble className="pointer-events-none absolute -bottom-20 -right-16 w-[22rem] sm:w-[28rem]" />
      <div className="display relative text-[clamp(72px,11vw,128px)] tabular-nums text-gold">{pct}%</div>
      <div className="relative animate-rise">
        <h1 className="font-wide text-[clamp(24px,3vw,34px)] font-bold leading-tight">{title}</h1>
        <p className="mt-2 text-[17px] text-white/75">{line}</p>
      </div>
    </section>
  );
}
