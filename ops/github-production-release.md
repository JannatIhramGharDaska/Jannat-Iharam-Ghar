# GitHub-hosted commerce database release

The [workflow](../.github/workflows/production-commerce.yml) runs only by manual dispatch from `main`. It installs PostgreSQL 18 clients from the signed PGDG package repository on GitHub-hosted Ubuntu. It does not start a PostgreSQL server or publish a Netlify deploy. Both jobs verify the migration and guard files against release `0ff4218`.

## One-time setup

1. In GitHub, create environments named `production-backup` and `production-migration`, both limited to the `main` branch. For `production-migration`, configure a required reviewer and disable admin bypass. Enable **Prevent self-review** if another reviewer is available and you want that additional control. The workflow checks GitHub's review history for a separate approval even if the environment was misconfigured. If your GitHub plan does not support required reviewers for this repository, the migration is blocked. [GitHub environment protections](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
2. Set the following GitHub **repository variables**. Use direct hostnames from Neon and compare them before saving.

   | Variable | Value |
   | --- | --- |
   | `PRODUCTION_DB_HOST` | Direct production Neon hostname |
   | `PRODUCTION_DB_NAME` | Production database name |
   | `RESTORE_DB_HOST` | Direct recovery-branch hostname, distinct from production |
   | `BACKUP_AGE_RECIPIENT` | Public `age1...` recipient or a public OpenSSH `ssh-ed25519 ...` key. Confirm you hold the corresponding private key and keep it outside GitHub. For a new key, Windows OpenSSH can generate one with `ssh-keygen -t ed25519`. Give it a dedicated filename and passphrase, then copy only the line in the `.pub` file. |

3. Add the following **environment secrets** in GitHub. Paste the complete direct Neon URLs only into the secret fields, using rotated credentials. The runner pins the destination to the separately configured hostname and database. It prompts for no credentials.

   | Environment | Secret | Destination |
   | --- | --- | --- |
   | `production-backup` | `PRODUCTION_DATABASE_URL` | Production. A role with read access to all backed-up objects is sufficient. |
   | `production-backup` | `RESTORE_DATABASE_URL` | Separate recovery endpoint, empty database `commerce_restore_verify`, with a role that can restore its objects. |
   | `production-migration` | `PRODUCTION_DATABASE_URL` | Production, using the migration operator role. It needs the authority to apply the guard and migration and set its database-specific timeout defaults. |

4. Keep Netlify private and auto-publishing locked. Pause external writers and drain existing database sessions. Confirm the recovery branch has its own endpoint and the restore database is empty. The hosted runner must be able to reach both Neon endpoints over TLS. If existing network policy blocks it, stop and use an approved runner/network path.

## Run

1. In Actions, dispatch **Production commerce database release** on `main`. Leave **Request a separately reviewed migration** off for a backup-only run. Turn it on when you want the same run to stop for a separate migration approval after the backup succeeds.
2. The backup job checks production identity, PostgreSQL major version, migration history, and write activity. It encrypts the custom-format dump to your public key and a temporary rehearsal key. It decrypts that same archive with the rehearsal key and restores it transactionally into the empty recovery database. It compares migration history, table counts, recent order data and inventory fingerprints. The plaintext and rehearsal key are deleted, and only the encrypted archive is uploaded for 14 days. Retain it in your approved backup storage before it expires.
3. For a migration run, wait for **backup** to succeed. A required reviewer then uses **Review deployments → production-migration**. The migration job verifies the encrypted artifact digest and checks that production still matches the backup receipt. It installs the variant guard, applies only the pending release migration, verifies the schema, and restores the role's previous timeout settings. The old app remains private throughout the database work.
4. If any check fails, leave the site private. Raw database utility output is suppressed because it can contain customer data. Inspect the reported stage and follow the [release rollback runbook](production-release.md). Use a new dispatch with an empty restore database for a new backup after an approved cleanup or replacement of the restore database. Inspect actual migration history and guard state before retrying if the migration job reached production writes. Never clear or reuse the production database as a restore target.

## Verify after a schema-check failure

If migration fails after Prisma deploy and the upgraded-history check, keep writes paused and Netlify private. Run **Production commerce read-only preflight** on `main` with **Verify the applied commerce migration and guard without writes** enabled. This compares the live schema to the pinned release, verifies the completed migration checksum and guard definition, and reports the operator's database-specific timeout overrides.

When those checks pass, record the original encrypted backup and the successful read-only verification with the release. The migration is complete. A new backup, restore, or migration run is unnecessary. Any live schema difference, unexpected history or checksum, or missing guard requires a separately reviewed repair before proceeding.
