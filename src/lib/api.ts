import { API_URL, DEMO } from './config';
import { demoCall } from './demo';
import type { AdminOverview, Criterion, Scenario, Dashboard, FlashDeck, JudgeEvent, JudgeEventDetail, Level, Mode, PresentResult, ReadinessRow, Results, StartRes, StudyNotes, Topic, Transcript } from '../types';

export class ApiError extends Error {
  code: string;
  constructor(message: string, code = 'error') {
    super(message);
    this.code = code;
  }
}

type Creds = { idToken?: string | null; session?: string | null };
let getCreds: () => Creds = () => ({});
let onAuthError: () => void = () => {};
let onSession: (s: string) => void = () => {};

/** Called once by the auth provider: every request carries the sign-in, and renewed sign-ins get saved. */
export function connectAuth(creds: () => Creds, authErrorHandler: () => void, sessionHandler: (s: string) => void) {
  getCreds = creds;
  onAuthError = authErrorHandler;
  onSession = sessionHandler;
}

type Envelope = { ok: boolean; data?: unknown; error?: string; code?: string; session?: string };

export async function call<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (DEMO) return (await demoCall(action, payload)) as T;
  let res: Response;
  try {
    // text/plain keeps this a "simple" request, so Apps Script doesn't need a CORS preflight.
    res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, ...(getCreds().session ? { session: getCreds().session } : { idToken: getCreds().idToken }), ...payload }),
      redirect: 'follow',
    });
  } catch {
    throw new ApiError('Can’t reach FBLA Prep right now. Check your internet connection and try again.', 'network');
  }
  let body: Envelope;
  try {
    body = (await res.json()) as Envelope;
  } catch {
    throw new ApiError('FBLA Prep sent back an unexpected reply. Try again in a minute.', 'bad_response');
  }
  if (body.session) onSession(body.session);
  if (!body.ok) {
    if (body.code === 'auth') onAuthError();
    throw new ApiError(body.error || 'Something went wrong. Try again.', body.code || 'error');
  }
  return body.data as T;
}

export const api = {
  dashboard: () => call<Dashboard>('dashboard'),
  start: (eventId: string, mode: Mode, level: Level, topic?: string) => call<StartRes>('start', { eventId, mode, level, topic }),
  notes: (eventId: string, topic: string, regenerate = false) => call<StudyNotes>('notes', { eventId, topic, regenerate }),
  flashcards: (eventId: string, topic?: string) => call<FlashDeck>('flashcards', { eventId, topic: topic || '' }),
  submit: (sessionId: string, answers: Record<string, number>, seconds: number) =>
    call<Results>('submit', { sessionId, answers, seconds }),
  results: (sessionId: string) => call<Results>('results', { sessionId }),
  flag: (questionId: string, reason: string) => call<{ hidden: boolean }>('flag', { questionId, reason }),
  present: {
    events: () => call<JudgeEvent[]>('presentEvents'),
    event: (eventId: string) => call<JudgeEventDetail>('presentEvent', { eventId }),
    prompt: (eventId: string) => call<{ prompt: string }>('practicePrompt', { eventId }),
    slides: (pdf: string) => call<{ text: string; words: number }>('slidesText', { pdf }),
    transcribe: (audio: string, mime: string) => call<Transcript>('transcribe', { audio, mime }),
    questions: (eventId: string, title: string, transcript: string, slides: string, prompt: string) =>
      call<{ questions: string[]; secondsEach: number }>('judgeQuestions', { eventId, title, transcript, slides, prompt }),
    judge: (body: Record<string, unknown>) => call<PresentResult>('judgePresentation', body),
    result: (id: string) => call<PresentResult>('presentResult', { id }),
  },
  roleplay: {
    scenario: (eventId: string) => call<Scenario>('roleplayScenario', { eventId }),
    interject: (eventId: string, scenario: Scenario, transcript: string, atSeconds: number) =>
      call<{ question: string }>('roleplayInterject', { eventId, scenario, transcript, atSeconds }),
  },
  admin: {
    overview: () => call<AdminOverview>('adminOverview'),
    addEvents: (names: string[]) => call<{ added: number }>('addEvents', { names }),
    saveEvent: (event: { id: string; name: string; category: string; topics: Topic[]; active: boolean }) =>
      call<{ saved: boolean }>('saveEvent', { event }),
    deleteEvent: (id: string) => call<{ deleted: boolean }>('deleteEvent', { id }),
    suggestTopics: (name: string, guideText: string) => call<{ topics: Topic[] }>('suggestTopics', { name, guideText }),
    generate: (eventId: string, topic: string, count: number) =>
      call<{ added: number }>('generate', { eventId, topic, count }),
    setQuestionStatus: (id: string, status: 'active' | 'hidden' | 'deleted') =>
      call<{ saved: boolean }>('setQuestionStatus', { id, status }),
    loadFbla: (skip: string[]) =>
      call<{ added: number; loaded: string[]; failed: { id: string; name: string; error: string }[]; remaining: number; busy?: boolean; daily?: boolean; message?: string }>('loadFbla', { skip }),
    reloadTopics: (eventId: string) => call<{ topics: Topic[]; note: string }>('reloadTopics', { eventId }),
    readiness: () => call<ReadinessRow[]>('readiness'),
    loadJudging: (skip: string[]) =>
      call<{ loaded: string[]; failed: { id: string; name: string; error: string }[]; remaining: number; busy?: boolean; daily?: boolean; message?: string; ready: number; total: number }>('loadJudging', { skip }),
    reloadRubric: (eventId: string) => call<{ criteria: Criterion[]; note: string }>('reloadRubric', { eventId }),
  },
};

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong. Try again.';
}
