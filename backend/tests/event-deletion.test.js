import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { eventDeletionDisposition } from '../src/event-deletion.js';

const event = (status, counts = {}) => ({
  status,
  _count: { registrations: 0, attendances: 0, submissions: 0, ...counts }
});

describe('safe event deletion policy', () => {
  it('permanently deletes only a draft with no operational records', () => {
    expect(eventDeletionDisposition(event('DRAFT'))).toBe('PERMANENT_DELETE');
    expect(eventDeletionDisposition(event('DRAFT', { registrations: 1 }))).toBe('ARCHIVE');
    expect(eventDeletionDisposition(event('DRAFT', { attendances: 1 }))).toBe('ARCHIVE');
    expect(eventDeletionDisposition(event('DRAFT', { submissions: 1 }))).toBe('ARCHIVE');
  });

  it('requires cancellation for published events and archives completed or cancelled events', () => {
    expect(eventDeletionDisposition(event('PUBLISHED'))).toBe('CANCEL_REQUIRED');
    expect(eventDeletionDisposition(event('REGISTRATION_OPEN'))).toBe('CANCEL_REQUIRED');
    expect(eventDeletionDisposition(event('REGISTRATION_CLOSED'))).toBe('CANCEL_REQUIRED');
    expect(eventDeletionDisposition(event('CANCELLED'))).toBe('ARCHIVE');
    expect(eventDeletionDisposition(event('COMPLETED'))).toBe('ARCHIVE');
  });

  it('keeps the deletion route behind authenticated authorization', async () => {
    const id = `c${'a'.repeat(24)}`;
    expect((await request(app).delete(`/api/events/${id}`).send({ confirmationTitle: 'Draft event' })).status).toBe(401);
  });
});
