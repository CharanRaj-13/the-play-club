import 'dotenv/config';
import { prisma } from '../src/db.js';
const dbName = new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '');
if (process.env.ALLOW_TEST_RESET !== 'true' || !dbName.endsWith('_test')) {
  console.error('Refusing reset. Set ALLOW_TEST_RESET=true and point DATABASE_URL to a database whose name ends with _test.');
  process.exitCode = 1;
} else {
  try {
    await prisma.$executeRawUnsafe('TRUNCATE TABLE "PasswordResetToken", "OwnershipTransfer", "SessionToken", "AuditLog", "Notification", "UserAchievement", "Achievement", "Attendance", "RunningReview", "SubmissionRevision", "ScreenshotAsset", "RunningSubmission", "EventRegistration", "Invitation", "Event", "EventSeries", "User" CASCADE');
    console.log(`Cleared test data from ${dbName}.`);
  } finally { await prisma.$disconnect(); }
}
