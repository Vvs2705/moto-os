import { PrismaClient } from "@prisma/client";
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };
// errorFormat minimal: a mensagem do Prisma não carrega host do banco nem caminho de arquivo (2026-09-03).
export const db = globalForPrisma.prisma ?? new PrismaClient({ errorFormat: "minimal" });
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
