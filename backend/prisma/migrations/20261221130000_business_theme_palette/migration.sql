ALTER TABLE "businesses"
  ADD COLUMN "theme_palette" TEXT NOT NULL DEFAULT 'neutral';

ALTER TABLE "registration_requests"
  ADD COLUMN "theme_palette" TEXT NOT NULL DEFAULT 'neutral';
