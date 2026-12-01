BEGIN;
DO $$ BEGIN
  IF NOT (
    (current_database() ~ '^commerce_fresh_[0-9a-f]{32}$' AND current_schema() = 'public') OR
    (current_database() = 'commerce_migration_test' AND current_schema() ~ '^commerce_it_[0-9a-f]{32}$')
  ) THEN
    RAISE EXCEPTION 'Coupon replay requires an isolated disposable target';
  END IF;
END $$;
LOCK TABLE "Coupon", "Order" IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT FROM "Coupon") OR EXISTS (SELECT FROM "Order") THEN
    RAISE EXCEPTION 'Coupon replay requires an empty schema';
  END IF;
END $$;
ALTER TABLE "Order" DROP CONSTRAINT "Order_couponId_fkey";
ALTER TABLE "Order" DROP COLUMN "couponCode", DROP COLUMN "couponId";
DROP TABLE "Coupon";
COMMIT;
