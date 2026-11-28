-- AlterTable
ALTER TABLE "refresh_tokens" ADD COLUMN "consumed_at" TIMESTAMPTZ(6);
ALTER TABLE "refresh_tokens" ADD COLUMN "successor_hash" VARCHAR(64);
ALTER TABLE "refresh_tokens" ADD COLUMN "encrypted_successor" TEXT;

-- CreateIndex
CREATE INDEX "idx_refresh_tokens_successor_hash" ON "refresh_tokens"("successor_hash");
