import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import QRCode from 'qrcode';
import { fileTypeFromBuffer } from 'file-type';
import { z } from 'zod';
import { prisma } from './db.js';
import { authenticate, admin, owner, hashToken, makeOpaqueToken, signAccess, resolveTrustedOrigins, protectRequestOrigins } from './security.js';
import { uploadTemporary, readTemporary, deleteTemporary } from './media.js';
import { eventDeletionDisposition } from './event-deletion.js';

export const app = express();
app.set('trust proxy', 1);
app.use(helmet());
const trustedFrontendOrigins = resolveTrustedOrigins();
app.use(cookieParser());
app.use(protectRequestOrigins(trustedFrontendOrigins));
app.use(cors({ origin: trustedFrontendOrigins, credentials: true }));
app.use(express.json({ limit: '1mb' }));
const limiter = (windowMs, limit, error, options = {}) => rateLimit({ windowMs, limit, standardHeaders: 'draft-8', legacyHeaders: false, message: { error }, ...options });
const authLimiter = limiter(15 * 60 * 1000, 120, 'Too many authentication requests. Try again shortly.');
const loginLimiter = limiter(15 * 60 * 1000, 10, 'Too many sign-in attempts. Try again in 15 minutes.', { skipSuccessfulRequests: true });
const invitationAcceptLimiter = limiter(15 * 60 * 1000, 10, 'Too many invitation attempts. Try again in 15 minutes.');
const passwordResetRequestLimiter = limiter(60 * 60 * 1000, 5, 'Too many password reset requests. Try again in an hour.');
const passwordResetCompleteLimiter = limiter(15 * 60 * 1000, 10, 'Too many password reset attempts. Try again in 15 minutes.');
const passwordChangeLimiter = limiter(15 * 60 * 1000, 10, 'Too many password change attempts. Try again in 15 minutes.');
const invitationCreateLimiter = limiter(60 * 60 * 1000, 30, 'Too many invitations created. Try again in an hour.');
const screenshotUploadLimiter = limiter(60 * 60 * 1000, 20, 'Too many screenshot uploads. Try again in an hour.');
const attendanceLimiter = limiter(60 * 1000, 30, 'Too many attendance attempts. Try again shortly.');
const qrCreateLimiter = limiter(60 * 1000, 30, 'Too many QR generation requests. Try again shortly.');
const announcementLimiter = limiter(60 * 60 * 1000, 20, 'Too many announcements. Try again in an hour.');
app.use('/api/auth', authLimiter);
const imageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: Number(process.env.SCREENSHOT_MAX_FILE_SIZE_MB || 10) * 1024 * 1024 }, fileFilter: (_req, file, cb) => {
  const allowed = (process.env.SCREENSHOT_ALLOWED_FORMATS || 'jpg,jpeg,png,webp').split(',');
  const ext = file.originalname.split('.').pop()?.toLowerCase();
  cb(null, ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype) && allowed.includes(ext));
} });
const safeUser = (user) => ({ id: user.id, email: user.email, username: user.username, role: user.role, displayName: user.displayName, status: user.status, avatarUrl: user.avatarUrl, joinedAt: user.joinedAt });
const eventSchema = z.object({ title: z.string().min(2).max(120), slug: z.string().min(2).max(140).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), description: z.string().min(1), eventType: z.string().default('RUN'), startsAt: z.coerce.date(), endsAt: z.coerce.date().optional(), location: z.string().min(1), locationDescription: z.string().optional(), mapUrl: z.string().url().optional().or(z.literal('')), registrationOpensAt: z.coerce.date().optional(), registrationClosesAt: z.coerce.date().optional(), capacity: z.coerce.number().int().positive().optional(), status: z.enum(['DRAFT','PUBLISHED','REGISTRATION_OPEN','REGISTRATION_CLOSED','COMPLETED','CANCELLED']).default('DRAFT'), mandatoryDistanceKm: z.coerce.number().min(0.1).default(3), distancesKm: z.array(z.coerce.number().min(0.001)).default([3,5,6,8]), instructions: z.string().optional(), waitlistEnabled: z.boolean().default(true), cancellationLeadHours: z.coerce.number().int().min(0).default(0), repeatWeeklyUntil: z.coerce.date().optional() });
const eventIdSchema = z.string().min(20).max(30).regex(/^c[a-z0-9]+$/i);
const eventDeleteSchema = z.object({ confirmationTitle: z.string().min(1).max(120), reason: z.string().max(500).optional() });
const runSchema = z.object({ eventId: z.string().min(1), distanceKm: z.coerce.number().min(0.001), durationSeconds: z.coerce.number().int().positive(), averagePaceSecondsKm: z.coerce.number().int().positive(), activityDate: z.coerce.date() });

async function audit(actorId, action, entityType, entityId, details = {}) {
  await prisma.auditLog.create({ data: { actorId, action, entityType, entityId, details } });
}
async function notify(userId, type, title, message) { await prisma.notification.create({ data: { userId, type, title, message } }); }
async function grantEligibleAchievements(memberId) {
  const [verifiedRuns, distance, definitions, existing] = await Promise.all([
    prisma.runningSubmission.count({ where: { memberId, status: 'VERIFIED' } }),
    prisma.runningSubmission.aggregate({ where: { memberId, status: 'VERIFIED' }, _sum: { distanceKm: true } }),
    prisma.achievement.findMany(),
    prisma.userAchievement.findMany({ where: { userId: memberId }, select: { achievementId: true } })
  ]);
  const owned = new Set(existing.map(x => x.achievementId));
  const eligible = definitions.filter(a => !owned.has(a.id) && (a.key === 'first_verified_run' ? verifiedRuns > 0 : a.threshold !== null && (a.key.startsWith('runs_') ? verifiedRuns >= a.threshold : (distance._sum.distanceKm || 0) >= a.threshold)));
  for (const achievement of eligible) {
    await prisma.userAchievement.create({ data: { userId: memberId, achievementId: achievement.id } });
    await notify(memberId, 'ACHIEVEMENT', 'Achievement unlocked', `You earned “${achievement.name}”.`);
  }
}
function sessionCookieOptions(path) {
  const secure = process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production';
  return { httpOnly: true, secure, sameSite: secure ? 'none' : 'lax', maxAge: 7 * 86400000, path };
}

function setSession(res, user, sessionId, refresh) {
  const access = signAccess(user, sessionId);
  res.cookie('playclub_access', access, { ...sessionCookieOptions('/'), maxAge: 15 * 60 * 1000 });
  res.cookie('playclub_refresh', refresh, sessionCookieOptions('/api/auth'));
}

app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'the-play-club-api' }));
app.post('/api/auth/login', loginLimiter, async (req, res, next) => {
  try {
    const data = z.object({ identifier: z.string().min(1), password: z.string().min(1) }).parse(req.body);
    const user = await prisma.user.findFirst({ where: { OR: [{ email: data.identifier.toLowerCase() }, { username: data.identifier.toLowerCase() }] } });
    if (!user || user.status !== 'ACTIVE' || !(await bcrypt.compare(data.password, user.passwordHash))) return res.status(401).json({ error: 'Invalid login details' });
    const refresh = makeOpaqueToken();
    const session = await prisma.sessionToken.create({ data: { userId: user.id, tokenHash: hashToken(refresh), expiresAt: new Date(Date.now() + 7 * 86400000) } });
    setSession(res, user, session.id, refresh);
    await audit(user.id, 'AUTH_LOGIN', 'User', user.id);
    res.json({ user: safeUser(user) });
  } catch (err) { next(err); }
});
app.post('/api/auth/refresh', async (req, res) => {
  const token = req.cookies?.playclub_refresh;
  if (!token) return res.status(401).json({ error: 'Session expired' });
  const tokenHash = hashToken(token);
  const old = await prisma.sessionToken.findUnique({ where: { tokenHash } });
  if (!old || old.expiresAt <= new Date()) return res.status(401).json({ error: 'Session expired' });
  const nextToken = makeOpaqueToken();
  const rotated = await prisma.$transaction(async tx => {
    const consumed = await tx.sessionToken.deleteMany({ where: { id: old.id, tokenHash, expiresAt: { gt: new Date() } } });
    if (consumed.count !== 1) return null;
    const user = await tx.user.findFirst({ where: { id: old.userId, status: 'ACTIVE' } });
    if (!user) return null;
    const session = await tx.sessionToken.create({ data: { userId: user.id, tokenHash: hashToken(nextToken), expiresAt: new Date(Date.now() + 7 * 86400000) } });
    return { user, session };
  });
  if (!rotated) return res.status(401).json({ error: 'Session expired or already used' });
  setSession(res, rotated.user, rotated.session.id, nextToken);
  res.json({ user: safeUser(rotated.user) });
});
app.post('/api/auth/logout', async (req, res) => {
  const token = req.cookies?.playclub_refresh;
  const sessions = [];
  if (token) sessions.push({ tokenHash: hashToken(token) });
  const access = req.cookies?.playclub_access;
  if (access) {
    try {
      const payload = jwt.verify(access, process.env.JWT_ACCESS_SECRET, { issuer: 'the-play-club' });
      if (payload.sid && payload.sub) sessions.push({ id: payload.sid, userId: payload.sub });
    } catch { /* An invalid access cookie is still cleared below. */ }
  }
  if (sessions.length) await prisma.sessionToken.deleteMany({ where: { OR: sessions } });
  res.clearCookie('playclub_access', sessionCookieOptions('/')); res.clearCookie('playclub_refresh', sessionCookieOptions('/api/auth'));
  res.status(204).end();
});
app.get('/api/auth/me', authenticate, async (req, res) => res.json({ user: req.user }));
app.post('/api/invitations', authenticate, admin, invitationCreateLimiter, async (req, res, next) => {
  try {
    const data = z.object({ email: z.string().email().optional() }).parse(req.body);
    const token = makeOpaqueToken();
    const days = Number(process.env.INVITATION_EXPIRY_DAYS || 7);
    const invitation = await prisma.invitation.create({ data: { tokenHash: hashToken(token), email: data.email?.toLowerCase(), creatorId: req.user.id, expiresAt: new Date(Date.now() + days * 86400000) } });
    await audit(req.user.id, 'INVITATION_CREATED', 'Invitation', invitation.id);
    let emailDelivery = 'not-configured';
    if (data.email && process.env.SMTP_HOST) {
      try {
        const transport = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true', auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined });
        await transport.sendMail({ from: process.env.EMAIL_FROM || 'The Play Club <no-reply@theplay.club>', to: data.email, subject: 'You’re invited to The Play Club', text: `You’ve been invited to join The Play Club. Accept within ${days} days: ${process.env.FRONTEND_URL}/accept-invitation?token=${encodeURIComponent(token)}` });
        emailDelivery = 'sent';
      } catch { emailDelivery = 'failed-share-link-manually'; }
    }
    res.status(201).json({ id: invitation.id, token, expiresAt: invitation.expiresAt, emailDelivery, acceptancePath: `/accept-invitation?token=${token}` });
  } catch (err) { next(err); }
});
app.post('/api/invitations/:id/revoke', authenticate, admin, async (req, res) => {
  const item = await prisma.invitation.findUnique({ where: { id: req.params.id } });
  if (!item || item.acceptedAt) return res.status(404).json({ error: 'Pending invitation not found' });
  const updated = await prisma.invitation.update({ where: { id: item.id }, data: { revokedAt: new Date() } });
  await audit(req.user.id, 'INVITATION_REVOKED', 'Invitation', item.id); res.json({ id: updated.id, revokedAt: updated.revokedAt });
});
app.get('/api/invitations', authenticate, admin, async (_req, res) => {
  const items = await prisma.invitation.findMany({ orderBy: { createdAt: 'desc' }, include: { creator: { select: { displayName: true } }, acceptedBy: { select: { displayName: true } } } });
  res.json(items.map(({ tokenHash, ...x }) => ({ ...x, status: x.revokedAt ? 'REVOKED' : x.acceptedAt ? 'ACCEPTED' : x.expiresAt < new Date() ? 'EXPIRED' : 'PENDING' })));
});
app.post('/api/invitations/accept', invitationAcceptLimiter, async (req, res, next) => {
  try {
    const data = z.object({ token: z.string().min(20), email: z.string().email(), username: z.string().min(3).max(32).regex(/^[a-zA-Z0-9_]+$/), displayName: z.string().min(2), password: z.string().min(10) }).parse(req.body);
    const invite = await prisma.invitation.findUnique({ where: { tokenHash: hashToken(data.token) } });
    if (!invite || invite.revokedAt || invite.acceptedAt || invite.expiresAt < new Date() || (invite.email && invite.email.toLowerCase() !== data.email.toLowerCase())) return res.status(400).json({ error: 'Invitation is invalid or expired' });
    const hash = await bcrypt.hash(data.password, 12);
    const user = await prisma.$transaction(async tx => {
      const created = await tx.user.create({ data: { email: data.email.toLowerCase(), username: data.username.toLowerCase(), displayName: data.displayName, passwordHash: hash } });
      const claimed = await tx.invitation.updateMany({ where: { id: invite.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, data: { acceptedAt: new Date(), acceptedById: created.id } });
      if (claimed.count !== 1) throw Object.assign(new Error('Invitation is invalid or expired'), { status: 400 });
      await tx.auditLog.create({ data: { actorId: created.id, action: 'INVITATION_ACCEPTED', entityType: 'Invitation', entityId: invite.id } });
      return created;
    });
    const refresh = makeOpaqueToken();
    const session = await prisma.sessionToken.create({ data: { userId: user.id, tokenHash: hashToken(refresh), expiresAt: new Date(Date.now() + 7 * 86400000) } });
    setSession(res, user, session.id, refresh);
    res.status(201).json({ user: safeUser(user) });
  } catch (err) { next(err); }
});

app.get('/api/events', async (_req, res) => {
  const where = { archivedAt: null, status: { in: ['PUBLISHED','REGISTRATION_OPEN','REGISTRATION_CLOSED','COMPLETED'] } };
  const items = await prisma.event.findMany({ where, orderBy: { startsAt: 'asc' } });
  res.json(items.map(({ qrSecret, ...item }) => item));
});
app.get('/api/admin/events', authenticate, admin, async (_req,res)=>res.json((await prisma.event.findMany({where:{archivedAt:null},orderBy:{startsAt:'asc'},include:{_count:{select:{registrations:true,attendances:true,submissions:true}}}})).map(({qrSecret,...item})=>item)));
app.get('/api/admin/events/archived', authenticate, admin, async (_req,res)=>res.json((await prisma.event.findMany({where:{archivedAt:{not:null}},orderBy:{archivedAt:'desc'},include:{_count:{select:{registrations:true,attendances:true,submissions:true}}}})).map(({qrSecret,...item})=>item)));
app.post('/api/events', authenticate, admin, async (req, res, next) => {
  try {
    const parsed = eventSchema.parse(req.body); const { repeatWeeklyUntil, ...data } = parsed;
    const weeks = repeatWeeklyUntil ? Math.floor((repeatWeeklyUntil.getTime() - data.startsAt.getTime()) / (7 * 86400000)) : 0;
    if (repeatWeeklyUntil && (weeks < 1 || weeks > 51)) return res.status(400).json({ error: 'Choose a repeat-until date at least one week later and within 52 occurrences.' });
    const created = await prisma.$transaction(async tx => {
      let seriesId;
      if (repeatWeeklyUntil) { const series = await tx.eventSeries.create({ data: { title: data.title, startsOn: data.startsAt, endsOn: repeatWeeklyUntil, createdById: req.user.id } }); seriesId = series.id; }
      const rows = [];
      for (let i=0;i<=weeks;i++) {
        const shift = i * 7 * 86400000; const startsAt = new Date(data.startsAt.getTime()+shift); const suffix = startsAt.toISOString().slice(0,10);
        const row = await tx.event.create({ data: { ...data, startsAt, endsAt: data.endsAt ? new Date(data.endsAt.getTime()+shift) : undefined, registrationOpensAt: data.registrationOpensAt ? new Date(data.registrationOpensAt.getTime()+shift) : undefined, registrationClosesAt: data.registrationClosesAt ? new Date(data.registrationClosesAt.getTime()+shift) : undefined, slug: i ? `${data.slug}-${suffix}` : data.slug, seriesId, createdById: req.user.id, qrSecret: crypto.randomBytes(32).toString('hex') } });
        rows.push(row);
      }
      await tx.auditLog.create({ data: { actorId: req.user.id, action: repeatWeeklyUntil ? 'EVENT_SERIES_CREATED' : 'EVENT_CREATED', entityType: repeatWeeklyUntil ? 'EventSeries' : 'Event', entityId: repeatWeeklyUntil ? seriesId : rows[0].id, details: { count: rows.length } } });
      return rows;
    });
    const item = created[0];
    if(['PUBLISHED','REGISTRATION_OPEN'].includes(item.status)){const users=await prisma.user.findMany({where:{status:'ACTIVE'},select:{id:true}});await prisma.notification.createMany({data:users.map(u=>({userId:u.id,type:'EVENT',title:created.length>1?'New Sunday run series':'New club event',message:`${item.title} is on the calendar starting ${item.startsAt.toLocaleDateString()}.`}))})}
    const{qrSecret,...safe}=item;res.status(201).json({ ...safe, seriesCount: created.length });
  } catch (err) { next(err); }
});
app.patch('/api/events/:id', authenticate, admin, async (req, res, next) => {
  try { const data = eventSchema.partial().parse(req.body); delete data.repeatWeeklyUntil; const current=await prisma.event.findUniqueOrThrow({where:{id:req.params.id}}); if(current.archivedAt)return res.status(410).json({error:'Event is archived and cannot be changed.'}); const allowed={DRAFT:['PUBLISHED','REGISTRATION_OPEN','CANCELLED'],PUBLISHED:['REGISTRATION_OPEN','REGISTRATION_CLOSED','COMPLETED','CANCELLED'],REGISTRATION_OPEN:['REGISTRATION_CLOSED','COMPLETED','CANCELLED'],REGISTRATION_CLOSED:['REGISTRATION_OPEN','COMPLETED','CANCELLED'],COMPLETED:[],CANCELLED:[]}; if(data.status&&data.status!==current.status&&!allowed[current.status].includes(data.status))return res.status(409).json({error:`Cannot move event from ${current.status} to ${data.status}`}); const item = await prisma.event.update({ where: { id: req.params.id }, data }); await audit(req.user.id, 'EVENT_UPDATED', 'Event', item.id); if(item.status==='CANCELLED'&&current.status!=='CANCELLED'){const regs=await prisma.eventRegistration.findMany({where:{eventId:item.id,status:{in:['REGISTERED','WAITLISTED']}},select:{userId:true}});await prisma.notification.createMany({data:regs.map(r=>({userId:r.userId,type:'EVENT',title:'Event cancelled',message:`${item.title} has been cancelled.`}))})}const{qrSecret,...safe}=item;res.json(safe); } catch (err) { next(err); }
});
app.delete('/api/events/:id', authenticate, admin, async (req, res, next) => {
  try {
    const id = eventIdSchema.parse(req.params.id);
    const input = eventDeleteSchema.parse(req.body);
    const reason = input.reason?.trim() || null;
    const result = await prisma.$transaction(async tx => {
      const event = await tx.event.findUnique({
        where: { id },
        include: { _count: { select: { registrations: true, attendances: true, submissions: true } } }
      });
      if (!event) throw Object.assign(new Error('Event not found'), { status: 404 });
      if (event.archivedAt) throw Object.assign(new Error('Event is already archived'), { status: 409 });
      if (input.confirmationTitle !== event.title) throw Object.assign(new Error('Type the event title exactly to confirm deletion'), { status: 400 });

      const disposition = eventDeletionDisposition(event);
      if (disposition === 'CANCEL_REQUIRED') {
        throw Object.assign(new Error('Cancel this event before deleting it. Cancellation preserves its notifications and history.'), { status: 409 });
      }

      const details = {
        eventTitle: event.title,
        disposition,
        reason,
        eventStatus: event.status,
        registrations: event._count.registrations,
        attendanceRecords: event._count.attendances,
        runningSubmissions: event._count.submissions
      };

      if (disposition === 'PERMANENT_DELETE') {
        const removed = await tx.event.deleteMany({ where: { id, status: 'DRAFT', archivedAt: null } });
        if (removed.count !== 1) throw Object.assign(new Error('Event changed while deletion was in progress. Refresh and try again.'), { status: 409 });
        await tx.auditLog.create({ data: { actorId: req.user.id, action: 'EVENT_PERMANENTLY_DELETED', entityType: 'Event', entityId: id, details } });
        if (event.seriesId && await tx.event.count({ where: { seriesId: event.seriesId } }) === 0) {
          await tx.eventSeries.deleteMany({ where: { id: event.seriesId } });
        }
        return { id, title: event.title, disposition, archivedAt: null };
      }

      const archivedAt = new Date();
      const archived = await tx.event.updateMany({
        where: { id, status: event.status, archivedAt: null },
        data: { archivedAt, archiveReason: reason }
      });
      if (archived.count !== 1) throw Object.assign(new Error('Event changed while archival was in progress. Refresh and try again.'), { status: 409 });
      await tx.auditLog.create({ data: { actorId: req.user.id, action: 'EVENT_ARCHIVED', entityType: 'Event', entityId: id, details } });
      return { id, title: event.title, disposition, archivedAt };
    });
    res.json(result);
  } catch (err) { next(err); }
});

app.post('/api/events/:id/register', authenticate, async (req, res, next) => {
  try {
    const { distanceKm } = z.object({ distanceKm: z.coerce.number().min(0.001) }).parse(req.body);
    const event = await prisma.event.findUnique({ where: { id: req.params.id }, include: { _count: { select: { registrations: true } } } });
    if (!event || event.archivedAt || event.status !== 'REGISTRATION_OPEN') return res.status(400).json({ error: 'Registration is not open' });
    if (!event.distancesKm.includes(distanceKm)) return res.status(400).json({ error: 'Choose a distance configured for this event' });
    if (event.registrationOpensAt && event.registrationOpensAt > new Date() || event.registrationClosesAt && event.registrationClosesAt < new Date()) return res.status(400).json({ error: 'Registration is outside the event window' });
    const activeCount = await prisma.eventRegistration.count({ where: { eventId: event.id, status: 'REGISTERED' } });
    const full = Boolean(event.capacity && activeCount >= event.capacity);
    if (full && !event.waitlistEnabled) return res.status(409).json({ error: 'Event is full' });
    const existing=await prisma.eventRegistration.findUnique({where:{userId_eventId:{userId:req.user.id,eventId:event.id}}});
    if(existing&&existing.status!=='CANCELLED')return res.status(409).json({error:'You already have a registration for this event'});
    const item = existing ? await prisma.eventRegistration.update({where:{id:existing.id},data:{distanceKm,status:full?'WAITLISTED':'REGISTERED'}}) : await prisma.eventRegistration.create({ data: { eventId: event.id, userId: req.user.id, distanceKm, status: full ? 'WAITLISTED' : 'REGISTERED' } });
    await notify(req.user.id,'EVENT',full?'Added to event waitlist':'Event registration confirmed',`${event.title} · ${distanceKm} km`);
    res.status(201).json(item);
  } catch (err) { next(err); }
});
app.get('/api/events/mine/registrations', authenticate, async (req, res) => res.json(await prisma.eventRegistration.findMany({ where: { userId: req.user.id }, include: { event: true }, orderBy: { createdAt: 'desc' } })));
app.delete('/api/events/:id/register', authenticate, async (req, res) => {
  const registration = await prisma.eventRegistration.findUnique({ where: { userId_eventId: { userId: req.user.id, eventId: req.params.id } }, include: { event: true } });
  if (!registration) return res.status(404).json({ error: 'Registration not found' });
  const cancelAt = new Date(registration.event.startsAt.getTime() - registration.event.cancellationLeadHours * 3600000);
  if (new Date() > cancelAt) return res.status(400).json({ error: 'Cancellation period has ended' });
  await prisma.$transaction(async tx => {
    await tx.eventRegistration.update({ where: { id: registration.id }, data: { status: 'CANCELLED' } });
    if (registration.status === 'REGISTERED' && registration.event.capacity) {
      const next = await tx.eventRegistration.findFirst({ where: { eventId: registration.event.id, status: 'WAITLISTED' }, orderBy: { createdAt: 'asc' } });
      if (next) { await tx.eventRegistration.update({ where: { id: next.id }, data: { status: 'REGISTERED' } }); await tx.notification.create({data:{userId:next.userId,type:'EVENT',title:'You’re off the waitlist',message:`A place opened up for ${registration.event.title}.`}}); }
    }
  }); res.status(204).end();
});
app.post('/api/events/:id/qr', authenticate, admin, qrCreateLimiter, async (req, res, next) => {
  try { const event = await prisma.event.findUniqueOrThrow({ where: { id: req.params.id } }); const token = crypto.createHmac('sha256', event.qrSecret).update(`${event.id}:${new Date().toISOString().slice(0,10)}`).digest('hex'); const data = await QRCode.toDataURL(JSON.stringify({ eventId: event.id, token, day: new Date().toISOString().slice(0,10) })); res.json({ dataUrl: data }); } catch (err) { next(err); }
});
app.post('/api/attendance/check-in', authenticate, attendanceLimiter, async (req, res, next) => {
  try {
    const { eventId, token, day } = z.object({ eventId: z.string(), token: z.string(), day: z.string() }).parse(req.body);
    const event = await prisma.event.findUnique({ where: { id: eventId } });
    if (!event) return res.status(404).json({ error: 'Event not found' });
    const expected = crypto.createHmac('sha256', event.qrSecret).update(`${event.id}:${day}`).digest('hex');
    if (day !== new Date().toISOString().slice(0,10) || token.length !== expected.length || !/^[a-f0-9]{64}$/.test(token) || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected))) return res.status(400).json({ error: 'QR code expired or invalid' });
    const item = await prisma.attendance.create({ data: { eventId, userId: req.user.id } }); res.status(201).json(item);
  } catch (err) { next(err); }
});

app.post('/api/running-submissions', authenticate, screenshotUploadLimiter, imageUpload.single('screenshot'), async (req, res, next) => {
  let asset;
  try {
    const values = runSchema.parse(req.body);
    const requestedMemberId = z.object({ memberId: z.string().optional() }).parse(req.body).memberId;
    if (requestedMemberId && !['OWNER','ADMIN'].includes(req.user.role)) return res.status(403).json({ error: 'Only administrators can submit on a member’s behalf' });
    const targetMemberId = requestedMemberId || req.user.id;
    const targetMember = await prisma.user.findUnique({ where: { id: targetMemberId }, select: { id: true, status: true, displayName: true } });
    if (!targetMember || targetMember.status !== 'ACTIVE') return res.status(400).json({ error: 'Choose an active member' });
    const event = await prisma.event.findUnique({ where: { id: values.eventId } });
    if (!event) return res.status(400).json({ error: 'Select a valid event' });
    if (!req.file) return res.status(400).json({ error: 'A Strava screenshot is required' });
    const duplicate = await prisma.runningSubmission.findFirst({ where: { memberId: targetMemberId, eventId: event.id, activityDate: values.activityDate, distanceKm: values.distanceKm, durationSeconds: values.durationSeconds, status: { notIn: ['REJECTED','EXPIRED'] } } });
    if (duplicate) return res.status(409).json({ error: 'This run already has a submission for this event' });
    const detected = await fileTypeFromBuffer(req.file.buffer);
    if (!detected || !['image/jpeg','image/png','image/webp'].includes(detected.mime)) return res.status(400).json({ error: 'The uploaded file is not a valid JPEG, PNG, or WebP image' });
    const submissionId = crypto.randomUUID();
    asset = await uploadTemporary(req.file, submissionId);
    const submission = await prisma.runningSubmission.create({ data: { id: submissionId, memberId: targetMemberId, eventId: event.id, distanceKm: values.distanceKm, durationSeconds: values.durationSeconds, averagePaceSecondsKm: values.averagePaceSecondsKm, activityDate: values.activityDate, status: 'PENDING', screenshotUploadedAt: new Date(), screenshotDeletionStatus: 'PENDING', assets: { create: { ...asset, mimeType: detected.mime, deletionStatus: 'PENDING' } }, revisions: { create: { distanceKm: values.distanceKm, durationSeconds: values.durationSeconds, paceSecondsKm: values.averagePaceSecondsKm, activityDate: values.activityDate, assetId: asset.assetId, initiatedById: req.user.id } } } });
    await audit(req.user.id, 'RUNNING_SUBMISSION_CREATED', 'RunningSubmission', submission.id);
    if (targetMemberId !== req.user.id) await notify(targetMemberId, 'RUNNING_RECORD', 'Run submitted on your behalf', `${req.user.displayName} submitted your run for review.`);
    await prisma.user.findMany({ where: { role: { in: ['OWNER','ADMIN'] }, status: 'ACTIVE' }, select: { id: true } }).then(users => Promise.all(users.map(u => notify(u.id, 'RUNNING_RECORD', 'Running record submitted', `${req.user.displayName} submitted a run for ${targetMember.displayName}.`))));
    res.status(201).json(submission);
  } catch (err) { if (asset) await deleteTemporary(asset.assetId).catch(() => {}); next(err); }
});
app.get('/api/running-submissions/mine', authenticate, async (req, res) => res.json(await prisma.runningSubmission.findMany({ where: { memberId: req.user.id }, include: { event: { select: { title: true, startsAt: true } }, reviews: { orderBy: { createdAt: 'desc' } }, revisions: { orderBy: { createdAt: 'desc' } } }, orderBy: { submittedAt: 'desc' } })));
app.get('/api/running-submissions', authenticate, admin, async (req, res) => res.json(await prisma.runningSubmission.findMany({ where: req.query.status ? { status: String(req.query.status) } : {}, include: { member: { select: { id: true, displayName: true, username: true } }, event: { select: { id: true, title: true, startsAt: true } }, reviews: { orderBy: { createdAt: 'desc' } }, revisions: { orderBy: { createdAt: 'desc' } } }, orderBy: { submittedAt: 'asc' } })));
app.get('/api/running-submissions/:id/screenshot', authenticate, async (req, res, next) => {
  try {
    const item = await prisma.runningSubmission.findUnique({ where: { id: req.params.id }, include: { assets: { where: { deletedAt: null }, orderBy: { uploadedAt: 'desc' }, take: 1 } } });
    if (!item) return res.status(404).json({ error: 'Submission not found' });
    if (req.user.role === 'MEMBER' && item.memberId !== req.user.id) return res.status(403).json({ error: 'Not authorized' });
    if (['VERIFIED','REJECTED','EXPIRED'].includes(item.status)) return res.status(410).json({ error: 'Screenshot is no longer retained' });
    const assetRow = item.assets[0]; if (!assetRow) return res.status(404).json({ error: 'Screenshot unavailable' });
    if (req.user.role !== 'MEMBER') await prisma.runningSubmission.update({ where: { id: item.id }, data: { reviewLeaseUntil: new Date(Date.now() + 10 * 60 * 1000) } });
    const bytes = await readTemporary(assetRow.assetId);
    res.set({
      'Content-Type': assetRow.mimeType || 'image/jpeg',
      'Content-Disposition': 'inline; filename="strava-screenshot"',
      'Cache-Control': 'private, no-store'
    }).send(bytes);
  } catch (err) { next(err); }
});
app.post('/api/running-submissions/:id/replace', authenticate, screenshotUploadLimiter, imageUpload.single('screenshot'), async (req, res, next) => {
  let asset;
  try {
    if (!req.file) return res.status(400).json({ error: 'A replacement screenshot is required' });
    const current = await prisma.runningSubmission.findUnique({ where: { id: req.params.id }, include: { assets: { where: { deletedAt: null } } } });
    if (!current || current.memberId !== req.user.id) return res.status(404).json({ error: 'Submission not found' });
    if (current.status !== 'NEEDS_CORRECTION') return res.status(409).json({ error: 'A screenshot can be replaced only after a correction request' });
    const values = runSchema.partial().parse(req.body);
    const detected = await fileTypeFromBuffer(req.file.buffer);
    if (!detected || !['image/jpeg','image/png','image/webp'].includes(detected.mime)) return res.status(400).json({ error: 'The uploaded file is not a valid JPEG, PNG, or WebP image' });
    asset = await uploadTemporary(req.file, current.id);
    const priorAsset = current.assets[0];
    const update = { status: 'PENDING', correctionReason: null, screenshotUploadedAt: new Date(), screenshotDeletionStatus: 'PENDING' };
    if (values.distanceKm) update.distanceKm = values.distanceKm;
    if (values.durationSeconds) update.durationSeconds = values.durationSeconds;
    if (values.averagePaceSecondsKm) update.averagePaceSecondsKm = values.averagePaceSecondsKm;
    if (values.activityDate) update.activityDate = values.activityDate;
    await prisma.$transaction(async tx => {
      await tx.screenshotAsset.create({ data: { submissionId: current.id, ...asset, mimeType: detected.mime, deletionStatus: 'PENDING' } });
      await tx.runningSubmission.update({ where: { id: current.id }, data: { ...update, revisions: { create: { distanceKm: update.distanceKm ?? current.distanceKm, durationSeconds: update.durationSeconds ?? current.durationSeconds, paceSecondsKm: update.averagePaceSecondsKm ?? current.averagePaceSecondsKm, activityDate: update.activityDate ?? current.activityDate, assetId: asset.assetId, initiatedById: req.user.id } } } });
      await tx.runningReview.create({ data: { submissionId: current.id, reviewerId: req.user.id, action: 'SCREENSHOT_REPLACED' } });
    });
    if (priorAsset) {
      try { await deleteTemporary(priorAsset.assetId); await prisma.screenshotAsset.update({ where: { id: priorAsset.id }, data: { deletionStatus: 'DELETED', deletedAt: new Date() } }); }
      catch (error) { await prisma.screenshotAsset.update({ where: { id: priorAsset.id }, data: { deletionStatus: 'FAILED', failure: String(error.message).slice(0,250) } }); }
    }
    await audit(req.user.id, 'SCREENSHOT_REPLACED', 'RunningSubmission', current.id);
    res.json({ id: current.id, status: 'PENDING' });
  } catch (err) { if (asset) await deleteTemporary(asset.assetId).catch(() => {}); next(err); }
});
app.patch('/api/running-submissions/:id/correct', authenticate, async (req, res, next) => {
  try {
    const values = runSchema.omit({ eventId: true }).parse(req.body);
    const current = await prisma.runningSubmission.findUnique({ where: { id: req.params.id }, include: { assets: { where: { deletedAt: null }, orderBy: { uploadedAt: 'desc' }, take: 1 } } });
    if (!current || current.memberId !== req.user.id) return res.status(404).json({ error: 'Submission not found' });
    if (current.status !== 'NEEDS_CORRECTION') return res.status(409).json({ error: 'This submission is not waiting for member correction' });
    const updated = await prisma.$transaction(async tx => {
      const row = await tx.runningSubmission.update({ where: { id: current.id }, data: { ...values, status: 'PENDING', correctionReason: null, reviewedAt: null, reviewedById: null, screenshotDeletionStatus: 'PENDING', revisions: { create: { distanceKm: values.distanceKm, durationSeconds: values.durationSeconds, paceSecondsKm: values.averagePaceSecondsKm, activityDate: values.activityDate, assetId: current.assets[0]?.assetId, initiatedById: req.user.id } } } });
      await tx.runningReview.create({ data: { submissionId: current.id, reviewerId: req.user.id, action: 'MEMBER_CORRECTED_VALUES' } });
      await tx.auditLog.create({ data: { actorId: req.user.id, action: 'RUNNING_VALUES_CORRECTED', entityType: 'RunningSubmission', entityId: current.id } });
      return row;
    });
    await prisma.user.findMany({ where: { role: { in: ['OWNER','ADMIN'] }, status: 'ACTIVE' }, select: { id: true } }).then(users => Promise.all(users.map(u => notify(u.id, 'RUNNING_RECORD', 'Corrected run submitted', `${req.user.displayName} updated a run for review.`))));
    res.json(updated);
  } catch (err) { next(err); }
});
app.post('/api/running-submissions/:id/review', authenticate, admin, async (req, res, next) => {
  try {
    const data = z.object({ action: z.enum(['VERIFY','REJECT','REQUEST_CORRECTION']), reason: z.string().optional(), values: z.object({ distanceKm: z.coerce.number().min(0.001), durationSeconds: z.coerce.number().int().positive(), averagePaceSecondsKm: z.coerce.number().int().positive(), activityDate: z.coerce.date() }).optional() }).refine(x => x.action === 'VERIFY' || (x.reason && x.reason.trim().length >= 5), { message: 'A reason is required for rejection or correction' }).parse(req.body);
    const current = await prisma.runningSubmission.findUnique({ where: { id: req.params.id }, include: { assets: { where: { deletedAt: null } } } });
    if (!current || !['PENDING','NEEDS_CORRECTION'].includes(current.status)) return res.status(404).json({ error: 'Reviewable submission not found' });
    if (current.memberId === req.user.id) return res.status(403).json({ error: 'You cannot review your own running submission' });
    const status = data.action === 'VERIFY' ? 'VERIFIED' : data.action === 'REJECT' ? 'REJECTED' : 'NEEDS_CORRECTION';
    const updated = await prisma.$transaction(async tx => {
      // Claim the exact version seen by this reviewer. Concurrent decisions on the
      // same submission then fail cleanly instead of overwriting each other.
      const claim = await tx.runningSubmission.updateMany({
        where: { id: current.id, status: current.status, updatedAt: current.updatedAt },
        data: { reviewLeaseUntil: new Date(Date.now() + 10 * 60 * 1000) }
      });
      if (claim.count !== 1) throw Object.assign(new Error('This submission was updated by another reviewer. Refresh and try again.'), { status: 409 });
      const corrected = data.action === 'VERIFY' && data.values ? data.values : {};
      const row = await tx.runningSubmission.update({ where: { id: current.id }, data: { ...corrected, status, reviewedAt: new Date(), reviewedById: req.user.id, verifiedAt: status === 'VERIFIED' ? new Date() : null, rejectionReason: status === 'REJECTED' ? data.reason : null, correctionReason: status === 'NEEDS_CORRECTION' ? data.reason : null, screenshotDeletionStatus: ['VERIFIED','REJECTED'].includes(status) ? 'PENDING' : current.screenshotDeletionStatus, ...(Object.keys(corrected).length ? { revisions: { create: { distanceKm: corrected.distanceKm, durationSeconds: corrected.durationSeconds, paceSecondsKm: corrected.averagePaceSecondsKm, activityDate: corrected.activityDate, assetId: current.assets.at(-1)?.assetId, initiatedById: req.user.id } } } : {}) } });
      await tx.runningReview.create({ data: { submissionId: current.id, reviewerId: req.user.id, action: data.action, reason: data.reason } });
      await tx.auditLog.create({ data: { actorId: req.user.id, action: `RUNNING_${data.action}`, entityType: 'RunningSubmission', entityId: current.id, details: { reason: data.reason || null, values: data.values || null } } });
      return row;
    });
    if (['VERIFIED','REJECTED'].includes(status)) {
      for (const asset of current.assets) {
        try { await deleteTemporary(asset.assetId); await prisma.screenshotAsset.update({ where: { id: asset.id }, data: { deletionStatus: 'DELETED', deletedAt: new Date(), failure: null } }); }
        catch (error) { await prisma.screenshotAsset.update({ where: { id: asset.id }, data: { deletionStatus: 'FAILED', failure: String(error.message).slice(0,250) } }); }
      }
      const remaining = await prisma.screenshotAsset.count({ where: { submissionId: current.id, deletionStatus: { not: 'DELETED' } } });
      if (!remaining) await prisma.runningSubmission.update({ where: { id: current.id }, data: { screenshotDeletedAt: new Date(), screenshotDeletionStatus: 'DELETED' } });
    }
    await notify(current.memberId, 'RUNNING_RECORD', `Running record ${status.toLowerCase().replace('_',' ')}`, data.reason || 'Your submission has been reviewed.');
    if (status === 'VERIFIED') await grantEligibleAchievements(current.memberId);
    res.json(updated);
  } catch (err) { next(err); }
});

app.get('/api/analytics/me', authenticate, async (req, res) => {
  const runs = await prisma.runningSubmission.findMany({ where: { memberId: req.user.id, status: 'VERIFIED' }, orderBy: { activityDate: 'asc' } });
  const totalKm = runs.reduce((n, r) => n + r.distanceKm, 0);
  const longestKm = Math.max(0, ...runs.map(r => r.distanceKm));
  const totalDurationSeconds = runs.reduce((n,r)=>n+r.durationSeconds,0);
  const avgPace = totalKm ? Math.round(totalDurationSeconds / totalKm) : 0;
  const today = new Date(); const monthStart = new Date(today.getFullYear(), today.getMonth(), 1); const priorStart = new Date(today.getFullYear(), today.getMonth()-1, 1);
  const yearStart = new Date(today.getFullYear(),0,1); const weekStart = new Date(today); weekStart.setHours(0,0,0,0); weekStart.setDate(weekStart.getDate()-((weekStart.getDay()+6)%7));
  const monthKm = runs.filter(r => r.activityDate >= monthStart).reduce((n,r)=>n+r.distanceKm,0);
  const priorMonthKm = runs.filter(r => r.activityDate >= priorStart && r.activityDate < monthStart).reduce((n,r)=>n+r.distanceKm,0);
  const yearKm = runs.filter(r=>r.activityDate>=yearStart).reduce((n,r)=>n+r.distanceKm,0);
  const weekKm = runs.filter(r=>r.activityDate>=weekStart).reduce((n,r)=>n+r.distanceKm,0);
  const records = new Map();
  for (const run of runs) { const key = run.distanceKm; const existing = records.get(key); if (!existing || run.averagePaceSecondsKm < existing.averagePaceSecondsKm) records.set(key, run); }
  res.json({ totalKm, completedRuns: runs.length, longestKm, averagePaceSecondsKm: avgPace, weekKm, monthKm, yearKm, priorMonthKm, monthlyChangePercent: priorMonthKm ? Math.round(((monthKm-priorMonthKm)/priorMonthKm)*100) : null, personalBests: [...records.values()], runs });
});
app.get('/api/achievements/me', authenticate, async (req,res)=>res.json(await prisma.achievement.findMany({orderBy:{name:'asc'},include:{users:{where:{userId:req.user.id},select:{unlockedAt:true}}}})));
app.get('/api/admin/achievements', authenticate, admin, async (_req,res)=>res.json(await prisma.achievement.findMany({orderBy:{name:'asc'},include:{_count:{select:{users:true}}}})));
app.post('/api/admin/achievements', authenticate, admin, async (req,res,next)=>{try{const data=z.object({key:z.string().min(3).regex(/^[a-z0-9_]+$/),name:z.string().min(2),description:z.string().min(4),icon:z.string().default('trophy'),threshold:z.coerce.number().positive().optional()}).parse(req.body);const item=await prisma.achievement.create({data});await audit(req.user.id,'ACHIEVEMENT_CREATED','Achievement',item.id);res.status(201).json(item)}catch(err){next(err)}});
app.patch('/api/admin/achievements/:id', authenticate, admin, async (req,res,next)=>{try{const data=z.object({name:z.string().min(2).optional(),description:z.string().min(4).optional(),icon:z.string().min(1).optional(),threshold:z.coerce.number().positive().nullable().optional()}).parse(req.body);const item=await prisma.achievement.update({where:{id:req.params.id},data});await audit(req.user.id,'ACHIEVEMENT_UPDATED','Achievement',item.id,data);res.json(item)}catch(err){next(err)}});
app.get('/api/admin/events/:id/summary', authenticate, admin, async (req,res,next)=>{try{const event=await prisma.event.findUnique({where:{id:req.params.id}});if(!event)return res.status(404).json({error:'Event not found'});const[registrations,attendees,runs]=await Promise.all([prisma.eventRegistration.count({where:{eventId:event.id,status:{in:['REGISTERED','WAITLISTED']}}}),prisma.attendance.count({where:{eventId:event.id}}),prisma.runningSubmission.aggregate({where:{eventId:event.id,status:'VERIFIED'},_count:{_all:true},_sum:{distanceKm:true,durationSeconds:true}})]);res.json({eventId:event.id,registrations,attendees,verifiedRuns:runs._count._all,verifiedDistanceKm:runs._sum.distanceKm||0,verifiedDurationSeconds:runs._sum.durationSeconds||0})}catch(err){next(err)}});
app.get('/api/leaderboard', authenticate, async (_req, res) => {
  const rows = await prisma.runningSubmission.groupBy({ by: ['memberId'], where: { status: 'VERIFIED' }, _sum: { distanceKm: true }, _count: { _all: true }, orderBy: { _sum: { distanceKm: 'desc' } }, take: 25 });
  const ids = rows.map(r => r.memberId); const users = await prisma.user.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { id: true, displayName: true, username: true } }); const map = new Map(users.map(x => [x.id,x]));
  res.json(rows.map((r, i) => ({ rank: i + 1, member: map.get(r.memberId), totalKm: r._sum.distanceKm || 0, runs: r._count._all })).filter(x => x.member));
});
app.get('/api/notifications', authenticate, async (req, res) => res.json(await prisma.notification.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: 'desc' }, take: 100 })));
app.post('/api/notifications/:id/read', authenticate, async (req, res) => {
  const item = await prisma.notification.updateMany({ where: { id: req.params.id, userId: req.user.id }, data: { readAt: new Date() } });
  return item.count ? res.status(204).end() : res.status(404).json({ error: 'Notification not found' });
});
app.get('/api/admin/members', authenticate, admin, async (_req, res) => res.json((await prisma.user.findMany({ orderBy: { joinedAt: 'desc' } })).map(safeUser)));
app.patch('/api/admin/members/:id', authenticate, admin, async (req, res, next) => {
  try {
    const data = z.object({ status: z.enum(['ACTIVE','SUSPENDED','DEACTIVATED']).optional(), displayName: z.string().min(2).optional(), role: z.enum(['ADMIN','MEMBER']).optional() }).parse(req.body);
    const target = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!target) return res.status(404).json({ error: 'Member not found' });
    if (target.role === 'OWNER') return res.status(403).json({ error: 'Owner account is protected' });
    if (data.role && req.user.role !== 'OWNER') return res.status(403).json({ error: 'Only owner can appoint administrators' });
    const updated = await prisma.user.update({ where: { id: target.id }, data }); await audit(req.user.id, 'MEMBER_UPDATED', 'User', target.id, data); res.json(safeUser(updated));
  } catch (err) { next(err); }
});
app.get('/api/admin/audit', authenticate, owner, async (_req, res) => res.json(await prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 500, include: { actor: { select: { displayName: true, role: true } } } })));
app.get('/api/admin/summary', authenticate, admin, async (_req, res) => {
  const [members, pending, events, attendances] = await Promise.all([prisma.user.count({ where: { status: 'ACTIVE' } }), prisma.runningSubmission.count({ where: { status: { in: ['PENDING','NEEDS_CORRECTION'] } } }), prisma.event.count({ where: { archivedAt: null, startsAt: { gte: new Date() }, status: { not: 'CANCELLED' } } }), prisma.attendance.count()]);
  res.json({ members, pendingReviews: pending, upcomingEvents: events, attendanceRecords: attendances });
});
app.patch('/api/profile', authenticate, async (req, res, next) => {
  try {
    const data = z.object({ displayName: z.string().min(2).max(80).optional(), phone: z.string().max(40).optional().nullable(), avatarUrl: z.string().url().optional().nullable() }).parse(req.body);
    const user = await prisma.user.update({ where: { id: req.user.id }, data }); await audit(req.user.id, 'PROFILE_UPDATED', 'User', user.id); res.json({ user: safeUser(user) });
  } catch (err) { next(err); }
});
app.post('/api/profile/password', authenticate, passwordChangeLimiter, async (req, res, next) => {
  try {
    const data = z.object({ currentPassword: z.string(), newPassword: z.string().min(12) }).parse(req.body);
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user || !(await bcrypt.compare(data.currentPassword, user.passwordHash))) return res.status(400).json({ error: 'Current password is incorrect' });
    await prisma.$transaction([prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(data.newPassword, 12) } }), prisma.sessionToken.deleteMany({ where: { userId: user.id } }), prisma.auditLog.create({ data: { actorId: user.id, action: 'PASSWORD_CHANGED', entityType: 'User', entityId: user.id } })]);
    res.clearCookie('playclub_access', sessionCookieOptions('/'));
    res.clearCookie('playclub_refresh', sessionCookieOptions('/api/auth'));
    res.json({ message: 'Password updated. Sign in again on your other devices.' });
  } catch (err) { next(err); }
});
app.post('/api/auth/password-reset/request', passwordResetRequestLimiter, async (req, res, next) => {
  try {
    const { email } = z.object({ email: z.string().email() }).parse(req.body);
    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (user && process.env.SMTP_HOST) {
      const token = makeOpaqueToken(); const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt } });
      const transport = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true', auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined });
      const resetUrl = `${process.env.FRONTEND_URL}/reset-password?token=${encodeURIComponent(token)}`;
      await transport.sendMail({ from: process.env.EMAIL_FROM || 'The Play Club <no-reply@theplay.club>', to: user.email, subject: 'Reset your Play Club password', text: `Use this link within 30 minutes to reset your password: ${resetUrl}` });
    }
    res.json({ message: 'If that email belongs to an active account, password reset instructions will arrive shortly.' });
  } catch (err) { next(err); }
});
app.post('/api/auth/password-reset/complete', passwordResetCompleteLimiter, async (req, res, next) => {
  try {
    const data = z.object({ token: z.string().min(20), password: z.string().min(12) }).parse(req.body);
    const row = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(data.token) } });
    if (!row || row.usedAt || row.expiresAt < new Date()) return res.status(400).json({ error: 'Reset link is invalid or expired' });
    const passwordHash = await bcrypt.hash(data.password, 12);
    await prisma.$transaction(async tx => {
      const claimed = await tx.passwordResetToken.updateMany({ where: { id: row.id, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
      if (claimed.count !== 1) throw Object.assign(new Error('Reset link is invalid or expired'), { status: 400 });
      await tx.user.update({ where: { id: row.userId }, data: { passwordHash } });
      await tx.sessionToken.deleteMany({ where: { userId: row.userId } });
      await tx.auditLog.create({ data: { actorId: row.userId, action: 'PASSWORD_RESET', entityType: 'User', entityId: row.userId } });
    });
    res.json({ message: 'Password reset. You can now sign in.' });
  } catch (err) { next(err); }
});
app.post('/api/owner/transfer', authenticate, owner, async (req, res, next) => {
  try {
    const data = z.object({ targetUserId: z.string(), currentPassword: z.string() }).parse(req.body);
    const current = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!current || !(await bcrypt.compare(data.currentPassword, current.passwordHash))) return res.status(401).json({ error: 'Reauthentication failed' });
    const target = await prisma.user.findUnique({ where: { id: data.targetUserId } });
    if (!target || target.status !== 'ACTIVE' || target.id === current.id) return res.status(400).json({ error: 'Choose another active member' });
    if (!process.env.SMTP_HOST) return res.status(503).json({ error: 'Configure email delivery before initiating an ownership transfer.' });
    const token = makeOpaqueToken();
    const transfer = await prisma.ownershipTransfer.create({ data: { fromUserId: current.id, toUserId: target.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 24 * 3600000) } });
    const transport = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true', auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined });
    try { await transport.sendMail({ from: process.env.EMAIL_FROM || 'The Play Club <no-reply@theplay.club>', to: target.email, subject: 'Accept Play Club ownership', text: `The current owner has requested to transfer ownership to you. Sign in to your account, then open ${process.env.FRONTEND_URL}/ownership-transfer?token=${encodeURIComponent(token)} within 24 hours and re-enter your password to accept.` }); }
    catch (err) { await prisma.ownershipTransfer.update({ where: { id: transfer.id }, data: { status: 'REVOKED' } }); throw err; }
    await audit(current.id, 'OWNERSHIP_TRANSFER_INITIATED', 'OwnershipTransfer', transfer.id, { targetUserId: target.id }); res.status(202).json({ message: `Acceptance email sent to ${target.email}.` });
  } catch (err) { next(err); }
});
app.post('/api/owner/transfer/accept', authenticate, async (req, res, next) => {
  try {
    const data = z.object({ token: z.string().min(20), password: z.string() }).parse(req.body);
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user || !(await bcrypt.compare(data.password, user.passwordHash))) return res.status(401).json({ error: 'Reauthentication failed' });
    const row = await prisma.ownershipTransfer.findUnique({ where: { tokenHash: hashToken(data.token) } });
    if (!row || row.toUserId !== user.id || row.status !== 'PENDING' || row.expiresAt < new Date()) return res.status(400).json({ error: 'Transfer request is invalid or expired' });
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(947251034)`;
      const current = await tx.user.findUnique({ where: { id: row.fromUserId } });
      if (!current || current.role !== 'OWNER' || user.status !== 'ACTIVE') throw new Error('Transfer is no longer valid.');
      await tx.user.update({ where: { id: current.id }, data: { role: 'ADMIN' } });
      await tx.user.update({ where: { id: user.id }, data: { role: 'OWNER' } });
      await tx.ownershipTransfer.update({ where: { id: row.id }, data: { status: 'ACCEPTED', acceptedAt: new Date() } });
      await tx.auditLog.create({ data: { actorId: current.id, action: 'OWNERSHIP_TRANSFERRED', entityType: 'OwnershipTransfer', entityId: row.id, details: { fromUserId: current.id, toUserId: user.id } } });
    });
    res.json({ message: 'Ownership accepted. Please sign in again.' });
  } catch (err) { next(err); }
});
app.get('/api/admin/events/:id/registrations', authenticate, admin, async (req, res) => res.json(await prisma.eventRegistration.findMany({ where: { eventId: req.params.id }, include: { user: { select: { displayName: true, username: true, email: true } } }, orderBy: { createdAt: 'asc' } })));
app.get('/api/admin/events/:id/attendance.csv', authenticate, admin, async (req, res) => {
  const rows = await prisma.attendance.findMany({ where: { eventId: req.params.id }, include: { user: { select: { displayName: true, username: true, email: true } } }, orderBy: { checkedInAt: 'asc' } });
  const csv = ['Name,Username,Email,Checked in at', ...rows.map(r => [r.user.displayName,r.user.username,r.user.email,r.checkedInAt.toISOString()].map(v => `"${String(v).replaceAll('"','""')}"`).join(','))].join('\r\n');
  res.type('text/csv').attachment(`attendance-${req.params.id}.csv`).send(csv);
});
app.post('/api/admin/announcements', authenticate, admin, announcementLimiter, async (req, res, next) => {
  try {
    const data = z.object({ title: z.string().min(2).max(120), message: z.string().min(1).max(2000) }).parse(req.body);
    const members = await prisma.user.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    await prisma.notification.createMany({ data: members.map(m => ({ userId: m.id, type: 'ANNOUNCEMENT', title: data.title, message: data.message })) });
    await audit(req.user.id, 'ANNOUNCEMENT_SENT', 'Notification', null, { recipients: members.length }); res.status(201).json({ sent: members.length });
  } catch (err) { next(err); }
});

app.use((err, _req, res, _next) => {
  if (Number.isInteger(err?.status) && err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message });
  if (err instanceof z.ZodError) return res.status(400).json({ error: 'Validation failed', details: err.issues.map(i => ({ path: i.path.join('.'), message: i.message })) });
  if (err?.code === 'P2002') return res.status(409).json({ error: 'That value is already in use' });
  if (err?.code === 'P2025') return res.status(404).json({ error: 'Item not found' });
  if (err?.code === 'P2003') return res.status(409).json({ error: 'The event has dependent records and was not removed. Refresh and archive it safely.' });
  if (err?.name === 'MulterError') return res.status(400).json({ error: 'Screenshot exceeds the upload limit' });
  if (/Invalid file type/.test(err?.message || '')) return res.status(400).json({ error: 'Use a JPG, PNG, or WebP image' });
  console.error('Request failed:', { name: err?.name || 'Error', code: err?.code || undefined, status: err?.status || undefined });
  res.status(500).json({ error: 'The request could not be completed' });
});
