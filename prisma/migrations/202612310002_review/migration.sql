-- AlterTable
ALTER TABLE `Entry` ADD COLUMN `expected` TEXT NULL,
    ADD COLUMN `testQuestion` VARCHAR(500) NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `Project` ADD COLUMN `reviewExpires` DATETIME(3) NULL,
    ADD COLUMN `reviewRev` INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE `Sample` (
    `id` CHAR(36) NOT NULL,
    `projectId` CHAR(36) NOT NULL,
    `query` VARCHAR(500) NOT NULL,
    `answer` TEXT NOT NULL,
    `source` VARCHAR(500) NOT NULL,
    `visible` BOOLEAN NOT NULL DEFAULT false,
    `result` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `comment` TEXT NULL,
    `ratedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Sample_projectId_visible_idx`(`projectId`, `visible`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Sample` ADD CONSTRAINT `Sample_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
