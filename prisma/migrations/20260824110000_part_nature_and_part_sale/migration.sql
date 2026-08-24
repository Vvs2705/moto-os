-- Natureza da peça (CDC art. 21/70): toda peça registra se é nova original, equivalente,
-- recondicionada ou usada; e a venda de balcão passa a existir no servidor (antes só virava ledger).

-- AlterTable
ALTER TABLE "Product" ADD COLUMN "defaultNature" TEXT NOT NULL DEFAULT 'NOVA_ORIGINAL';
ALTER TABLE "QuoteItem" ADD COLUMN "nature" TEXT;
ALTER TABLE "WorkOrder" ADD COLUMN "partsAuthorization" TEXT;
ALTER TABLE "WorkOrderItem" ADD COLUMN "nature" TEXT;

-- CreateTable
CREATE TABLE "PartSale" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "customerId" TEXT,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "paymentMethod" TEXT NOT NULL,
    "note" TEXT,
    "userId" TEXT NOT NULL,
    "partsAuthorization" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartSale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartSaleItem" (
    "id" TEXT NOT NULL,
    "partSaleId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unitPrice" DECIMAL(14,2) NOT NULL,
    "unitCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "nature" TEXT,

    CONSTRAINT "PartSaleItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PartSale_organizationId_createdAt_idx" ON "PartSale"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PartSale_organizationId_number_key" ON "PartSale"("organizationId", "number");

-- CreateIndex
CREATE INDEX "PartSaleItem_partSaleId_idx" ON "PartSaleItem"("partSaleId");

-- AddForeignKey
ALTER TABLE "PartSale" ADD CONSTRAINT "PartSale_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartSale" ADD CONSTRAINT "PartSale_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartSaleItem" ADD CONSTRAINT "PartSaleItem_partSaleId_fkey" FOREIGN KEY ("partSaleId") REFERENCES "PartSale"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartSaleItem" ADD CONSTRAINT "PartSaleItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
