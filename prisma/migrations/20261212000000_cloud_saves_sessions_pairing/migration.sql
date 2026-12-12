-- AlterTable
ALTER TABLE "sessions" ADD COLUMN "deviceName" TEXT;

-- CreateTable
CREATE TABLE "saves" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "kind" TEXT NOT NULL,
    "slot" INTEGER NOT NULL DEFAULT 0,
    "headId" INTEGER,
    "updatedAt" DATETIME NOT NULL,
    "userId" INTEGER NOT NULL,
    "gameId" INTEGER NOT NULL,
    CONSTRAINT "saves_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "saves_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "games" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "save_revisions" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "status" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BLOB NOT NULL,
    "rtc" BLOB,
    "screenshot" BLOB,
    "core" TEXT NOT NULL,
    "sramHash" TEXT,
    "parentId" INTEGER,
    "writerId" TEXT NOT NULL,
    "restoredFromId" INTEGER,
    "deviceId" TEXT NOT NULL,
    "deviceName" TEXT NOT NULL,
    "capturedAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "saveId" INTEGER NOT NULL,
    CONSTRAINT "save_revisions_saveId_fkey" FOREIGN KEY ("saveId") REFERENCES "saves" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "play_sessions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "deviceId" TEXT NOT NULL,
    "deviceName" TEXT NOT NULL,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" DATETIME,
    "userId" INTEGER NOT NULL,
    "gameId" INTEGER NOT NULL,
    CONSTRAINT "play_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "play_sessions_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "games" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "device_pairings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "secretHash" TEXT NOT NULL,
    "deviceName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    "claimedAt" DATETIME,
    "userId" INTEGER,
    CONSTRAINT "device_pairings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "saves_gameId_idx" ON "saves"("gameId");

-- CreateIndex
CREATE UNIQUE INDEX "saves_userId_gameId_kind_slot_key" ON "saves"("userId", "gameId", "kind", "slot");

-- CreateIndex
CREATE INDEX "save_revisions_saveId_createdAt_idx" ON "save_revisions"("saveId", "createdAt");

-- CreateIndex
CREATE INDEX "save_revisions_saveId_status_idx" ON "save_revisions"("saveId", "status");

-- CreateIndex
CREATE INDEX "play_sessions_userId_gameId_endedAt_idx" ON "play_sessions"("userId", "gameId", "endedAt");

-- CreateIndex
CREATE INDEX "play_sessions_endedAt_lastSeenAt_idx" ON "play_sessions"("endedAt", "lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "device_pairings_code_key" ON "device_pairings"("code");

-- CreateIndex
CREATE UNIQUE INDEX "device_pairings_secretHash_key" ON "device_pairings"("secretHash");

