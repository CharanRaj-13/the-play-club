import 'dotenv/config';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import bcrypt from 'bcryptjs';
import { prisma } from '../src/db.js';

const rl = readline.createInterface({ input, output });
async function ask(label, envName) { return process.env[envName] || (await rl.question(`${label}: `)).trim(); }
async function askSecret(label) {
  if (!input.isTTY || typeof input.setRawMode !== 'function') throw new Error('Run this command in an interactive terminal to enter the owner password safely.');
  // readline echoes input in terminal mode, even when the stream is switched to
  // raw mode. Close it before reading the secret directly with echo disabled.
  rl.close();
  output.write(`${label}: `);
  input.setRawMode(true);
  input.resume();
  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (error) => {
      input.off('data', onData);
      input.setRawMode(false);
      input.pause();
      output.write('\n');
      error ? reject(error) : resolve(value);
    };
    const onData = (chunk) => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\u0003') return finish(new Error('Owner setup cancelled.'));
        if (char === '\r' || char === '\n') return finish();
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else if (char >= ' ') value += char;
      }
    };
    input.on('data', onData);
  });
}
const badgeDefinitions = [
  ['first_verified_run', 'First Steps', 'Complete your first admin-verified run.', null],
  ['distance_25_km', 'Quarter Century', 'Log 25 verified kilometres.', 25],
  ['distance_100_km', 'Century Club', 'Log 100 verified kilometres.', 100],
  ['runs_10', 'Ten Runs Deep', 'Complete 10 verified runs.', 10]
];
try {
  // Collect input and do the slow password hash before opening a transaction.
  const email = (await ask('Owner email', 'OWNER_EMAIL')).toLowerCase();
  const username = (await ask('Owner username', 'OWNER_USERNAME')).toLowerCase();
  const displayName = await ask('Owner display name', 'OWNER_DISPLAY_NAME');
  let password = process.env.OWNER_PASSWORD;
  if (!password) password = await askSecret('Owner password (input is hidden)');
  if (!/^\S+@\S+\.\S+$/.test(email) || username.length < 3 || displayName.length < 2 || password.length < 12) throw new Error('Provide a valid email, username (3+ characters), display name, and password (12+ characters).');
  const passwordHash = await bcrypt.hash(password, 12);

  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(947251034)`;
    if (await tx.user.findFirst({ where: { role: 'OWNER' } })) throw new Error('An owner already exists. Bootstrap stopped without changing anything.');
    await tx.user.create({ data: { email, username, displayName, passwordHash, role: 'OWNER' } });
    await tx.auditLog.create({ data: { action: 'OWNER_BOOTSTRAPPED', entityType: 'User', details: { username } } });
    for (const [key, name, description, threshold] of badgeDefinitions) {
      await tx.achievement.upsert({ where: { key }, update: {}, create: { key, name, description, threshold } });
    }
  }, { maxWait: 10000, timeout: 15000 });
  console.log('Initial owner created. Sign in through the member login page.');
} catch (err) { console.error(err.message); process.exitCode = 1; }
finally { rl.close(); await prisma.$disconnect(); }
