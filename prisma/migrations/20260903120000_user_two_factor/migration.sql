-- 2FA (TOTP) por usuário: segredo, último passo aceito (anti-replay) e hashes dos códigos de recuperação.
ALTER TABLE "User" ADD COLUMN "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "totpSecret" TEXT;
ALTER TABLE "User" ADD COLUMN "totpLastStep" INTEGER;
ALTER TABLE "User" ADD COLUMN "recoveryCodes" TEXT[] DEFAULT ARRAY[]::TEXT[];
