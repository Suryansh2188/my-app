import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { authenticate } from './auth.js';
import { authRouter } from './routes/auth.js';
import { studentRouter } from './routes/students.js';
import { batchRouter, sessionRouter, attendanceRouter } from './routes/classes.js';
import { feeRouter } from './routes/fees.js';
import { noticeRouter } from './routes/notices.js';
import { instructorRouter, parentRouter, userRouter } from './routes/people.js';
import { beltRouter, examRouter } from './routes/exams.js';
import { leaveRouter, expenseRouter, notificationRouter, settingsRouter, auditRouter } from './routes/misc.js';
import { dashboardRouter, reportRouter } from './routes/insights.js';

export const app = express();
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
const origins = process.env.CORS_ORIGINS?.split(',');
app.use(cors({ origin: origins ?? (process.env.NODE_ENV === 'production' ? false : true), exposedHeaders: ['Content-Disposition'] }));
app.use(express.json({ limit: '200kb' }));
app.use((req, _res, next) => { req.body ??= {}; next(); });

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api/auth', authRouter);

const api = express.Router();
api.use(authenticate);
for (const [path, router] of Object.entries({
  students: studentRouter, batches: batchRouter, sessions: sessionRouter, attendance: attendanceRouter, fees: feeRouter,
  notices: noticeRouter, instructors: instructorRouter, parents: parentRouter, users: userRouter, belts: beltRouter,
  exams: examRouter, leave: leaveRouter, expenses: expenseRouter, notifications: notificationRouter,
  settings: settingsRouter, audit: auditRouter, dashboard: dashboardRouter, reports: reportRouter,
})) api.use(`/${path}`, router);
app.use('/api', api);

app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

const PG_ERRORS = { 23505: [409, 'That already exists (duplicate value)'], 23503: [400, 'Refers to a record that does not exist'], 23514: [400, 'A value is out of range'], '22P02': [400, 'Invalid value'], 22008: [400, 'Invalid date'] };

app.use((err, _req, res, _next) => {
  if (res.headersSent) return res.end();
  const [status, message] = PG_ERRORS[err.code] ?? [err.status ?? (err.name === 'MulterError' ? 400 : 500), err.message];
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong' : message });
});
