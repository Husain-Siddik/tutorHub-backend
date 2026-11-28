-- CreateEnum
CREATE TYPE "calendar_sync_status" AS ENUM ('PENDING', 'SYNCING', 'SYNCED', 'FAILED');

-- CreateEnum
CREATE TYPE "calendar_job_type" AS ENUM ('CREATE_EVENT', 'UPDATE_EVENT', 'DELETE_EVENT');

-- CreateEnum
CREATE TYPE "calendar_job_status" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "calendar_sync_status" "calendar_sync_status";

-- CreateTable
CREATE TABLE "google_calendar_jobs" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "type" "calendar_job_type" NOT NULL,
    "status" "calendar_job_status" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMPTZ(6),
    "last_error" TEXT,
    "idempotency_key" VARCHAR(150) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "google_calendar_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "google_calendar_jobs_idempotency_key_key" ON "google_calendar_jobs"("idempotency_key");

-- CreateIndex
CREATE INDEX "idx_calendar_jobs_status_next_attempt" ON "google_calendar_jobs"("status", "next_attempt_at");

-- CreateIndex
CREATE UNIQUE INDEX "uq_calendar_jobs_booking_type" ON "google_calendar_jobs"("booking_id", "type");

-- AddForeignKey
ALTER TABLE "google_calendar_jobs" ADD CONSTRAINT "google_calendar_jobs_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
