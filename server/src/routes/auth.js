import { Router } from 'express';
import { randomInt } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { one, rows } from '../db.js';
import { parse, text, opt, bad, HttpError, update, audit } from '../util.js';
import { authenticate, signToken, checkPassword, hashPassword, publicUser } from '../auth.js';
import { phone } from '../services/students.js';

export const password = z.string().min(8, 'at least 8 characters').max(72);
const limiter = rateLimit({ windowMs: 15 * 60_000, limit: Number(process.env.AUTH_RATE_LIMIT || 20), standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts, try again later' } });

const findByLogin = (v) => one('SELECT * FROM users WHERE lower(email)=lower($1) OR phone=$1 OR lower(username)=lower($1)', [v]);

/** Deliver a reset code. Plug an SMS/email provider in through OTP_WEBHOOK_URL. */
async function sendOtp(user, code) {
  const message = `Your password reset code is ${code}. It expires in 10 minutes.`;
  if (process.env.OTP_WEBHOOK_URL) {
    await fetch(process.env.OTP_WEBHOOK_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: user.phone, email: user.email, message }) });
  } else if (process.env.NODE_ENV !== 'production') {
    console.log(`[DEV OTP] user ${user.id}: ${code}`);
  } else {
    console.warn('OTP_WEBHOOK_URL is not set; password reset codes cannot be delivered');
  }
}

export const authRouter = Router();

authRouter.post('/login', limiter, async (req, res) => {
  const d = parse(z.object({ login: text(120), password: text(72) }), req.body);
  const user = await findByLogin(d.login);
  if (!user || !(await checkPassword(d.password, user.password_hash))) throw new HttpError(401, 'Wrong login or password');
  if (!user.active) throw new HttpError(403, 'This account is deactivated');
  res.json({ token: signToken(user), user: publicUser(user) });
});

authRouter.post('/forgot-password', limiter, async (req, res) => {
  const { login } = parse(z.object({ login: text(120) }), req.body);
  const user = await findByLogin(login);
  if (user?.active) {
    const code = String(randomInt(100000, 1000000));
    await rows('UPDATE password_otps SET used=TRUE WHERE user_id=$1', [user.id]);
    await rows("INSERT INTO password_otps (user_id, code_hash, expires_at) VALUES ($1,$2, now() + interval '10 minutes')", [user.id, await hashPassword(code)]);
    await sendOtp(user, code).catch((e) => console.error('OTP delivery failed', e.message));
  }
  // Same answer either way so accounts cannot be discovered.
  res.json({ ok: true });
});

authRouter.post('/reset-password', limiter, async (req, res) => {
  const d = parse(z.object({ login: text(120), code: text(6), password }), req.body);
  const user = await findByLogin(d.login);
  const otp = user && (await one(
    'UPDATE password_otps SET attempts=attempts+1 WHERE user_id=$1 AND NOT used AND expires_at > now() AND attempts < 5 RETURNING *', [user.id]));
  if (!otp || !(await checkPassword(d.code, otp.code_hash))) throw bad('Invalid or expired code');
  await rows('UPDATE password_otps SET used=TRUE WHERE id=$1', [otp.id]);
  await rows('UPDATE users SET password_hash=$2, must_change_password=FALSE, token_version=token_version+1 WHERE id=$1', [user.id, await hashPassword(d.password)]);
  res.json({ ok: true });
});

authRouter.use(authenticate);

authRouter.get('/me', (req, res) => res.json(publicUser(req.user)));

authRouter.patch('/me', async (req, res) => {
  const d = parse(z.object({ full_name: text(120).optional(), email: opt(z.email()), phone: opt(phone) }), req.body);
  res.json(publicUser(await update('users', req.user.id, d)));
});

authRouter.post('/change-password', async (req, res) => {
  const d = parse(z.object({ current: text(72), password }), req.body);
  if (!(await checkPassword(d.current, req.user.password_hash))) throw bad('Current password is wrong');
  if (d.current === d.password) throw bad('Choose a different password');
  const user = await update('users', req.user.id, { password_hash: await hashPassword(d.password), must_change_password: false, token_version: req.user.token_version + 1 });
  await audit(user, 'change_password', 'user', user.id);
  res.json({ token: signToken(user), user: publicUser(user) });
});

// Signs out every device.
authRouter.post('/logout', async (req, res) => {
  await rows('UPDATE users SET token_version=token_version+1 WHERE id=$1', [req.user.id]);
  res.json({ ok: true });
});
