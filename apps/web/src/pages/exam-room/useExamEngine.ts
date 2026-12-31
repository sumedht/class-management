/**
 * The running exam in the browser: which question is open, the clock, and saving.
 *
 * Every saved answer goes to the server at once. When the internet drops, answers wait in this
 * browser (also through a restart of the PC) and are sent as soon as it is back.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ExamPaper, ExamRoomState, RoomAnswer } from '@kc/shared';
import { ApiError } from '../../api/client';
import { type RoomClock, examRoom, picture } from '../../api/examRoom';

export type Finish = 'student' | 'time' | 'away' | 'staff';
export type SaveState = 'saved' | 'saving' | 'offline';
/** Out of the exam window (another tab, or minimised) for this long hands the paper in. */
export const AWAY_LIMIT_S = 60;

const isTemporary = (e: unknown) =>
  !(e instanceof ApiError) || e.status === 0 || e.status === 429 || e.status >= 500;

function readWaiting(key: string): RoomAnswer[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '[]') as RoomAnswer[];
  } catch {
    return [];
  }
}

export function useExamEngine(
  state: ExamRoomState,
  paper: ExamPaper,
  on: { finished: (why: Finish) => void; signedOut: () => void },
) {
  const { questions } = paper;
  const key = `kc.exam.${state.student.rollNo}.${questions[0]!.id}`;
  const [answers, setAnswers] = useState(() => {
    const m = new Map(paper.answers.map((a) => [a.questionId, a]));
    for (const a of readWaiting(key)) m.set(a.questionId, a);
    return m;
  });
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState<SaveState>('saved');
  const [left, setLeft] = useState(Infinity);
  const [away, setAway] = useState(paper.away);
  const [lost, setLost] = useState(0);
  const [ending, setEnding] = useState<Finish | null>(null);

  const r = useRef({
    answers,
    dirty: new Map(readWaiting(key).map((a) => [a.questionId, a])),
    away: paper.away,
    sentAway: paper.away,
    opened: performance.now(),
    current: questions[0]!.id,
    endsAt: 0,
    busy: false,
    done: false,
    on,
  }).current;
  r.on = on;

  /** The server's clock, moved on with a timer that a changed PC clock can't disturb. */
  const setClock = useCallback(
    (c: Pick<RoomClock, 'now' | 'endsAt'>) => {
      if (c.endsAt) r.endsAt = performance.now() + Date.parse(c.endsAt) - Date.parse(c.now);
    },
    [r],
  );
  if (!r.endsAt) setClock(state);

  const change = useCallback(
    (a: RoomAnswer) => {
      r.answers = new Map(r.answers).set(a.questionId, a);
      r.dirty.set(a.questionId, a);
      try {
        localStorage.setItem(key, JSON.stringify([...r.dirty.values()]));
      } catch {
        // Storage is full or off: the answer is still in memory.
      }
      setAnswers(r.answers);
    },
    [key, r],
  );

  /** Adds the time since the question was opened, or since the last count. */
  const countTime = useCallback(() => {
    const now = performance.now();
    const spent = Math.round((now - r.opened) / 1000);
    if (spent < 1) return;
    r.opened += spent * 1000;
    const a = r.answers.get(r.current);
    if (a) change({ ...a, seconds: a.seconds + spent });
  }, [change, r]);

  const sent = useCallback(
    (batch: RoomAnswer[]) => {
      for (const a of batch) if (r.dirty.get(a.questionId) === a) r.dirty.delete(a.questionId);
      if (r.dirty.size) localStorage.setItem(key, JSON.stringify([...r.dirty.values()]));
      else localStorage.removeItem(key);
    },
    [key, r],
  );

  const stop = useCallback(
    (e: unknown) => {
      if (!(e instanceof ApiError) || e.status !== 401) return false;
      // The exam goes on at another PC: what waits here is older than what is there.
      r.done = true;
      localStorage.removeItem(key);
      r.on.signedOut();
      return true;
    },
    [key, r],
  );

  const finish = useCallback(
    async (why: Finish) => {
      if (r.done) return;
      r.done = true;
      setEnding(why);
      setLost(0);
      countTime();
      for (;;) {
        const batch = [...r.dirty.values()];
        try {
          await examRoom.submit({ answers: batch, away: r.away });
          sent(batch);
          r.on.finished(why);
          return;
        } catch (e) {
          if (stop(e)) return;
          if (!isTemporary(e)) {
            // Too late for these answers. Staff can give extra time, then it is tried again.
            const n = batch.filter((a) => a.value !== null).length;
            if (!n) return r.on.finished(why);
            setLost(n);
            r.done = false;
            return;
          }
          setSaving('offline');
          await new Promise((ok) => setTimeout(ok, 3000));
        }
      }
    },
    [countTime, r, sent, stop],
  );

  const flush = useCallback(
    async (heartbeat = false) => {
      if (r.busy || r.done || (!heartbeat && !r.dirty.size && r.away === r.sentAway)) return;
      r.busy = true;
      const batch = [...r.dirty.values()];
      const awaySent = r.away;
      if (batch.length) setSaving((s) => (s === 'offline' ? s : 'saving'));
      let failed = false;
      try {
        const clock = await examRoom.save({ answers: batch, away: awaySent });
        sent(batch);
        r.sentAway = awaySent;
        setClock(clock);
        setSaving('saved');
        if (clock.phase === 'submitted') void finish('staff');
      } catch (e) {
        failed = true;
        if (stop(e)) return;
        if (isTemporary(e)) setSaving('offline');
        else if (e instanceof ApiError && e.code === 'TIME_UP') void finish('staff');
        else setSaving('offline');
      } finally {
        r.busy = false;
      }
      // Something new was saved while this was on its way.
      if (!failed && r.dirty.size) void flush();
    },
    [finish, r, sent, setClock, stop],
  );

  const open = useCallback(
    (i: number) => {
      const q = questions[i];
      if (!q) return;
      countTime();
      r.current = q.id;
      r.opened = performance.now();
      if (!r.answers.has(q.id))
        change({ questionId: q.id, value: null, marked: false, seconds: 0 });
      setIndex(i);
      void flush();
    },
    [change, countTime, flush, questions, r],
  );

  const answer = useCallback(
    (value: string | null, marked: boolean) => {
      countTime();
      change({ questionId: r.current, value, marked, seconds: r.answers.get(r.current)!.seconds });
      void flush();
    },
    [change, countTime, flush, r],
  );

  // First question, pictures for the whole paper, the clock and the regular check-in.
  useEffect(() => {
    let live = true;
    open(0);
    void (async () => {
      for (const q of questions) {
        if (!q.imageId) continue;
        for (let tries = 0; live && tries < 20; tries++) {
          const ok = await picture(q.imageId).then(
            () => true,
            () => false,
          );
          if (ok) break;
          await new Promise((done) => setTimeout(done, 3000));
        }
        if (!live) return;
      }
    })();
    const clock = setInterval(() => {
      const s = Math.max(0, Math.ceil((r.endsAt - performance.now()) / 1000));
      setLeft(s);
      if (s === 0) void finish('time');
    }, 250);
    const retry = setInterval(() => void flush(), 4000);
    const beat = setInterval(() => {
      countTime();
      void flush(true);
    }, 20_000);
    return () => {
      live = false;
      clearInterval(clock);
      clearInterval(retry);
      clearInterval(beat);
    };
    // Runs once: every function above is stable for one exam.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Leaving the exam window: counted for staff, and too long hands the paper in.
  useEffect(() => {
    let out = false;
    let hiddenAt = 0;
    const leave = () => {
      if (out || r.done) return;
      out = true;
      setAway(++r.away);
      void flush();
    };
    const check = () => {
      if (hiddenAt && Date.now() - hiddenAt > AWAY_LIMIT_S * 1000) void finish('away');
    };
    const back = () => {
      out = false;
    };
    const visibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        leave();
      } else {
        check();
        hiddenAt = 0;
        back();
      }
    };
    const timer = setInterval(check, 1000);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('blur', leave);
    window.addEventListener('focus', back);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('blur', leave);
      window.removeEventListener('focus', back);
    };
  }, [finish, flush, r]);

  return { questions, answers, index, open, answer, left, saving, away, ending, lost, finish };
}
