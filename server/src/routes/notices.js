import { Router } from 'express';
import { z } from 'zod';
import { one, rows } from '../db.js';
import { parse, opt, id, text, notFound, bad, insert, update, audit } from '../util.js';
import { allow, isAdmin } from '../auth.js';
import { noticeVisible, publishDueNotices } from '../services/notify.js';
import { upload, saveUpload, sendFile } from '../services/files.js';

const noticeSchema = z.object({
  title: text(150),
  body: text(5000),
  category: z.enum(['general', 'holiday', 'cancellation', 'schedule', 'fee', 'examination', 'competition', 'event', 'emergency']).optional(),
  audience: z.enum(['all', 'batches', 'students', 'instructors', 'parents']).optional(),
  target_ids: z.array(id).optional(),
  pinned: z.boolean().optional(),
  require_ack: z.boolean().optional(),
  publish_at: z.iso.datetime({ offset: true }).optional(),
  expires_at: opt(z.iso.datetime({ offset: true })),
});

const checkTargets = (n) => {
  if (['batches', 'students'].includes(n.audience) && !n.target_ids?.length) throw bad(`Choose which ${n.audience} should see this`);
};

export const noticeRouter = Router();

/** A notice this user is allowed to read, or 404. */
async function readable(req) {
  const nid = parse(id, req.params.id);
  const n = isAdmin(req.user)
    ? await one('SELECT * FROM notices WHERE id=$1', [nid])
    : await one(
      `SELECT * FROM notices n WHERE n.id=$1 AND n.publish_at <= now() AND (n.expires_at IS NULL OR n.expires_at > now()) AND ${noticeVisible('$2', '$3')}`,
      [nid, req.user.id, req.user.role]);
  if (!n) throw notFound('Notice not found');
  return n;
}

noticeRouter.get('/', async (req, res) => {
  if (isAdmin(req.user)) {
    return res.json(await rows(
      `SELECT n.*, (SELECT COUNT(*) FROM notice_reads r WHERE r.notice_id=n.id) AS views,
              (SELECT COUNT(*) FROM notice_reads r WHERE r.notice_id=n.id AND r.acked_at IS NOT NULL) AS acks
       FROM notices n ORDER BY pinned DESC, publish_at DESC LIMIT 300`));
  }
  res.json(await rows(
    `SELECT n.id, n.title, n.body, n.category, n.pinned, n.require_ack, n.publish_at, n.attachment, r.viewed_at, r.acked_at
     FROM notices n LEFT JOIN notice_reads r ON r.notice_id=n.id AND r.user_id=$1
     WHERE n.publish_at <= now() AND (n.expires_at IS NULL OR n.expires_at > now()) AND ${noticeVisible('$1', '$2')}
     ORDER BY n.pinned DESC, n.publish_at DESC LIMIT 300`, [req.user.id, req.user.role]));
});

noticeRouter.post('/', allow(), async (req, res) => {
  const d = parse(noticeSchema, req.body);
  checkTargets(d);
  const n = await insert('notices', { ...d, created_by: req.user.id });
  await publishDueNotices();
  await audit(req.user, 'create', 'notice', n.id, { title: n.title, audience: n.audience });
  res.status(201).json(n);
});

noticeRouter.patch('/:id', allow(), async (req, res) => {
  const d = parse(noticeSchema.partial(), req.body);
  const old = await readable(req);
  checkTargets({ ...old, ...d });
  const n = await update('notices', old.id, d);
  await publishDueNotices();
  await audit(req.user, 'update', 'notice', n.id, d);
  res.json(n);
});

noticeRouter.delete('/:id', allow(), async (req, res) => {
  const n = await readable(req);
  await rows('DELETE FROM notices WHERE id=$1', [n.id]);
  await audit(req.user, 'delete', 'notice', n.id, { title: n.title });
  res.json({ ok: true });
});

noticeRouter.post('/:id/view', async (req, res) => {
  const n = await readable(req);
  await rows('INSERT INTO notice_reads (notice_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [n.id, req.user.id]);
  res.json({ ok: true });
});

noticeRouter.post('/:id/ack', async (req, res) => {
  const n = await readable(req);
  await rows(
    `INSERT INTO notice_reads (notice_id, user_id, acked_at) VALUES ($1,$2,now())
     ON CONFLICT (notice_id, user_id) DO UPDATE SET acked_at=COALESCE(notice_reads.acked_at, now())`, [n.id, req.user.id]);
  res.json({ ok: true });
});

noticeRouter.get('/:id/reads', allow(), async (req, res) => {
  const n = await readable(req);
  res.json(await rows(
    'SELECT u.full_name, u.role, r.viewed_at, r.acked_at FROM notice_reads r JOIN users u ON u.id=r.user_id WHERE r.notice_id=$1 ORDER BY u.full_name', [n.id]));
});

noticeRouter.post('/:id/attachment', allow(), upload, async (req, res) => {
  const n = await readable(req);
  await update('notices', n.id, { attachment: await saveUpload(req.file) });
  res.json({ ok: true });
});
noticeRouter.get('/:id/attachment', async (req, res) => sendFile(res, (await readable(req)).attachment));
