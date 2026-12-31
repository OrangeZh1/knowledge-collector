-- CreateTable
CREATE TABLE `Project` (
    `id` CHAR(36) NOT NULL,
    `company` VARCHAR(100) NOT NULL,
    `title` VARCHAR(100) NOT NULL,
    `intro` TEXT NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `closed` BOOLEAN NOT NULL DEFAULT false,
    `expires` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Project_updatedAt_idx`(`updatedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Question` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `projectId` CHAR(36) NOT NULL,
    `label` VARCHAR(80) NOT NULL,
    `prompt` TEXT NOT NULL,
    `position` INTEGER NOT NULL,
    `followup` VARCHAR(300) NOT NULL DEFAULT '',

    UNIQUE INDEX `Question_projectId_position_key`(`projectId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Entry` (
    `id` CHAR(36) NOT NULL,
    `questionId` INTEGER NOT NULL,
    `contributor` VARCHAR(80) NOT NULL,
    `requestKey` VARCHAR(80) NOT NULL,
    `text` MEDIUMTEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Entry_createdAt_idx`(`createdAt`),
    UNIQUE INDEX `Entry_questionId_requestKey_key`(`questionId`, `requestKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Attachment` (
    `id` CHAR(36) NOT NULL,
    `entryId` CHAR(36) NOT NULL,
    `filename` VARCHAR(220) NOT NULL,
    `size` INTEGER NOT NULL,
    `digest` CHAR(64) NOT NULL,
    `kind` VARCHAR(20) NOT NULL,

    INDEX `Attachment_entryId_idx`(`entryId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Login` (
    `token` CHAR(64) NOT NULL,
    `expiry` DATETIME(3) NOT NULL,

    INDEX `Login_expiry_idx`(`expiry`),
    PRIMARY KEY (`token`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Log` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `subject` VARCHAR(128) NOT NULL,
    `action` VARCHAR(64) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Question` ADD CONSTRAINT `Question_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Entry` ADD CONSTRAINT `Entry_questionId_fkey` FOREIGN KEY (`questionId`) REFERENCES `Question`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Attachment` ADD CONSTRAINT `Attachment_entryId_fkey` FOREIGN KEY (`entryId`) REFERENCES `Entry`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
