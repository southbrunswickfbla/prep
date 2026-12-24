/**
 * Demo mode: runs entirely in the browser with a small set of sample questions,
 * so the site can be previewed before the Apps Script backend is connected.
 * It follows the same rules as the real backend (Code.gs).
 */
import type { AdminOverview, Best, Dashboard, EventSummary, FlashDeck, Flashcard, JudgeEvent, JudgeEventDetail, Level, Mode, PresentResult, Question, Results, SessionRow, StartRes, StudyNotes, Topic } from '../types';

type Q = { id: string; eventId: string; topic: string; stem: string; choices: string[]; answer: number; explanation: string };
type Ev = { id: string; name: string; category: string; topics: Topic[] };

const EVENTS: Ev[] = [
  {
    id: 'intro-it', name: 'Introduction to Information Technology', category: '9th & 10th grade tests',
    topics: [
      { name: 'Hardware and devices', weight: 20 },
      { name: 'Networking and the internet', weight: 25 },
      { name: 'Software and operating systems', weight: 20 },
      { name: 'Security and safety', weight: 20 },
      { name: 'Data and databases', weight: 15 },
    ],
  },
  {
    id: 'personal-finance', name: 'Personal Finance', category: 'Objective tests',
    topics: [
      { name: 'Earning income', weight: 25 },
      { name: 'Banking and credit', weight: 25 },
      { name: 'Saving and investing', weight: 30 },
      { name: 'Budgeting and spending', weight: 20 },
    ],
  },
];

const RAW: [string, string, string, string[], number, string][] = [
  ['intro-it', 'Hardware and devices', 'Which component holds the data and programs the CPU is using right now, and loses its contents when the power goes off?', ['RAM', 'Solid-state drive', 'ROM', 'Optical drive'], 0, 'RAM is volatile working memory. Drives and ROM keep their contents without power.'],
  ['intro-it', 'Hardware and devices', 'How many bits are in one byte?', ['8', '4', '16', '1,024'], 0, 'A byte is 8 bits. Half a byte, 4 bits, is called a nibble.'],
  ['intro-it', 'Hardware and devices', 'Which of these is an input device?', ['Scanner', 'Monitor', 'Printer', 'Speaker'], 0, 'A scanner sends data into the computer. Monitors, printers, and speakers present output.'],
  ['intro-it', 'Hardware and devices', 'What is the main job of a motherboard?', ['Connecting the computer’s components so they can communicate', 'Storing files permanently', 'Displaying images on the screen', 'Cooling the processor'], 0, 'The motherboard is the main circuit board that links the CPU, memory, storage, and expansion cards.'],
  ['intro-it', 'Hardware and devices', 'A processor’s clock speed is measured in which unit?', ['Gigahertz (GHz)', 'Gigabytes (GB)', 'Megapixels (MP)', 'Megabits per second (Mbps)'], 0, 'Clock speed is cycles per second, measured in hertz. Gigabytes measure storage, and Mbps measures data transfer.'],
  ['intro-it', 'Networking and the internet', 'Which device forwards data between different networks, such as a home network and the internet?', ['Router', 'Hub', 'Switch', 'Repeater'], 0, 'Routers connect separate networks and choose where traffic goes. Switches and hubs connect devices within one network.'],
  ['intro-it', 'Networking and the internet', 'What does DNS do?', ['Translates domain names like fbla.org into IP addresses', 'Assigns IP addresses to devices automatically', 'Encrypts web traffic', 'Blocks unauthorized traffic'], 0, 'DNS is the internet’s phone book. DHCP assigns addresses, and firewalls block traffic.'],
  ['intro-it', 'Networking and the internet', 'Which IP address is the loopback address that refers to your own computer?', ['127.0.0.1', '192.168.0.1', '255.255.255.0', '8.8.8.8'], 0, '127.0.0.1 always points back to the local machine. 255.255.255.0 is a common subnet mask.'],
  ['intro-it', 'Networking and the internet', 'Which kind of network covers a small area, such as a single school building?', ['LAN', 'WAN', 'MAN', 'The internet'], 0, 'A local area network covers a building or campus. A WAN spans cities or countries.'],
  ['intro-it', 'Networking and the internet', 'Which protocol makes delivery reliable by confirming packets arrived and resending lost ones?', ['TCP', 'UDP', 'IP', 'DNS'], 0, 'TCP checks for delivery and resends missing data. UDP is faster but doesn’t guarantee delivery.'],
  ['intro-it', 'Software and operating systems', 'Which of these is an operating system?', ['Linux', 'Microsoft Word', 'Google Chrome', 'Adobe Photoshop'], 0, 'Linux manages the computer’s hardware and runs other programs. The others are applications.'],
  ['intro-it', 'Software and operating systems', 'Software whose source code anyone can view, change, and share is called what?', ['Open source', 'Shareware', 'Proprietary', 'Freeware'], 0, 'Open-source code is public. Freeware costs nothing, but its code is usually private.'],
  ['intro-it', 'Software and operating systems', 'Which program translates an entire high-level program into machine code before it runs?', ['Compiler', 'Interpreter', 'Debugger', 'Text editor'], 0, 'A compiler translates the whole program ahead of time. An interpreter translates line by line as it runs.'],
  ['intro-it', 'Software and operating systems', 'What is a device driver?', ['Software that lets the operating system communicate with a piece of hardware', 'A cable that connects a printer', 'A program that removes viruses', 'The chip that starts the computer'], 0, 'Drivers translate the operating system’s instructions into commands a specific device understands.'],
  ['intro-it', 'Security and safety', 'An email that pretends to be from your bank and asks you to “verify your password” is an example of what?', ['Phishing', 'Spam filtering', 'Encryption', 'A firewall'], 0, 'Phishing tricks people into giving up information by posing as a trusted source.'],
  ['intro-it', 'Security and safety', 'Which password is strongest?', ['T7#rq!vL2m@Ke', 'password123', 'FBLA2026', 'Jordan2010'], 0, 'Long, random mixes of letters, numbers, and symbols are hardest to guess. Names, years, and common words are easy.'],
  ['intro-it', 'Security and safety', 'Malware that locks your files and demands payment to unlock them is called what?', ['Ransomware', 'Adware', 'Spyware', 'A worm'], 0, 'Ransomware encrypts files and demands a ransom. Spyware secretly collects information.'],
  ['intro-it', 'Security and safety', 'How does two-factor authentication improve security?', ['It requires a second proof of identity, like a code sent to your phone, in addition to a password', 'It makes passwords twice as long', 'It scans files twice for viruses', 'It logs you out after two minutes'], 0, 'Even if someone steals your password, they still need the second factor.'],
  ['intro-it', 'Security and safety', 'Which legal protection applies automatically to original creative work, like code or music, as soon as it is created?', ['Copyright', 'Patent', 'Trademark', 'Trade secret'], 0, 'Copyright protects original works from creation. Patents must be applied for, and trademarks protect brand names and logos.'],
  ['intro-it', 'Data and databases', 'In a relational database, which field uniquely identifies each record in a table?', ['Primary key', 'Foreign key', 'Query', 'Report'], 0, 'Each record has a unique primary key, such as a student ID.'],
  ['intro-it', 'Data and databases', 'A field in one table that refers to the primary key of another table is called what?', ['Foreign key', 'Primary key', 'Index', 'Form'], 0, 'Foreign keys link related tables together.'],
  ['intro-it', 'Data and databases', 'Which spreadsheet formula adds the values in cells A1 through A10?', ['=SUM(A1:A10)', '=ADD(A1-A10)', '=TOTAL(A1,A10)', '=A1+A10'], 0, 'SUM with a range (A1:A10) adds every cell in it. =A1+A10 adds only two cells.'],
  ['intro-it', 'Data and databases', 'Which file format stores a table as plain text, with values separated by commas?', ['CSV', 'PDF', 'JPG', 'DOCX'], 0, 'CSV stands for comma-separated values and opens in any spreadsheet program.'],
  ['personal-finance', 'Earning income', 'What is gross pay?', ['Total pay before taxes and deductions', 'Pay after taxes and deductions', 'Pay from a second job', 'Bonus pay only'], 0, 'Gross pay is everything you earn. Net pay, or take-home pay, is what’s left after deductions.'],
  ['personal-finance', 'Earning income', 'Which form does a new employee fill out so the employer knows how much federal income tax to withhold?', ['Form W-4', 'Form W-2', 'Form 1099', 'Form 1040'], 0, 'The W-4 sets withholding. The W-2 is the yearly wage statement your employer sends you.'],
  ['personal-finance', 'Earning income', 'FICA taxes taken from a paycheck pay for which programs?', ['Social Security and Medicare', 'State income tax', 'Unemployment insurance', 'Public schools'], 0, 'FICA funds Social Security and Medicare.'],
  ['personal-finance', 'Banking and credit', 'Which factor has the largest effect on a FICO credit score?', ['Payment history', 'Length of credit history', 'New credit', 'Credit mix'], 0, 'Paying on time matters most, making up about 35% of a FICO score.'],
  ['personal-finance', 'Banking and credit', 'What does APR stand for?', ['Annual percentage rate', 'Average payment ratio', 'Annual principal return', 'Approved payment rate'], 0, 'APR is the yearly cost of borrowing, including interest and some fees.'],
  ['personal-finance', 'Banking and credit', 'When you pay with a debit card, where does the money come from?', ['Directly from your checking account', 'A line of credit you repay later', 'Your savings bonds', 'Your credit score'], 0, 'Debit cards draw on money you already have. Credit cards borrow money you repay later.'],
  ['personal-finance', 'Saving and investing', 'You deposit $1,000 at 5% interest, compounded once a year. How much is in the account after 2 years?', ['$1,102.50', '$1,100.00', '$1,050.00', '$1,105.00'], 0, 'Year 1: $1,000 × 1.05 = $1,050. Year 2: $1,050 × 1.05 = $1,102.50, because interest is earned on interest.'],
  ['personal-finance', 'Saving and investing', 'Which of these usually has the highest risk and the highest potential return over time?', ['Stocks', 'A savings account', 'Certificates of deposit', 'U.S. government bonds'], 0, 'Stock prices swing more, but stocks have historically earned more over long periods.'],
  ['personal-finance', 'Saving and investing', 'What does the Rule of 72 estimate?', ['How many years it takes an investment to double', 'How much tax you owe on interest', 'The best age to retire', 'Your credit score'], 0, 'Divide 72 by the yearly interest rate. At 8%, money doubles in about 9 years.'],
  ['personal-finance', 'Saving and investing', 'Which of these is insured by the FDIC?', ['A savings account at a bank', 'A mutual fund', 'Shares of stock', 'Cryptocurrency'], 0, 'The FDIC insures bank deposits up to $250,000 per depositor, per bank, per ownership category. Investments are not insured.'],
  ['personal-finance', 'Budgeting and spending', 'Which of these is a fixed expense?', ['Monthly rent', 'Groceries', 'Movie tickets', 'Gas for your car'], 0, 'Fixed expenses stay the same each month. The others change with how much you use or buy.'],
  ['personal-finance', 'Budgeting and spending', 'An emergency fund is usually recommended to cover how much?', ['3 to 6 months of expenses', '1 week of expenses', 'One year’s salary', 'The cost of a new car'], 0, 'Three to six months of expenses covers most surprises, like losing a job.'],
  ['personal-finance', 'Budgeting and spending', 'In the 50/30/20 budget, what does the 20% go to?', ['Savings and paying off debt', 'Needs like rent', 'Wants like entertainment', 'Taxes'], 0, '50% goes to needs, 30% to wants, and 20% to savings and debt repayment.'],
];

const BANK: Q[] = RAW.map(([eventId, topic, stem, choices, answer, explanation], i) => {
  // Shuffle choices so the right answer isn't always first.
  const order = [0, 1, 2, 3].sort(() => Math.random() - 0.5);
  return { id: 'demo' + i, eventId, topic, stem, choices: order.map((o) => choices[o]), answer: order.indexOf(answer), explanation };
});

const KEY = 'fblaprep.demo';
type Store = { stats: Record<string, { attempts: number; correct: number; seen: string[]; missed?: string[] }>; sessions: (SessionRow & { detail: { q: string; c: number | null }[]; seconds: number })[] };
function load(): Store {
  try { return JSON.parse(localStorage.getItem(KEY) || '') as Store; } catch { return { stats: {}, sessions: [] }; }
}
function save(s: Store) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage full or blocked */ } }
const live = new Map<string, { eventId: string; mode: Mode; level: Level; qids: string[]; started: number }>();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function summary(e: Ev): EventSummary {
  const qs = BANK.filter((q) => q.eventId === e.id);
  const bankByTopic: Record<string, number> = {};
  for (const t of e.topics) bankByTopic[t.name] = qs.filter((q) => q.topic === t.name).length;
  return { ...e, bank: qs.length, bankByTopic };
}
function shuffle<T>(a: T[]): T[] { return a.map((v) => [Math.random(), v] as const).sort((x, y) => x[0] - y[0]).map((x) => x[1]); }

function pick(e: Ev, mode: Mode, topic: string | undefined, s: Store): Q[] {
  const size = mode === 'full' ? 100 : 10;
  const pool = BANK.filter((q) => q.eventId === e.id && (!topic || q.topic === topic));
  const weight = (t: Topic) => {
    if (mode !== 'weak') return t.weight || 1;
    const st = s.stats[e.id + '|' + t.name];
    const mastery = st ? (st.correct + 1) / (st.attempts + 2) : 0.5;
    return Math.max(0.05, 1 - mastery);
  };
  if (mode === 'full' || topic) return shuffle(pool).slice(0, size);
  const out: Q[] = [];
  const used = new Set<string>();
  for (let i = 0; i < size; i++) {
    const topics = e.topics.filter((t) => pool.some((q) => q.topic === t.name && !used.has(q.id)));
    if (!topics.length) break;
    const total = topics.reduce((n, t) => n + weight(t), 0);
    let r = Math.random() * total;
    let chosen = topics[0];
    for (const t of topics) { r -= weight(t); if (r <= 0) { chosen = t; break; } }
    const seen = new Set(s.stats[e.id + '|' + chosen.name]?.seen || []);
    const options = shuffle(pool.filter((q) => q.topic === chosen.name && !used.has(q.id)));
    const q = options.find((x) => !seen.has(x.id)) || options[0];
    used.add(q.id); out.push(q);
  }
  return out;
}

function grade(sessionId: string, eventId: string, mode: Mode, level: Level, qids: string[], answers: Record<string, number>, seconds: number, submitted: string): Results {
  const e = EVENTS.find((x) => x.id === eventId)!;
  const review = qids.map((id) => BANK.find((q) => q.id === id)!).filter(Boolean).map((q) => {
    const chosen = typeof answers[q.id] === 'number' ? answers[q.id] : null;
    return { id: q.id, topic: q.topic, stem: q.stem, choices: q.choices, answer: q.answer, chosen, correct: chosen === q.answer, explanation: q.explanation };
  });
  const byTopic = e.topics.map((t) => ({ topic: t.name, total: review.filter((r) => r.topic === t.name).length, correct: review.filter((r) => r.topic === t.name && r.correct).length })).filter((t) => t.total);
  const correct = review.filter((r) => r.correct).length;
  return { sessionId, eventId, eventName: e.name, mode, level, total: review.length, correct, pct: review.length ? Math.round((correct / review.length) * 100) : 0, seconds, submitted, byTopic, review };
}

export async function demoCall(action: string, p: Record<string, unknown>): Promise<unknown> {
  await wait(250);
  const s = load();
  switch (action) {
    case 'dashboard': {
      const mastery = Object.entries(s.stats).map(([k, v]) => ({ eventId: k.split('|')[0], topic: k.split('|')[1], attempts: v.attempts, correct: v.correct }));
      const recent = s.sessions.slice(-12).reverse().map(({ detail: _d, seconds: _s, ...row }) => ({ ...row, level: row.level || 'rce' }));
      const missedMap: Record<string, number> = {};
      Object.entries(s.stats).forEach(([k, v]) => { const ev = k.split('|')[0]; missedMap[ev] = (missedMap[ev] || 0) + (v.missed?.length || 0); });
      const bestMap: Record<string, Best> = {};
      s.sessions.filter((x) => x.mode === 'full').forEach((x) => {
        const k = x.eventId + '|' + (x.level || 'rce');
        const b = bestMap[k] || (bestMap[k] = { eventId: x.eventId, level: x.level || 'rce', best: 0, last: 0, count: 0 });
        b.count++; b.best = Math.max(b.best, x.pct); b.last = x.pct;
      });
      return {
        me: { email: 'demo@sbstudents.org', name: 'Demo Member', picture: '', admin: true, staff: false }, events: EVENTS.map(summary), mastery, recent,
        missed: Object.entries(missedMap).filter(([, n]) => n > 0).map(([eventId, count]) => ({ eventId, count })),
        bests: Object.values(bestMap),
      } satisfies Dashboard;
    }
    case 'start': {
      const e = EVENTS.find((x) => x.id === p.eventId);
      if (!e) throw new Error('That event isn’t available.');
      const mode = p.mode as Mode;
      const level = ((p.level as Level) || 'rce');
      let qs: Q[];
      if (mode === 'review') {
        const ids = new Set(Object.entries(s.stats).filter(([k]) => k.startsWith(e.id + '|')).flatMap(([, v]) => v.missed || []));
        qs = shuffle(BANK.filter((q) => ids.has(q.id))).slice(0, 10);
        if (!qs.length) throw new Error('No missed questions to review for this event. Nice work.');
      } else qs = pick(e, mode, (p.topic as string) || undefined, s);
      const sessionId = 'd' + Date.now().toString(36);
      live.set(sessionId, { eventId: e.id, mode, level, qids: qs.map((q) => q.id), started: Date.now() });
      const questions: Question[] = qs.map((q) => mode === 'full'
        ? { id: q.id, topic: q.topic, stem: q.stem, choices: q.choices }
        : { id: q.id, topic: q.topic, stem: q.stem, choices: q.choices, answer: q.answer, explanation: q.explanation });
      return { sessionId, mode, level, eventId: e.id, eventName: e.name, timeLimit: mode === 'full' ? Math.round((qs.length / 100) * 50 * 60) : null, questions, generated: 0 } satisfies StartRes;
    }
    case 'submit': {
      const sess = live.get(p.sessionId as string);
      if (!sess) throw new Error('This practice session expired. Start a new one.');
      const answers = (p.answers || {}) as Record<string, number>;
      const submitted = new Date().toISOString();
      const res = grade(p.sessionId as string, sess.eventId, sess.mode, sess.level, sess.qids, answers, Number(p.seconds) || 0, submitted);
      for (const r of res.review) {
        const k = sess.eventId + '|' + r.topic;
        const st = s.stats[k] || { attempts: 0, correct: 0, seen: [] };
        st.attempts += 1; if (r.correct) st.correct += 1;
        st.seen = [...st.seen.filter((x) => x !== r.id), r.id].slice(-200);
        st.missed = [...(st.missed || []).filter((x) => x !== r.id), ...(r.correct ? [] : [r.id])].slice(-200);
        s.stats[k] = st;
      }
      s.sessions.push({ id: res.sessionId, eventId: res.eventId, eventName: res.eventName, mode: res.mode, level: res.level, total: res.total, correct: res.correct, pct: res.pct, submitted, seconds: res.seconds, detail: res.review.map((r) => ({ q: r.id, c: r.chosen })) });
      s.sessions = s.sessions.slice(-50);
      save(s); live.delete(p.sessionId as string);
      return res;
    }
    case 'results': {
      const row = s.sessions.find((x) => x.id === p.sessionId);
      if (!row) throw new Error('Those results aren’t available anymore.');
      const answers: Record<string, number> = {};
      for (const d of row.detail) if (d.c !== null) answers[d.q] = d.c;
      return grade(row.id, row.eventId, row.mode, row.level || 'rce', row.detail.map((d) => d.q), answers, row.seconds, row.submitted);
    }
    case 'flag': return { hidden: false };
    case 'notes': {
      const t = String(p.topic);
      const qs = BANK.filter((q) => q.topic === t).slice(0, 4);
      const content = `## Key ideas\n${qs.map((q) => `- ${q.explanation}`).join('\n')}\n\n## Terms to know\n${qs.map((q) => `- **${q.choices[q.answer]}**: the answer to “${q.stem}”`).join('\n')}\n\n## Test traps\n- Read every choice before answering. Two choices are often close.\n- Watch for words like “not” and “best” in the question.`;
      return { content, updated: new Date().toISOString() } satisfies StudyNotes;
    }
    case 'flashcards': {
      const e = EVENTS.find((x) => x.id === p.eventId);
      if (!e) throw new Error('That event isn’t available.');
      const topic = String(p.topic || '');
      const lists = e.topics.filter((t) => !topic || t.name === topic).map((t) => BANK.filter((q) => q.eventId === e.id && q.topic === t.name));
      const cards: Flashcard[] = [];
      for (let i = 0; lists.some((l) => l[i]); i++) lists.forEach((l) => {
        const q = l[i];
        if (!q) return;
        const needs = /\b(which|what) of (these|the following)\b|\bEXCEPT\b|\bNOT\b|\bstrongest\b/i.test(q.stem);
        cards.push({ id: q.id, topic: q.topic, difficulty: 'easy', front: q.stem, answer: q.choices[q.answer], explanation: q.explanation, ...(needs ? { choices: q.choices } : {}) });
      });
      return { eventId: e.id, eventName: e.name, topic, cards, total: cards.length } satisfies FlashDeck;
    }
    case 'readiness': return [];
    case 'presentEvents': return JUDGE.map((j) => judgeSummary(j));
    case 'presentEvent': {
      const j = JUDGE.find((x) => x.id === p.eventId);
      if (!j) throw new Error('That event isn’t available.');
      const history = loadPresent().filter((r) => r.eventId === j.id).reverse().map((r) => ({ id: r.id, title: r.title, submitted: r.submitted, pct: r.pct, score: r.score, max: r.max, seconds: r.seconds }));
      return { ...judgeSummary(j), criteria: j.criteria, indicators: j.indicators || [], history } satisfies JudgeEventDetail;
    }
    case 'practicePrompt': return { prompt: /interview/.test(String(p.eventId)) ? 'Front desk assistant, Brunswick Community Center. Greet visitors, answer phones, schedule rooms, and keep records. Looking for someone organized, friendly, and comfortable with spreadsheets.' : 'Should every high school student be required to take a personal finance class?' };
    case 'slidesText': return { text: 'Demo slides', words: 2 };
    case 'roleplayScenario': return { title: 'Smoothie Stand Slump', background: 'Berry Good Smoothies runs three stands near local high schools. Sales dropped 18% this fall after a national chain opened two blocks away with a loyalty app and $1 off on weekdays. The owner has $1,500 a month for marketing and wants to win back students without starting a price war.', yourRole: 'Marketing consultants hired by Berry Good Smoothies', judgeRole: 'Dana Reyes, the owner', task: 'Recommend a three-month marketing plan to win back student customers.', indicators: ['Identify target markets', 'Develop a pricing strategy', 'Describe promotion channels'] };
    case 'roleplayInterject': return { question: 'That sounds expensive. How much of our $1,500 would that take each month?' };
    case 'transcribe': return { text: 'Um, good morning judges. Today I will talk about why every student should learn personal finance. First, most teens will open a bank account and get a credit card within a few years, uh, so they need to understand interest and credit scores. Second, budgeting skills help students avoid debt. For example, a student who saves fifty dollars a month will have six hundred dollars by the end of the year. Finally, you know, schools already teach math, so adding real-world money skills is a simple step. Thank you.', duration: 48, words: 92, wpm: 115, fillers: 3, pauses: 1 };
    case 'judgeQuestions': return { questions: ['How would you fit a finance class into an already full schedule?', 'What would you say to someone who thinks parents should teach money skills?'], secondsEach: 60 };
    case 'judgePresentation': {
      const j = JUDGE.find((x) => x.id === p.eventId)!;
      const criteria = j.criteria.map((c, i) => ({ name: c.name, max: c.points, judged: i !== j.criteria.length - 1, points: i !== j.criteria.length - 1 ? Math.round(c.points * (0.55 + 0.1 * (i % 3))) : null, evidence: i === 0 ? 'Today I will talk about why every student should learn personal finance.' : 'a student who saves fifty dollars a month', feedback: 'Demo feedback: add one specific statistic and say why it matters to the judges.' }));
      const judged = criteria.filter((c) => c.judged);
      const score = judged.reduce((n, c) => n + (c.points || 0), 0), max = judged.reduce((n, c) => n + c.max, 0);
      const res: PresentResult = {
        id: 'dp' + Date.now().toString(36), eventId: j.id, eventName: j.name, title: String(p.title || ''), submitted: new Date().toISOString(),
        seconds: Number(p.seconds) || 0, limitSeconds: j.presentMin * 60, words: 92, wpm: Number(p.wpm) || 0, fillers: Number(p.fillers) || 0, pauses: Number(p.pauses) || 0,
        score, max, pct: max ? Math.round((score / max) * 100) : 0, criteria,
        strengths: ['Clear three-part structure', 'Concrete savings example'], improvements: ['Open with a stronger hook', 'Cite one real statistic', 'Slow down your conclusion'],
        summary: 'Demo mode: this is a sample score. Connect the backend to have the AI judge your real presentation.', qa: (p.qa as { q: string; a: string }[]) || [], mode: p.mode === 'typed' ? 'typed' : 'voice', prompt: String(p.prompt || ''), transcript: String(p.transcript || ''),
        kind: j.kind, scenario: (p.scenario as PresentResult['scenario']) || null, team: String(p.team || ''),
        interjections: (p.interjections as { q: string; at: number }[]) || [],
        coverage: j.kind === 'roleplay' ? ((p.scenario as { indicators?: string[] })?.indicators || []).map((name, i) => ({ name, covered: i !== 1, note: i !== 1 ? 'Demo: mentioned with a specific idea.' : 'Demo: never came up.' })) : [],
      };
      savePresent([...loadPresent(), res]);
      return res;
    }
    case 'presentResult': { const r = loadPresent().find((x) => x.id === p.id); if (!r) throw new Error('Those results aren’t available.'); return r; }
    case 'adminOverview':
      return { events: EVENTS.map(summary), flagged: [], target: 30, aiReady: false, model: 'Demo mode' } satisfies AdminOverview;
    default:
      throw new Error('Demo mode can’t do that. Connect the backend to use the admin tools.');
  }
}

/* ---------- Presentation judge (demo) ---------- */
type DemoJudge = Omit<JudgeEvent, 'attempts' | 'best' | 'last'> & { criteria: { name: string; points: number; description: string }[]; indicators?: string[] };
const JUDGE: DemoJudge[] = [
  { id: 'public-speaking', name: 'Public Speaking', category: 'Speaking and interview events', guide: '', ready: true, kind: 'presentation', presentMin: 5, qaMin: 0, prepMin: 0, format: 'A prepared speech on a business topic, delivered to judges.', note: '',
    criteria: [{ name: 'Introduction grabs attention', points: 10, description: 'Opens with a hook and states the topic.' }, { name: 'Organization and flow', points: 20, description: 'Clear points with smooth transitions.' }, { name: 'Supporting evidence', points: 20, description: 'Facts and examples back up each point.' }, { name: 'Conclusion', points: 10, description: 'Sums up and ends strongly.' }, { name: 'Voice and delivery', points: 20, description: 'Clear, confident, and well paced.' }, { name: 'Eye contact and poise', points: 10, description: 'Engages the judges with eye contact and posture.' }] },
  { id: 'impromptu-speaking', name: 'Impromptu Speaking', category: 'Speaking and interview events', guide: '', ready: true, kind: 'presentation', presentMin: 4, qaMin: 0, prepMin: 1, format: 'A speech on a topic given ten minutes before, with brief prep time.', note: '',
    criteria: [{ name: 'Addresses the topic', points: 20, description: 'Stays on the assigned topic.' }, { name: 'Organization', points: 20, description: 'Clear opening, body, and close.' }, { name: 'Support', points: 20, description: 'Gives reasons and examples.' }, { name: 'Delivery', points: 20, description: 'Confident and clear.' }, { name: 'Body language', points: 10, description: 'Gestures and eye contact.' }] },
  { id: 'business-plan', name: 'Business Plan', category: 'Presentation events', guide: '', ready: true, kind: 'presentation', presentMin: 7, qaMin: 3, prepMin: 0, format: 'A business plan presented to judges acting as investors.', note: '',
    criteria: [{ name: 'Executive summary', points: 10, description: 'States the business, need, and ask.' }, { name: 'Market analysis', points: 15, description: 'Target market supported by data.' }, { name: 'Financial plan', points: 15, description: 'Realistic revenue and costs.' }, { name: 'Answers judges’ questions', points: 10, description: 'Clear, confident answers.' }, { name: 'Professional appearance', points: 5, description: 'Dress and presence.' }] },
];
JUDGE.push({ id: 'marketing-roleplay', name: 'Marketing', category: 'Role plays', guide: '', ready: true, kind: 'roleplay', presentMin: 7, qaMin: 0, prepMin: 20, format: 'Competitors act as marketing consultants to a business owner, played by the judge.', note: '',
  indicators: ['Identify target markets', 'Develop a pricing strategy', 'Describe promotion channels', 'Analyze competitors', 'Explain the marketing mix'],
  criteria: [{ name: 'Explains the problem and goal', points: 10, description: 'Shows they understand the business’s situation.' }, { name: 'Covers the performance indicators', points: 40, description: 'Addresses each indicator with specific ideas.' }, { name: 'Handles the judge’s questions', points: 15, description: 'Answers clearly and stays in role.' }, { name: 'Clear recommendation', points: 15, description: 'Ends with a specific plan.' }, { name: 'Professional demeanor', points: 10, description: 'Confident body language and eye contact.' }] });
const PKEY = 'fblaprep.demo.present';
function loadPresent(): PresentResult[] { try { return JSON.parse(localStorage.getItem(PKEY) || '[]') as PresentResult[]; } catch { return []; } }
function savePresent(r: PresentResult[]) { try { localStorage.setItem(PKEY, JSON.stringify(r.slice(-30))); } catch { /* ignore */ } }
function judgeSummary(j: DemoJudge): JudgeEvent {
  const mine = loadPresent().filter((r) => r.eventId === j.id);
  const { criteria: _c, ...rest } = j;
  return { ...rest, attempts: mine.length, best: mine.length ? Math.max(...mine.map((r) => r.pct)) : null, last: mine.length ? mine[mine.length - 1].pct : null };
}
