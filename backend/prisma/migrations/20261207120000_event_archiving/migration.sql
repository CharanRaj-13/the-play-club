ALTER TABLE "Event"
ADD COLUMN "archivedAt" TIMESTAMP(3),
ADD COLUMN "archiveReason" TEXT;

CREATE INDEX "Event_archivedAt_startsAt_idx" ON "Event"("archivedAt", "startsAt");
