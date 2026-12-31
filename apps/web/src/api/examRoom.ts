/** What the student's exam screen calls. The sign-in cookie is separate from the staff one. */
import type {
  ExamPaper,
  ExamRoomState,
  RoomHome,
  RoomResult,
  RoomSaveInput,
  RoomToppers,
  SavedQuestion,
  CandidatePhase,
} from '@kc/shared';
import { API_BASE, http } from './client';

export type RoomClock = {
  phase: CandidatePhase;
  resultsReleased: boolean;
  now: string;
  endsAt: string | null;
};

export const examRoom = {
  /** `examId`: the PIN must be of this test. */
  login: (rollNo: string, pin: string, examId?: string) =>
    http<ExamRoomState>('POST', '/exam-room/login', { body: { rollNo, pin, examId } }),
  logout: () => http<{ ok: boolean }>('POST', '/exam-room/logout', { body: {} }),
  state: () => http<ExamRoomState>('GET', '/exam-room'),
  begin: () => http<ExamRoomState>('POST', '/exam-room/begin', { body: {} }),
  paper: () => http<ExamPaper>('GET', '/exam-room/paper'),
  save: (body: RoomSaveInput) => http<RoomClock>('PUT', '/exam-room/answers', { body }),
  submit: (body: RoomSaveInput) => http<RoomClock>('POST', '/exam-room/submit', { body }),
  home: () => http<RoomHome>('GET', '/exam-room/home'),
  result: (examId: string) => http<RoomResult>('GET', '/exam-room/result', { query: { examId } }),
  chapter: (subject: string, chapter: string) =>
    http<SavedQuestion[]>('GET', '/exam-room/questions', { query: { subject, chapter } }),
  bookmarks: () =>
    http<SavedQuestion[]>('GET', '/exam-room/questions', { query: { bookmarks: '1' } }),
  bookmark: (questionId: string, on: boolean) =>
    http<{ on: boolean }>('PUT', `/exam-room/bookmarks/${questionId}`, { body: { on } }),
  toppers: (month?: string) => http<RoomToppers>('GET', '/exam-room/toppers', { query: { month } }),
};

/** Pictures are kept in memory once loaded, so the exam goes on when the internet drops. */
const pictures = new Map<string, Promise<string>>();
export function picture(id: string): Promise<string> {
  const known = pictures.get(id);
  if (known) return known;
  const p = fetch(`${API_BASE}/exam-room/images/${id}`, { credentials: 'same-origin' }).then(
    async (r) => {
      if (!r.ok) throw new Error('picture');
      return URL.createObjectURL(await r.blob());
    },
  );
  pictures.set(id, p);
  p.catch(() => pictures.delete(id)); // so it can be tried again
  return p;
}
export function forgetPictures() {
  for (const p of pictures.values()) p.then(URL.revokeObjectURL, () => {});
  pictures.clear();
}
