# Commerce production release

Production steps require explicit approval. Use a clean checkout of the exact release SHA. Record the current Netlify deploy ID and SHA, the release SHA, the production Neon project, branch, direct host and database, and the rollback owner.

The two historical coupon migrations create the same objects. Production already records both as completed and must keep both original SQL files and ledger entries. On a disposable loopback PostgreSQL server, set `COMMERCE_LOCAL_ADMIN_URL` to a connection URL for its `postgres` database and run `node ops/init-local-commerce-db.cjs`. Set `COMMERCE_PSQL` if `psql` is outside PATH. The script creates a uniquely named database, executes both historical files in order, and checks every ledger checksum and the final Prisma schema. Use the resulting database only after verification succeeds.

## Stage and quiesce

1. Confirm the pending Git diff contains only release files and Netlify's effective build command is `npm run build`. The new build generates Prisma Client and compiles Next.js. Lock Netlify auto-publishing before the approved push. Wait for the exact release deploy to reach Ready and keep it unpublished. Confirm the build log contains no migration or seed command. [Netlify locked deploys](https://docs.netlify.com/deploy/manage-deploys/manage-deploys-overview/#locked-deploys)
2. Start a low-traffic maintenance window. Pause checkout and admin writes, including any jobs and requests via old deploy URLs. Verify the pause is enforced through the site's maintenance control or a database write restriction for application credentials. Keep the separate migration credential usable and let in-flight writes finish. The Netlify publishing lock leaves the current application running. Hold if the write pause cannot be verified.

## Verify and back up production

Use a fresh PowerShell session. Populate `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, and `PGSSLMODE` from the verified direct production connection and use an approved password mechanism. Set session-only `DATABASE_URL` and `DIRECT_URL` to the same verified target. Match host and database to the Neon Console before connecting. Set `$backupDirectory` to a restricted, encrypted directory outside the repository.

```powershell
psql -X -v ON_ERROR_STOP=1 -c "SELECT current_database(), current_user, current_schema();"
if ($LASTEXITCODE -ne 0) { throw 'Database identity check failed.' }
& ./node_modules/.bin/prisma.cmd migrate status
```

Confirm the schema is `public` and the only pending migration is `20261130000000_variants_and_promotions`. Pending migrations can cause a nonzero status. Failed or divergent history is a stop condition.

Confirm Neon's restore window and create a restricted pre-change recovery branch from production. Record its timestamp and branch ID. Use PostgreSQL client tools compatible with the server to create and inspect a second backup.

```powershell
$backupFile = Join-Path $backupDirectory ('jig-pre-commerce-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ') + '.dump')
pg_dump --format=custom --no-owner --no-privileges --lock-wait-timeout=5s --file $backupFile
if ($LASTEXITCODE -ne 0) { throw 'Production dump failed.' }
pg_restore --list $backupFile
if ($LASTEXITCODE -ne 0) { throw 'Backup archive could not be read.' }
Get-FileHash -Algorithm SHA256 -LiteralPath $backupFile
```

Verify the archive by restoring it to a separate, empty recovery database and checking migration history, table counts, and selected recent order IDs and totals. Record roles and grants needed for cutover separately because the dump excludes ownership and grants. Restrict access to recovery data. [Neon instant restore](https://neon.com/docs/postgres/backup-restore/branch-restore) · [Neon dump and restore](https://neon.com/docs/import/migrate-from-postgres)

## Guard, migrate, and publish

Apply the guard before the commerce migration. The legacy editor's delete-and-recreate transaction will fail atomically. The new editor updates, inserts, and archives. Keep the guard while legacy deployments can reach the database, including during an application rollback. Hard deletion of a product with variants will also be blocked.

```powershell
psql -X -v ON_ERROR_STOP=1 -f ops/guard-legacy-variant-writes.sql
if ($LASTEXITCODE -ne 0) { throw 'Variant guard was not installed.' }
psql -X -v ON_ERROR_STOP=1 -c "SELECT tgname, tgenabled FROM pg_trigger WHERE tgrelid = to_regclass(concat('public.', quote_ident('Variant'))) AND tgname IN ('block_variant_delete_during_rollout', 'block_variant_truncate_during_rollout') ORDER BY tgname;"
if ($LASTEXITCODE -ne 0) { throw 'Variant guard verification failed.' }
```

Expect two enabled triggers. Before migrating, inspect open transactions and lock holders on `Variant`, `Order`, and `OrderItem`. Hold if unexpected writers or long-running transactions remain. The additive ALTER TABLE statements still take exclusive locks. For a dedicated direct migration role, configure a short database-specific lock timeout and bounded statement timeout, for example 3 seconds and 60 seconds. Record the previous role defaults and verify settings in a fresh direct session as that role. A timeout set in a psql session does not carry over to Prisma. [PostgreSQL locks](https://www.postgresql.org/docs/17/sql-altertable.html#SQL-ALTERTABLE-DESCRIPTION) · [PostgreSQL timeouts](https://www.postgresql.org/docs/17/runtime-config-client.html)

Run this read-only lock check in psql before migration.

```sql
SELECT l.pid, a.usename, a.state, age(clock_timestamp(), a.xact_start) AS transaction_age,
       c.relname, l.mode, l.granted
FROM pg_locks AS l
JOIN pg_class AS c ON c.oid = l.relation
JOIN pg_namespace AS n ON n.oid = c.relnamespace
LEFT JOIN pg_stat_activity AS a ON a.pid = l.pid
WHERE n.nspname = 'public' AND c.relname IN ('Variant', 'Order', 'OrderItem')
  AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
ORDER BY l.granted, transaction_age DESC NULLS LAST;
```

With an authorized role and the actual identifiers substituted, the database-specific commands are below. Reconnect as the migration role and run `SHOW lock_timeout;` and `SHOW statement_timeout;` before Prisma. Afterward restore recorded values or use `RESET` in the same role-and-database scope if there were no prior overrides.

```sql
ALTER ROLE migration_role IN DATABASE production_database SET lock_timeout = '3s';
ALTER ROLE migration_role IN DATABASE production_database SET statement_timeout = '60s';
```

```powershell
npm.cmd run db:migrate
if ($LASTEXITCODE -ne 0) { throw 'Migration failed. Keep writes paused and inspect migration history.' }
& ./node_modules/.bin/prisma.cmd migrate status
if ($LASTEXITCODE -ne 0) { throw 'Migration status check failed.' }
& ./node_modules/.bin/prisma.cmd migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code
if ($LASTEXITCODE -ne 0) { throw 'Schema verification failed.' }
```

Restore the migration role's previous timeout defaults. If migration fails, inspect the actual catalog and `_prisma_migrations` before retrying. The migration SQL has multiple statements, so partial application is possible. Use `prisma migrate resolve` only after verifying the corresponding SQL state.

Manually publish the exact Ready deploy. Smoke-test the favicon responses, homepage WebSite and canonical metadata, the 301 redirect including path, storefront listings, the authenticated dashboard, variant selection, and cart/checkout quotes. Reopen writes after verification. Enable promotions and independent variant inventory only after checkout and stock handling are confirmed. Google controls when the search listing refreshes.

## Rollback

- **Application issue.** Pause checkout and admin writes. Leave the additive migration and variant guard installed. Use Netlify's Publish Deploy action on the recorded known-good deploy or remain in maintenance and roll forward. The previous checkout ignores the new inventory and discount rules. If those rules have been used, keep checkout paused until a forward fix or a verified fallback handles the current data. [Netlify rollback](https://docs.netlify.com/deploy/manage-deploys/manage-deploys-overview/#rollbacks)
- **Database issue.** Preserve the current branch, keep writes paused, and restore into a separate recovery branch. To restore the dump, point the client variables at a verified empty recovery database and use `pg_restore --exit-on-error --no-owner --no-privileges --dbname $recoveryDatabaseName $backupFile`. Reapply the guard if the restore point predates it. Verify roles, migration history, and data, then reconcile orders, payments, and stock changes since backup before separately approving an endpoint cutover. An in-place historical restore can discard those writes. [Neon instant restore](https://neon.com/docs/postgres/backup-restore/branch-restore)
