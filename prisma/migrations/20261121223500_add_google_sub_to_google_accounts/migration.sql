-- AlterTable
ALTER TABLE "google_accounts" ADD COLUMN     "google_sub" VARCHAR(255) NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "uq_google_accounts_google_sub" ON "google_accounts"("google_sub");
