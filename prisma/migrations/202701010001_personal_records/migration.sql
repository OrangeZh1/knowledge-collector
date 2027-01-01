-- AlterTable
ALTER TABLE `Project` ADD COLUMN `viewerEnabled` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `viewerRev` INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `Entry` ADD COLUMN `note` VARCHAR(300) NOT NULL DEFAULT '',
    ADD COLUMN `ownerDigest` CHAR(64) NULL,
    ADD COLUMN `revision` INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN `status` VARCHAR(16) NOT NULL DEFAULT 'submitted',
    ADD COLUMN `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    ADD COLUMN `version` INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE `Attachment` ADD COLUMN `active` BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE `EntryVersion` (
    `entryId` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL,
    `requestKey` VARCHAR(80) NOT NULL,
    `contributor` VARCHAR(80) NOT NULL,
    `text` MEDIUMTEXT NOT NULL,
    `testQuestion` VARCHAR(500) NOT NULL,
    `expected` TEXT NULL,
    `fileIds` JSON NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `note` VARCHAR(300) NOT NULL,
    `savedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `EntryVersion_entryId_requestKey_key`(`entryId`, `requestKey`),
    PRIMARY KEY (`entryId`, `version`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Entry_ownerDigest_updatedAt_idx` ON `Entry`(`ownerDigest`, `updatedAt`);

-- AddForeignKey
ALTER TABLE `EntryVersion` ADD CONSTRAINT `EntryVersion_entryId_fkey` FOREIGN KEY (`entryId`) REFERENCES `Entry`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
