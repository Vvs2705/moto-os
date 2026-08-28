-- Perfil público da oficina (portal/landing page): link personalizado + branding.
ALTER TABLE "Organization" ADD COLUMN "slug" TEXT;
ALTER TABLE "Organization" ADD COLUMN "publicEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Organization" ADD COLUMN "logoPath" TEXT;
ALTER TABLE "Organization" ADD COLUMN "about" TEXT;
ALTER TABLE "Organization" ADD COLUMN "instagram" TEXT;
ALTER TABLE "Organization" ADD COLUMN "facebook" TEXT;
ALTER TABLE "Organization" ADD COLUMN "mapsUrl" TEXT;
CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");
