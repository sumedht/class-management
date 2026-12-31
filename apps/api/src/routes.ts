/**
 * HTTP routes under /api/v1. Each route is thin: read the request, call one service,
 * return its result. Permissions and validation live in the services.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from './db/client';
import type { Mailer } from './lib/mail';
import { SESSION } from './lib/auth';
import { unauthorized } from './lib/errors';
import * as attendance from './services/attendance';
import * as batches from './services/batches';
import * as reset from './services/passwordReset';
import * as auth from './services/auth';
import * as exams from './services/exams';
import * as room from './services/examRoom';
import * as fees from './services/fees';
import * as office from './services/office';
import * as overview from './services/overview';
import * as reports from './services/reports';
import * as students from './services/students';
import * as tests from './services/tests';

type Q = Record<string, string | undefined>;
type P = Record<string, string>;

export function registerRoutes(
  app: FastifyInstance,
  db: Db,
  opts: { cookieSecure: boolean; mailer: Mailer | null; publicUrl: string },
) {
  const setCookie = (reply: FastifyReply, token: string, maxAge?: number) =>
    reply.setCookie(SESSION.cookie, token, {
      path: '/api',
      httpOnly: true,
      secure: opts.cookieSecure,
      sameSite: 'lax',
      ...(maxAge ? { maxAge } : {}),
    });

  /* ----------------------------------------------------------- auth */
  app.post(
    '/auth/login',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const r = await auth.login(db, req.body, {
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      });
      const body = req.body as { client?: string };
      if (body?.client === 'android' || body?.client === 'ios')
        return { user: r.user, token: r.token }; // mobile apps send it as a Bearer token
      setCookie(reply, r.token, r.maxAgeSeconds);
      return { user: r.user };
    },
  );
  app.post('/auth/logout', async (req, reply) => {
    await auth.logout(db, req.actor);
    reply.clearCookie(SESSION.cookie, { path: '/api' });
    return { ok: true };
  });
  app.get('/auth/me', async (req) => {
    if (!req.actor) throw unauthorized();
    return { user: req.actor.user };
  });

  app.post(
    '/auth/forgot-password',
    { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } },
    (req) =>
      reset.requestReset(db, (req.body as { username?: unknown })?.username, {
        mailer: opts.mailer,
        publicUrl: opts.publicUrl,
        log: req.log,
      }),
  );
  app.post(
    '/auth/reset-password',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    (req) => reset.resetPassword(db, req.body, { mailer: opts.mailer, log: req.log }),
  );

  /* ----------------------------------------------------------- students and batches */
  app.get('/batches/all', (req) => batches.listAll(db, req.actor, (req.query as Q).page));
  app.post('/batches', (req) => batches.create(db, req.actor, req.body as never));
  app.patch('/batches/:id', (req) =>
    batches.update(db, req.actor, (req.params as P).id!, req.body as never),
  );
  app.post('/batches/:id/status', (req) =>
    batches.setStatus(db, req.actor, (req.params as P).id!, req.body),
  );
  app.delete('/batches/:id', (req) => batches.remove(db, req.actor, (req.params as P).id!));
  app.get('/batches', (req) => students.listBatches(db, req.actor));
  app.get('/students', (req) => students.listStudents(db, req.actor, req.query as Q));
  app.get('/students/roll-numbers', (req) => students.rollNumbers(db, req.actor));
  app.get('/students/:id', (req) => students.getStudent(db, req.actor, (req.params as P).id!));
  app.get('/students/:id/tests', (req) =>
    tests.studentTests(db, req.actor, (req.params as P).id!, (req.query as Q).page),
  );
  app.patch('/students/:id', (req) =>
    students.updateStudent(db, req.actor, (req.params as P).id!, req.body as never),
  );
  app.post('/students/:id/status', (req) =>
    students.setStudentStatus(
      db,
      req.actor,
      (req.params as P).id!,
      (req.body as { status?: unknown })?.status,
    ),
  );
  app.delete('/students/:id', (req) =>
    students.deleteStudent(db, req.actor, (req.params as P).id!),
  );
  app.post('/students', (req) => students.createStudent(db, req.actor, req.body as never));
  app.post('/students/import', (req) =>
    students.importStudents(db, req.actor, (req.body as { rows?: unknown })?.rows),
  );

  /* ----------------------------------------------------------- attendance */
  app.get('/attendance', (req) => {
    const q = req.query as Q;
    return attendance.getAttendance(db, req.actor, q.batchId ?? '', q.date ?? '');
  });
  app.put('/attendance', (req) => attendance.saveAttendance(db, req.actor, req.body));
  app.get('/attendance/monthly', (req) => {
    const q = req.query as Q;
    return attendance.monthlyAttendance(db, req.actor, q.batchId ?? '', q.page);
  });

  /* ----------------------------------------------------------- fees */
  app.get('/fees/summary', (req) => fees.feeSummary(db, req.actor));
  app.get('/fees/dues', (req) => {
    const q = req.query as Q;
    return fees.listDues(db, req.actor, q.tab ?? 'overdue', q);
  });
  app.get('/students/:id/ledger', (req) => fees.ledger(db, req.actor, (req.params as P).id!));
  app.put('/students/:id/installments', (req) =>
    fees.updatePlan(db, req.actor, (req.params as P).id!, req.body as never),
  );
  app.post('/students/:id/payments', (req) => {
    const key = req.headers['idempotency-key'];
    return fees.recordPayment(
      db,
      req.actor,
      (req.params as P).id!,
      req.body as never,
      typeof key === 'string' && key.length <= 100 ? key : undefined,
    );
  });
  app.get('/receipts', (req) => fees.listReceipts(db, req.actor, req.query as Q));
  app.get('/receipts/:no', (req) => fees.getReceipt(db, req.actor, (req.params as P).no!));
  app.post('/receipts/:no/void', (req) =>
    fees.voidReceipt(
      db,
      req.actor,
      (req.params as P).no!,
      (req.body as { reason?: unknown })?.reason,
    ),
  );

  /* ----------------------------------------------------------- tests */
  app.get('/tests', (req) => tests.listTests(db, req.actor, (req.query as Q).page));
  app.get('/tests/:id', (req) => tests.getTest(db, req.actor, (req.params as P).id!));
  app.post('/tests', (req) => tests.createTest(db, req.actor, req.body as never));
  app.put('/tests/:id/scores', (req) => {
    const b = req.body as { marks?: unknown; cleared?: unknown } | null;
    return tests.saveMarks(db, req.actor, (req.params as P).id!, b?.marks, b?.cleared);
  });

  /* ----------------------------------------------------------- online exams (staff) */
  const picture = (reply: FastifyReply, img: { mime: string; data: Buffer }, cache: string) =>
    reply.header('Cache-Control', cache).type(img.mime).send(img.data);

  app.get('/exams', (req) => exams.listExams(db, req.actor, (req.query as Q).page));
  app.post('/exams', (req) => exams.createExam(db, req.actor, req.body as never));
  app.get('/exams/:id', (req) => exams.getExam(db, req.actor, (req.params as P).id!));
  app.patch('/exams/:id', (req) =>
    exams.updateExam(db, req.actor, (req.params as P).id!, req.body as never),
  );
  app.delete('/exams/:id', (req) => exams.deleteExam(db, req.actor, (req.params as P).id!));
  app.put('/exams/:id/questions/:qid', (req) => {
    const p = req.params as P;
    return exams.updateQuestion(db, req.actor, p.id!, p.qid!, req.body as never);
  });
  app.put('/exams/:id/questions/:qid/image', (req) => {
    const p = req.params as P;
    const data = (req.body as { data?: unknown } | null)?.data;
    return exams.setImage(db, req.actor, p.id!, p.qid!, data);
  });
  app.get('/exams/:id/images/:imageId', async (req, reply) => {
    const p = req.params as P;
    const img = await exams.getImage(db, req.actor, p.id!, p.imageId!);
    return picture(reply, img, 'private, max-age=3600');
  });
  app.put('/exams/:id/answer-key', (req) =>
    exams.setAnswerKey(db, req.actor, (req.params as P).id!, req.body),
  );
  app.get('/exams/:id/candidates', (req) =>
    exams.listCandidates(db, req.actor, (req.params as P).id!),
  );
  app.post('/exams/:id/candidates/:cid/reset-pin', (req) => {
    const p = req.params as P;
    return exams.resetPin(db, req.actor, p.id!, p.cid!);
  });
  app.post('/exams/:id/start', (req) => exams.startExam(db, req.actor, (req.params as P).id!));
  app.post('/exams/:id/end', (req) => exams.endExam(db, req.actor, (req.params as P).id!));
  app.post('/exams/:id/time', (req) =>
    exams.addTime(db, req.actor, (req.params as P).id!, req.body),
  );
  app.post('/exams/:id/release', (req) =>
    exams.releaseResults(
      db,
      req.actor,
      (req.params as P).id!,
      (req.body as { released?: unknown })?.released,
    ),
  );
  app.get('/exams/:id/results', (req) => exams.getResults(db, req.actor, (req.params as P).id!));

  /* ----------------------------------------------------------- exam room (students) */
  const tokenOf = (req: FastifyRequest) => req.cookies[room.ROOM.cookie];
  // The whole lab comes from one internet address, so the limit is per student, not per address.
  const perStudent = {
    config: {
      rateLimit: {
        max: 300,
        timeWindow: '1 minute',
        keyGenerator: (req: FastifyRequest) => room.roomKey(tokenOf(req), req.ip),
      },
    },
  };
  app.post(
    '/exam-room/login',
    {
      config: {
        rateLimit: {
          max: 15,
          timeWindow: '1 minute',
          hook: 'preHandler', // the roll number is in the body
          keyGenerator: (req: FastifyRequest) =>
            `${req.ip}|${String((req.body as { rollNo?: unknown } | null)?.rollNo)
              .slice(0, 40)
              .trim()
              .toLowerCase()}`,
        },
      },
    },
    async (req, reply) => {
      const r = await room.login(db, req.body);
      reply.setCookie(room.ROOM.cookie, r.token, {
        path: '/api/v1/exam-room',
        httpOnly: true,
        secure: opts.cookieSecure,
        sameSite: 'lax',
        maxAge: room.ROOM.hours * 3600,
      });
      return r.state;
    },
  );
  app.post('/exam-room/logout', perStudent, async (req, reply) => {
    await room.logout(db, tokenOf(req));
    reply.clearCookie(room.ROOM.cookie, { path: '/api/v1/exam-room' });
    return { ok: true };
  });
  app.get('/exam-room', perStudent, (req) => room.state(db, tokenOf(req)));
  app.post('/exam-room/begin', perStudent, (req) => room.begin(db, tokenOf(req)));
  app.get('/exam-room/paper', perStudent, (req) => room.paper(db, tokenOf(req)));
  app.get('/exam-room/images/:imageId', perStudent, async (req, reply) => {
    const img = await room.image(db, tokenOf(req), (req.params as P).imageId!);
    // Never kept on a shared lab PC, where the next group would find it.
    return picture(reply, img, 'no-store');
  });
  app.put('/exam-room/answers', perStudent, (req) =>
    room.save(db, tokenOf(req), req.body as never),
  );
  app.post('/exam-room/submit', perStudent, (req) =>
    room.save(db, tokenOf(req), req.body as never, true),
  );
  app.get('/exam-room/home', perStudent, (req) => room.home(db, tokenOf(req)));
  app.get('/exam-room/result', perStudent, (req) =>
    room.result(db, tokenOf(req), (req.query as Q).examId),
  );
  app.get('/exam-room/questions', perStudent, (req) =>
    room.questionList(db, tokenOf(req), req.query),
  );
  app.put('/exam-room/bookmarks/:questionId', perStudent, (req) =>
    room.bookmark(db, tokenOf(req), (req.params as P).questionId!, req.body),
  );
  app.get('/exam-room/toppers', perStudent, (req) =>
    room.toppers(db, tokenOf(req), (req.query as Q).month),
  );

  /* ----------------------------------------------------------- office */
  app.get('/enquiries', (req) => office.listEnquiries(db, req.actor, req.query as Q));
  app.get('/enquiries/:id', (req) => office.getEnquiry(db, req.actor, (req.params as P).id!));
  app.post('/enquiries', (req) => office.createEnquiry(db, req.actor, req.body as never));
  app.patch('/enquiries/:id', (req) =>
    office.updateEnquiry(db, req.actor, (req.params as P).id!, req.body as never),
  );

  app.get('/staff', (req) => office.listStaff(db, req.actor, (req.query as Q).page));
  app.post('/staff', (req) => office.createStaff(db, req.actor, req.body as never));
  app.post('/staff/:id/status', (req) =>
    office.setStaffStatus(
      db,
      req.actor,
      (req.params as P).id!,
      (req.body as { status?: unknown })?.status,
    ),
  );
  app.post('/staff/:id/reset-pin', (req) =>
    office.resetStaffPin(db, req.actor, (req.params as P).id!),
  );

  app.get('/finance/month', (req) => office.financeMonth(db, req.actor));
  app.get('/finance/entries', (req) => office.financeEntries(db, req.actor, req.query as Q));
  app.post('/expenses', (req) => office.addExpense(db, req.actor, req.body as never));
  app.post('/expenses/:id/pay', (req) =>
    office.payExpense(db, req.actor, (req.params as P).id!, req.body as never),
  );
  app.get('/reports/exports', (req) => reports.listExports(db, req.actor, (req.query as Q).page));
  app.get('/reports/:key', (req) =>
    reports.buildReport(db, req.actor, (req.params as P).key!, req.query as never),
  );

  /* ----------------------------------------------------------- overview */
  app.get('/dashboard', (req) => overview.dashboard(db, req.actor));
  app.get('/whatsapp/queue', (req) => {
    const q = req.query as Q;
    return overview.whatsappQueue(db, req.actor, {
      kind: q.kind,
      ids: q.ids ? q.ids.split(',').filter(Boolean) : undefined,
    });
  });
  app.post('/whatsapp/log', (req) => overview.logWhatsappSend(db, req.actor, req.body));
  app.get('/parent/overview', (req) => overview.parentOverview(db, req.actor));
}
