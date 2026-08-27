-- Um único caixa aberto por organização, garantido pelo banco (o findFirst em código não segura
-- corrida entre dois dispositivos dando push simultâneo sob READ COMMITTED).
CREATE UNIQUE INDEX "CashSession_one_open_per_org"
  ON "CashSession" ("organizationId") WHERE "closedAt" IS NULL;
