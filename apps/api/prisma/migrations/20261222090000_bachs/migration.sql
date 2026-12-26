-- Switch the collection provider from Paystack to Bachs.

-- Gateway transactions are now sourced from Bachs. Renaming keeps any existing rows valid.
ALTER TYPE "TxnSource" RENAME VALUE 'PAYSTACK' TO 'BACHS';

-- Bachs issues one virtual account per business, not one per client, so the per-client
-- Paystack customer code and dedicated account columns go.
DROP INDEX IF EXISTS "Client_paystackCustomerCode_key";
ALTER TABLE "Client" DROP COLUMN IF EXISTS "paystackCustomerCode",
  DROP COLUMN IF EXISTS "dvaAccountNumber",
  DROP COLUMN IF EXISTS "dvaBankName",
  DROP COLUMN IF EXISTS "dvaAccountName";

-- The gateway clearing account keeps its code and balance; only the name changes.
UPDATE "Account" SET "name" = 'Bachs clearing' WHERE "code" = '1150' AND "name" = 'Paystack clearing';
