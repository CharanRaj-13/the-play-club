import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';

describe('API access boundaries', () => {
  it('reports API health without a database query', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(true);
  });
  it('requires a session for member records and invitations', async () => {
    expect((await request(app).get('/api/running-submissions')).status).toBe(401);
    expect((await request(app).get('/api/invitations')).status).toBe(401);
    expect((await request(app).get('/api/leaderboard')).status).toBe(401);
  });
  it('does not expose removed community feed or gallery routes', async () => {
    for (const path of ['/api/posts', '/api/feed', '/api/gallery', '/api/albums']) {
      expect((await request(app).get(path)).status).toBe(404);
    }
  });
});
