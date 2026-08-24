import { PrismaClient, Role, StockMovementType } from "@prisma/client";
import { hash } from "bcryptjs";
// Este arquivo é hook do Prisma: dispara sozinho em `migrate dev` e `migrate reset`. Ele cria um
// OWNER com senha versionada em texto claro (admin@caiomotos.local / Admin123!). Rodar por engano
// contra produção entrega a oficina inteira — por isso morre antes de abrir conexão.
if (process.env.NODE_ENV === "production") {
  throw new Error("prisma/seed.ts cria um OWNER com senha pública — nunca rode com NODE_ENV=production.");
}

const prisma = new PrismaClient();

async function main() {
  const org = await prisma.organization.upsert({
    where: { id: "caio-motos-demo" },
    update: {},
    create: {
      id: "caio-motos-demo",
      name: "Caio Motos",
      legalName: "Caio Motos",
      address: "Rua Narciso Degrandi, 155 — Vila Rosina — Caieiras/SP — CEP 07749-240",
      timezone: "America/Sao_Paulo"
    }
  });
  const user = await prisma.user.upsert({
    where: { email: "admin@caiomotos.local" },
    update: {},
    create: { name: "Administrador", email: "admin@caiomotos.local", passwordHash: await hash("Admin123!", 12) }
  });
  await prisma.organizationUser.upsert({
    where: { organizationId_userId: { organizationId: org.id, userId: user.id } },
    update: { role: Role.OWNER },
    create: { organizationId: org.id, userId: user.id, role: Role.OWNER }
  });
  const customer = await prisma.customer.upsert({
    where: { id: "cliente-demo" },
    update: {},
    create: { id: "cliente-demo", organizationId: org.id, name: "Cliente Demonstração", phone: "11999999999", whatsapp: "11999999999" }
  });
  await prisma.vehicle.upsert({
    where: { id: "moto-demo" },
    update: {},
    create: { id: "moto-demo", organizationId: org.id, customerId: customer.id, plate: "ABC1D23", brand: "Honda", model: "CG 160", modelYear: 2024, currentKm: 12450 }
  });
  const product = await prisma.product.upsert({
    where: { organizationId_sku: { organizationId: org.id, sku: "OLEO-10W30-1L" } },
    update: {},
    create: { organizationId: org.id, sku: "OLEO-10W30-1L", name: "Óleo 10W30 1L", category: "Lubrificantes", unit: "UN", cost: 28.50, price: 45.00, minStock: 5 }
  });
  const existing = await prisma.stockMovement.count({ where: { organizationId: org.id, productId: product.id } });
  if (!existing) {
    await prisma.stockMovement.create({ data: { organizationId: org.id, productId: product.id, type: StockMovementType.PURCHASE, quantity: 20, unitCost: 28.50, reference: "SEED", userId: user.id } });
  }
}
main().finally(() => prisma.$disconnect());
