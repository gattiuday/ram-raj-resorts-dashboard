-- Separate ledger books: every entry must belong to exactly one resort.
-- No entries are seeded, so a fresh database applies this cleanly. If an
-- older database contains both/shared entries (NULL location), stop rather
-- than guessing an allocation: assign or split those entries manually into
-- Lambasingi or Araku Valley, then run the migration again.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "LedgerEntry" WHERE "locationId" IS NULL) THEN
    RAISE EXCEPTION 'LedgerEntry contains both/shared entries. Assign or split each NULL-location entry into exactly one resort before applying separate ledger books.';
  END IF;
END $$;

ALTER TABLE "LedgerEntry" ALTER COLUMN "locationId" SET NOT NULL;
