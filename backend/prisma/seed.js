import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { prisma } from '../src/db.js';

const dbName = new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '');
if (!dbName.endsWith('_test') && process.env.ALLOW_DEMO_SEED !== 'true') throw new Error('Seed is restricted to a *_test database. To override, set ALLOW_DEMO_SEED=true explicitly.');
try {
  const pass = await bcrypt.hash('PlayClub-Test-Only-2026!', 12);
  const owner = await prisma.user.upsert({ where: { email: 'owner@test.playclub.local' }, update: {}, create: { email: 'owner@test.playclub.local', username: 'testowner', displayName: 'Test Owner', passwordHash: pass, role: 'OWNER' } });
  const admin = await prisma.user.upsert({ where: { email: 'admin@test.playclub.local' }, update: {}, create: { email: 'admin@test.playclub.local', username: 'testadmin', displayName: 'Test Admin', passwordHash: pass, role: 'ADMIN' } });
  const member = await prisma.user.upsert({ where: { email: 'member@test.playclub.local' }, update: {}, create: { email: 'member@test.playclub.local', username: 'testmember', displayName: 'Test Member', passwordHash: pass, role: 'MEMBER' } });
  await prisma.event.upsert({ where: { slug: 'test-sunday-run' }, update: {}, create: { title: 'Test Sunday Run', slug: 'test-sunday-run', description: 'Disposable test event.', startsAt: new Date(Date.now() + 86400000), location: 'Test course', status: 'REGISTRATION_OPEN', createdById: admin.id } });
  await prisma.achievement.upsert({ where: { key: 'first_verified_run' }, update: {}, create: { key: 'first_verified_run', name: 'First Steps', description: 'Complete your first verified run.' } });
  console.log(`Test fixtures created for ${dbName}: ${owner.username}, ${admin.username}, ${member.username}. Shared test password is documented in docs/testing.md.`);
} finally { await prisma.$disconnect(); }
