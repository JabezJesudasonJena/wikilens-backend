/*
  Warnings:

  - You are about to drop the column `search_vector` on the `Article` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX "article_search_idx";

-- AlterTable
ALTER TABLE "Article" DROP COLUMN "search_vector";
