import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { prisma } from './db.js';

export const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
export const makeOpaqueToken = () => crypto.randomBytes(32).toString('base64url');
export const signAccess = (user, sessionId) => jwt.sign({ sub: user.id, sid: sessionId, role: user.role }, process.env.JWT_ACCESS_SECRET, { expiresIn: '15m', issuer: 'the-play-club' });

const isProduction = (nodeEnv = process.env.NODE_ENV) => nodeEnv === 'production';

export function resolveTrustedOrigins(frontendUrl = process.env.FRONTEND_URL, nodeEnv = process.env.NODE_ENV) {
  const configured = frontendUrl?.trim() || (isProduction(nodeEnv) ? '' : 'http://localhost:5173');
  if (!configured) throw new Error('FRONTEND_URL must list one or more trusted frontend origins.');
  if (configured.includes('*')) throw new Error('FRONTEND_URL must not contain wildcard origins.');

  const origins = configured.split(',').map(value => value.trim());
  if (origins.some(value => !value)) throw new Error('FRONTEND_URL contains an empty origin.');
  return [...new Set(origins.map(value => {
    let url;
    try { url = new URL(value); } catch { throw new Error('FRONTEND_URL must contain valid origins.'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('FRONTEND_URL entries must be origins without credentials, paths, queries, or fragments.');
    }
    if (isProduction(nodeEnv) && url.protocol !== 'https:') throw new Error('Production FRONTEND_URL origins must use HTTPS.');
    if (!isProduction(nodeEnv) && url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      throw new Error('HTTP FRONTEND_URL is allowed only for localhost development.');
    }
    return url.origin;
  }))];
}

export function validateProductionSecurityConfig(env = process.env) {
  if (!isProduction(env.NODE_ENV)) return;
  resolveTrustedOrigins(env.FRONTEND_URL, env.NODE_ENV);
  if (env.COOKIE_SECURE !== 'true') throw new Error('COOKIE_SECURE must be true in production.');
  if (Buffer.byteLength(env.JWT_ACCESS_SECRET || '', 'utf8') < 32 || /replace|change[_ -]?me|example|placeholder/i.test(env.JWT_ACCESS_SECRET || '')) {
    throw new Error('JWT_ACCESS_SECRET must be a non-placeholder secret of at least 32 bytes in production.');
  }
  if (!['local', 'imagekit'].includes(env.MEDIA_STORAGE_PROVIDER || 'local')) throw new Error('MEDIA_STORAGE_PROVIDER must be local or imagekit.');
  if (env.MEDIA_STORAGE_PROVIDER === 'imagekit') {
    let endpoint;
    try { endpoint = new URL(env.IMAGEKIT_URL_ENDPOINT); } catch { throw new Error('Production ImageKit storage requires a valid HTTPS URL endpoint.'); }
    if (!env.IMAGEKIT_PRIVATE_KEY || endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new Error('Production ImageKit storage requires a private key and a credential-free HTTPS URL endpoint.');
    }
  }
  const maxFileSizeMb = Number(env.SCREENSHOT_MAX_FILE_SIZE_MB || 10);
  if (!Number.isFinite(maxFileSizeMb) || maxFileSizeMb < 1 || maxFileSizeMb > 25) throw new Error('SCREENSHOT_MAX_FILE_SIZE_MB must be between 1 and 25.');
}

export function protectRequestOrigins(trustedOrigins) {
  const trusted = new Set(trustedOrigins);
  return (req, res, next) => {
    const origin = req.get('origin');
    const referer = req.get('referer');
    let sourceOrigin;

    if (origin !== undefined) {
      if (!origin || origin === 'null') return res.status(403).json({ error: 'Untrusted request origin' });
      try {
        const parsedOrigin = new URL(origin);
        if (parsedOrigin.origin !== origin) return res.status(403).json({ error: 'Untrusted request origin' });
        sourceOrigin = parsedOrigin.origin;
      } catch { return res.status(403).json({ error: 'Untrusted request origin' }); }
    } else if (referer !== undefined) {
      try { sourceOrigin = new URL(referer).origin; } catch { return res.status(403).json({ error: 'Untrusted request origin' }); }
    }

    if (sourceOrigin && !trusted.has(sourceOrigin)) return res.status(403).json({ error: 'Untrusted request origin' });

    const safeMethod = ['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
    const hasCookieSession = Boolean(req.cookies?.playclub_access || req.cookies?.playclub_refresh);
    if (!sourceOrigin && req.get('sec-fetch-site')?.toLowerCase() === 'cross-site') return res.status(403).json({ error: 'Untrusted request origin' });
    if (!sourceOrigin && safeMethod && hasCookieSession && /^\/api\/running-submissions\/[^/]+\/screenshot$/.test(req.path)) {
      return res.status(403).json({ error: 'Origin or Referer is required to view a screenshot' });
    }
    if (!safeMethod && !sourceOrigin) {
      if (hasCookieSession) return res.status(403).json({ error: 'Origin or Referer is required for cookie-authenticated requests' });
    }
    next();
  };
}

export async function authenticate(req, res, next) {
  try {
    const token = req.cookies?.playclub_access || req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Authentication required' });
    const payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET, { issuer: 'the-play-club' });
    const session = await prisma.sessionToken.findUnique({ where: { id: payload.sid } });
    if (!session || session.userId !== payload.sub || session.expiresAt <= new Date()) return res.status(401).json({ error: 'Session expired or invalid' });
    const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true, role: true, status: true, email: true, username: true, displayName: true } });
    if (!user || user.status !== 'ACTIVE') return res.status(401).json({ error: 'Account is unavailable' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Session expired or invalid' });
  }
}

export const allow = (...roles) => (req, res, next) => roles.includes(req.user?.role) ? next() : res.status(403).json({ error: 'Insufficient permissions' });
export const admin = allow('OWNER', 'ADMIN');
export const owner = allow('OWNER');
