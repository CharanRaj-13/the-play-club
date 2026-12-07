import cron from 'node-cron';
import { prisma } from './db.js';
import { deleteTemporary, verifyAssetExists } from './media.js';

export async function cleanupScreenshots() {
  const days = Math.max(1, Number(process.env.SCREENSHOT_RETENTION_DAYS || 30));
  const cutoff = new Date(Date.now() - days * 86400000);
  const expired = await prisma.runningSubmission.findMany({ where: { status: { in: ['PENDING','NEEDS_CORRECTION'] }, screenshotUploadedAt: { lt: cutoff }, OR: [{ reviewLeaseUntil: null }, { reviewLeaseUntil: { lt: new Date() } }] }, include: { assets: { where: { deletedAt: null } } }, take: 100 });
  for (const item of expired) {
    await prisma.$transaction(async tx => {
      await tx.runningSubmission.update({ where: { id: item.id }, data: { status: 'EXPIRED', screenshotDeletionStatus: 'PENDING' } });
      await tx.auditLog.create({ data: { action: 'RUNNING_SUBMISSION_EXPIRED', entityType: 'RunningSubmission', entityId: item.id } });
      await tx.notification.create({ data: { userId: item.memberId, type: 'RUNNING_RECORD', title: 'Running submission expired', message: 'Your unresolved screenshot submission passed its retention period.' } });
    });
  }
  const eligible = await prisma.screenshotAsset.findMany({ where: { deletionStatus: { in: ['PENDING','FAILED'] }, submission: { status: { in: ['VERIFIED','REJECTED','EXPIRED'] } } }, include: { submission: { select: { status: true } } }, take: 100 });
  for (const asset of eligible) {
    try {
      if (await verifyAssetExists(asset.assetId)) await deleteTemporary(asset.assetId);
      await prisma.screenshotAsset.update({ where: { id: asset.id }, data: { deletionStatus: 'DELETED', deletedAt: new Date(), failure: null } });
    } catch (err) {
      await prisma.screenshotAsset.update({ where: { id: asset.id }, data: { deletionStatus: 'FAILED', failure: String(err.message).slice(0,250) } });
    }
  }
  await prisma.runningSubmission.updateMany({ where: { status: { in: ['VERIFIED','REJECTED','EXPIRED'] }, screenshotDeletionStatus: { in: ['PENDING','FAILED'] }, assets: { every: { deletionStatus: 'DELETED' } } }, data: { screenshotDeletionStatus: 'DELETED', screenshotDeletedAt: new Date() } });
  const now = new Date(); const startsAfter = new Date(now.getTime() + 24*3600000); const startsBefore = new Date(now.getTime() + 25*3600000);
  const reminders = await prisma.event.findMany({ where: { startsAt: { gte: startsAfter, lt: startsBefore }, reminderSentAt: null, status: { in: ['PUBLISHED','REGISTRATION_OPEN','REGISTRATION_CLOSED'] } }, select: { id:true,title:true } });
  for (const event of reminders) {
    await prisma.$transaction(async tx => {
      const claimed = await tx.event.updateMany({ where: { id:event.id, reminderSentAt:null }, data: { reminderSentAt:new Date() } });
      if (!claimed.count) return;
      const attendees = await tx.eventRegistration.findMany({ where: { eventId:event.id,status:'REGISTERED' }, select:{userId:true} });
      if(attendees.length) await tx.notification.createMany({data:attendees.map(a=>({userId:a.userId,type:'EVENT',title:'Tomorrow is a run day',message:`Reminder: ${event.title} starts within 24 hours.`}))});
    });
  }
  return { expired: expired.length, deletionAttempts: eligible.length, reminders:reminders.length };
}

export function startCleanupJob() {
  cron.schedule('17 * * * *', () => cleanupScreenshots().catch(err => console.error('Screenshot cleanup failed:', { name: err?.name || 'Error', code: err?.code || undefined, status: err?.status || undefined })));
}
