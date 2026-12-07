import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { resolveTrustedOrigins, validateProductionSecurityConfig } from '../src/security.js';

describe('request origin protection', () => {
  it('rejects untrusted origins on both reads and writes', async () => {
    expect((await request(app).get('/api/health').set('Origin', 'https://attacker.example')).status).toBe(403);
    expect((await request(app).post('/api/auth/logout').set('Origin', 'https://attacker.example')).status).toBe(403);
  });

  it('rejects cookie-authenticated writes with no Origin or Referer', async () => {
    const response = await request(app).post('/api/auth/logout').set('Cookie', 'playclub_access=opaque');
    expect(response.status).toBe(403);
    const mixedAuth = await request(app).post('/api/auth/logout').set('Cookie', 'playclub_access=opaque').set('Authorization', 'Bearer client-token');
    expect(mixedAuth.status).toBe(403);
  });

  it('blocks cross-site fetches and headerless cookie reads of private screenshots', async () => {
    expect((await request(app).get('/api/health').set('Sec-Fetch-Site', 'cross-site')).status).toBe(403);
    expect((await request(app).get('/api/running-submissions/example/screenshot').set('Cookie', 'playclub_access=opaque')).status).toBe(403);
  });

  it('allows a configured frontend Origin or Referer and allows headerless non-cookie clients', async () => {
    expect((await request(app).post('/api/auth/logout').set('Origin', 'http://localhost:5173')).status).toBe(204);
    expect((await request(app).post('/api/auth/logout').set('Referer', 'http://localhost:5173/login')).status).toBe(204);
    expect((await request(app).post('/api/auth/logout')).status).toBe(204);
  });

  it('uses exact origins and rejects malformed or wildcard production configuration', () => {
    expect(resolveTrustedOrigins('https://club.example,https://admin.example', 'production')).toEqual([
      'https://club.example', 'https://admin.example'
    ]);
    expect(() => resolveTrustedOrigins('https://*.example', 'production')).toThrow(/wildcard/);
    expect(() => resolveTrustedOrigins('http://club.example', 'production')).toThrow(/HTTPS/);
    expect(() => resolveTrustedOrigins('https://club.example/path', 'production')).toThrow(/origins/);
  });

  it('rejects production startup with insecure cookies or a weak JWT secret', () => {
    const base = { NODE_ENV: 'production', FRONTEND_URL: 'https://club.example', COOKIE_SECURE: 'true', JWT_ACCESS_SECRET: 'a'.repeat(48) };
    expect(() => validateProductionSecurityConfig(base)).not.toThrow();
    expect(() => validateProductionSecurityConfig({ ...base, COOKIE_SECURE: 'false' })).toThrow(/COOKIE_SECURE/);
    expect(() => validateProductionSecurityConfig({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => validateProductionSecurityConfig({ ...base, FRONTEND_URL: '*' })).toThrow(/wildcard/);
  });
});
