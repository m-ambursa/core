-- CreateEnum
CREATE TYPE "EnquiryStatus" AS ENUM ('NEW', 'CONTACTED', 'QUOTED', 'CLOSED');

-- CreateEnum
CREATE TYPE "HardwareQuoteStatus" AS ENUM ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'CONVERTED');

-- CreateEnum
CREATE TYPE "OrderStage" AS ENUM ('CONFIRMED', 'PROCUREMENT', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'PAID');

-- AlterEnum
ALTER TYPE "ApprovalType" ADD VALUE 'PRICE_OVERRIDE';

-- AlterEnum
ALTER TYPE "PaymentStatus" ADD VALUE 'PENDING_VERIFICATION';

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "creditedAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "hardwareOrderId" TEXT;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "hardwareOrderId" TEXT,
ALTER COLUMN "invoiceId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "PaymentLink" ADD COLUMN     "hardwareOrderId" TEXT,
ALTER COLUMN "invoiceId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "Enquiry" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "clientId" TEXT,
    "name" TEXT NOT NULL,
    "company" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "message" TEXT NOT NULL,
    "items" JSONB,
    "source" TEXT NOT NULL DEFAULT 'staff',
    "status" "EnquiryStatus" NOT NULL DEFAULT 'NEW',
    "assigneeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Enquiry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HardwareQuote" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "enquiryId" TEXT,
    "status" "HardwareQuoteStatus" NOT NULL DEFAULT 'DRAFT',
    "issueDate" DATE NOT NULL,
    "validUntil" DATE NOT NULL,
    "discountAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "deliveryCharge" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "vatRate" DECIMAL(5,2) NOT NULL,
    "subtotal" DECIMAL(18,2) NOT NULL,
    "vatAmount" DECIMAL(18,2) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "notes" TEXT,
    "overrideApprovedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "sentAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HardwareQuote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HardwareQuoteLine" (
    "id" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "productId" TEXT,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(18,2) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "supplierId" TEXT,
    "supplierQuoteId" TEXT,
    "supplierPrice" DECIMAL(18,2),
    "transport" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "handling" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "otherCost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "landedCost" DECIMAL(18,2),
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "HardwareQuoteLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HardwareOrder" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "quoteId" TEXT,
    "stage" "OrderStage" NOT NULL DEFAULT 'CONFIRMED',
    "discountAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "deliveryCharge" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "vatRate" DECIMAL(5,2) NOT NULL,
    "subtotal" DECIMAL(18,2) NOT NULL,
    "vatAmount" DECIMAL(18,2) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "notes" TEXT,
    "assigneeId" TEXT,
    "expectedDate" DATE,
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "proformaNumber" TEXT,
    "proformaIssuedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HardwareOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HardwareOrderLine" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "productId" TEXT,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(18,2) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "supplierId" TEXT,
    "expectedCost" DECIMAL(18,2),
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "HardwareOrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProcurementRecord" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitCost" DECIMAL(18,2) NOT NULL,
    "transport" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "otherCost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(18,2) NOT NULL,
    "supplierInvoice" TEXT,
    "purchasedOn" DATE NOT NULL,
    "paidFrom" TEXT,
    "paidOn" DATE,
    "journalEntryId" TEXT,
    "paymentJournalId" TEXT,
    "reversedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProcurementRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Delivery" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "deliveredOn" DATE NOT NULL,
    "method" TEXT NOT NULL,
    "cost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "deliveredTo" TEXT NOT NULL,
    "proofNote" TEXT,
    "isFinal" BOOLEAN NOT NULL DEFAULT false,
    "journalEntryId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreditNote" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "netAmount" DECIMAL(18,2) NOT NULL,
    "vatAmount" DECIMAL(18,2) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "appliedAmount" DECIMAL(18,2) NOT NULL,
    "journalEntryId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Refund" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "fromDeposit" BOOLEAN NOT NULL DEFAULT false,
    "paidFrom" TEXT,
    "reference" TEXT,
    "paidAt" TIMESTAMP(3),
    "journalEntryId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiClient" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keyPrefix" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "allowedOrigins" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiClient_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Enquiry_number_key" ON "Enquiry"("number");

-- CreateIndex
CREATE INDEX "Enquiry_status_createdAt_idx" ON "Enquiry"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "HardwareQuote_number_key" ON "HardwareQuote"("number");

-- CreateIndex
CREATE INDEX "HardwareQuote_status_idx" ON "HardwareQuote"("status");

-- CreateIndex
CREATE UNIQUE INDEX "HardwareOrder_number_key" ON "HardwareOrder"("number");

-- CreateIndex
CREATE UNIQUE INDEX "HardwareOrder_quoteId_key" ON "HardwareOrder"("quoteId");

-- CreateIndex
CREATE UNIQUE INDEX "HardwareOrder_proformaNumber_key" ON "HardwareOrder"("proformaNumber");

-- CreateIndex
CREATE INDEX "HardwareOrder_stage_idx" ON "HardwareOrder"("stage");

-- CreateIndex
CREATE INDEX "HardwareOrder_clientId_idx" ON "HardwareOrder"("clientId");

-- CreateIndex
CREATE INDEX "ProcurementRecord_orderId_idx" ON "ProcurementRecord"("orderId");

-- CreateIndex
CREATE INDEX "Delivery_orderId_idx" ON "Delivery"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "CreditNote_number_key" ON "CreditNote"("number");

-- CreateIndex
CREATE INDEX "CreditNote_invoiceId_idx" ON "CreditNote"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "Refund_number_key" ON "Refund"("number");

-- CreateIndex
CREATE INDEX "Refund_orderId_idx" ON "Refund"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "ApiClient_keyHash_key" ON "ApiClient"("keyHash");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_hardwareOrderId_key" ON "Invoice"("hardwareOrderId");

-- CreateIndex
CREATE INDEX "Payment_hardwareOrderId_idx" ON "Payment"("hardwareOrderId");

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_hardwareOrderId_fkey" FOREIGN KEY ("hardwareOrderId") REFERENCES "HardwareOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentLink" ADD CONSTRAINT "PaymentLink_hardwareOrderId_fkey" FOREIGN KEY ("hardwareOrderId") REFERENCES "HardwareOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_hardwareOrderId_fkey" FOREIGN KEY ("hardwareOrderId") REFERENCES "HardwareOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Enquiry" ADD CONSTRAINT "Enquiry_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HardwareQuote" ADD CONSTRAINT "HardwareQuote_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HardwareQuote" ADD CONSTRAINT "HardwareQuote_enquiryId_fkey" FOREIGN KEY ("enquiryId") REFERENCES "Enquiry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HardwareQuoteLine" ADD CONSTRAINT "HardwareQuoteLine_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "HardwareQuote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HardwareOrder" ADD CONSTRAINT "HardwareOrder_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HardwareOrder" ADD CONSTRAINT "HardwareOrder_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "HardwareQuote"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HardwareOrderLine" ADD CONSTRAINT "HardwareOrderLine_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "HardwareOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProcurementRecord" ADD CONSTRAINT "ProcurementRecord_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "HardwareOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProcurementRecord" ADD CONSTRAINT "ProcurementRecord_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "HardwareOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "HardwareOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "HardwareOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A payment link points at exactly one thing; a payment at one or both.
ALTER TABLE "PaymentLink" ADD CONSTRAINT "PaymentLink_target_check" CHECK (("invoiceId" IS NULL) <> ("hardwareOrderId" IS NULL));
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_target_check" CHECK ("invoiceId" IS NOT NULL OR "hardwareOrderId" IS NOT NULL);

-- Hardware ledger accounts. Nothing existing is renamed.
INSERT INTO "Account" ("id", "code", "name", "type", "system") VALUES
  ('acc_hw_1170', '1170', 'Hardware procurement in progress', 'ASSET', true),
  ('acc_hw_2200', '2200', 'Customer deposits: hardware', 'LIABILITY', true),
  ('acc_hw_4100', '4100', 'Revenue: hardware sales', 'INCOME', true),
  ('acc_hw_4190', '4190', 'Hardware sales discounts', 'INCOME', true),
  ('acc_hw_5050', '5050', 'Cost of hardware sold', 'EXPENSE', true),
  ('acc_hw_5060', '5060', 'Hardware delivery costs', 'EXPENSE', true)
ON CONFLICT ("code") DO NOTHING;
