"""GitHub-hosted production backup, isolated restore, and guarded migration."""
import hashlib
import json
import os
import re
import resource
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit, urlunsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
CLIENTS = Path("/usr/lib/postgresql/18/bin")
RELEASE = "807e4d1af8d672dbbd144617f8763627da1b2261"
MIGRATION = "20261204000000_admin_web_push"
REVIEWED_FILES = {
    "prisma/schema.prisma": "f7f2262aba15994024e8dc2d2359c9d7982d6d0351129c51a815ba3e40e7898a",
    "package.json": "fd64aa259661247517aa6ad1c33ba53f20b2c2031b48f47dc390132704898fa5",
    "package-lock.json": "435324d8e07f21feb9353083881e0e2dd6fd0adcc24879375e6065f168db823e",
    f"prisma/migrations/{MIGRATION}/migration.sql":
        "257d8e211fa948d9aeed709a560ef785b601a2cc6af7684dede2dc9ec6f6a8e1",
}
RESTORE_DATABASE = "web_push_restore_verify"
PROTECTED_RESTORE_DATABASES = {"neondb", "commerce_restore_verify"}
STATE_TABLES = (
    "Admin", "Category", "Coupon", "MediaAsset", "Order", "OrderItem",
    "Product", "Promotion", "Review", "ReviewInvite", "SiteDesign", "Variant",
)
NEON_HOST = r"ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech"
DIGEST = r"[0-9a-f]{64}"


class ReleaseError(RuntimeError):
    """An error whose text is safe to log."""


def require(condition, message):
    if not condition:
        raise ReleaseError(message)


def command(args, label, *, env=None, statement=None, stdout=subprocess.PIPE, timeout=300):
    result = subprocess.run(
        args, cwd=ROOT, env=env, input=statement, stdout=stdout,
        stderr=subprocess.DEVNULL, text=True, timeout=timeout, check=False,
    )
    require(result.returncode == 0, f"{label} failed (exit {result.returncode}).")
    return result.stdout.strip() if result.stdout is not None else ""


class Database:
    def __init__(self, secret_name, expected_host, expected_db):
        require(expected_host, f"{secret_name}: expected Neon hostname configuration is missing.")
        require("-pooler." not in expected_host, f"{secret_name}: configured Neon hostname is pooled.")
        require(re.fullmatch(NEON_HOST, expected_host), f"{secret_name}: configured Neon hostname is invalid.")
        require(re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_-]{0,62}", expected_db), "Invalid expected database name.")
        connection = os.environ.get(secret_name)
        require(connection, f"{secret_name}: connection secret is missing or empty.")
        try:
            url = urlsplit(connection)
            host, port = url.hostname, url.port
            role, password = unquote(url.username or ""), unquote(url.password or "")
        except ValueError:
            raise ReleaseError(f"{secret_name}: invalid PostgreSQL URL format.") from None

        require(url.scheme in {"postgresql", "postgres"} and host and not url.fragment,
                f"{secret_name}: invalid PostgreSQL URL format.")
        require(port in {None, 5432}, f"{secret_name}: PostgreSQL URL uses an unsupported port.")
        require(role and password, f"{secret_name}: PostgreSQL URL is missing authentication fields.")
        require("-pooler." not in host, f"{secret_name}: PostgreSQL URL uses a pooled endpoint.")
        require(host == expected_host, f"{secret_name}: PostgreSQL URL hostname does not match configuration.")
        require(unquote(url.path) == "/" + expected_db,
                f"{secret_name}: PostgreSQL URL database name does not match the required database.")

        self.host, self.database, self.role = expected_host, expected_db, role
        self.env = {
            key: value for key, value in os.environ.items()
            if not key.startswith("PG")
            and key not in {"PRODUCTION_DATABASE_URL", "RESTORE_DATABASE_URL", "DATABASE_URL", "DIRECT_URL",
                            "BACKUP_REVIEW_TOKEN"}
        }
        self.env.update(
            PGHOST=expected_host, PGPORT="5432", PGDATABASE=expected_db, PGUSER=role,
            PGPASSWORD=password, PGSSLMODE="verify-full", PGSSLROOTCERT="system",
            PGCHANNELBINDING="require", PGCONNECT_TIMEOUT="10",
        )
        # Prisma receives only the validated direct target and an explicitly selected schema.
        userinfo = f"{quote(role, safe='')}:{quote(password, safe='')}@{expected_host}:5432"
        self.prisma_url = urlunsplit((
            "postgresql", userinfo, "/" + quote(expected_db, safe=""),
            "schema=public&sslmode=require&sslaccept=strict&connect_timeout=10", "",
        ))

    def client(self, tool, args, label, **kwargs):
        return command([str(CLIENTS / tool), *args], label, env=self.env, **kwargs)

    def sql(self, statement, label):
        return self.client("psql", ["-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1"], label, statement=statement)

    def check_identity(self, allow_newer=False):
        raw = self.sql(
            "SELECT json_build_array(current_database(), current_user, current_schema(),"
            " current_setting('server_version_num')::int);",
            "Database identity check",
        )
        database, role, schema, version = json.loads(raw)
        require((database, role, schema) == (self.database, self.role, "public"), "Database identity mismatch.")
        require(version // 10000 == 18 or (allow_newer and version // 10000 > 18), "Expected PostgreSQL server major 18.")

    def check_history(self, *, upgraded=False):
        expected = {}
        for folder in (ROOT / "prisma/migrations").iterdir():
            if folder.is_dir() and (upgraded or folder.name != MIGRATION):
                sql = (folder / "migration.sql").read_bytes()
                lf = sql.replace(b"\r\n", b"\n")
                expected[folder.name] = {
                    hashlib.sha256(data).hexdigest() for data in (sql, lf, lf.replace(b"\n", b"\r\n"))
                }
        raw = self.sql(
            """SELECT json_build_array(
                coalesce(json_agg(json_build_array(migration_name, checksum) ORDER BY migration_name)
                  FILTER (WHERE finished_at IS NOT NULL), '[]'::json),
                count(*) FILTER (WHERE finished_at IS NULL)
            ) FROM public."_prisma_migrations" WHERE rolled_back_at IS NULL;""",
            "Prisma history check",
        )
        applied, failed = json.loads(raw)
        require(not failed and [name for name, _ in applied] == sorted(expected),
                "Migration history is unexpected or has a failed migration.")
        require(all(digest in expected[name] for name, digest in applied),
                "An applied migration checksum differs from the reviewed history.")

    def check_quiet(self):
        result = self.sql(
            """SELECT (
                SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()
                  AND pid<>pg_backend_pid() AND backend_type='client backend'
            ) + (SELECT count(*) FROM pg_prepared_xacts WHERE database=current_database());""",
            "Production session check",
        )
        require(result == "0", "Production has other client sessions or prepared transactions. Keep writes paused.")

    def writes(self):
        return self.sql(
            """SELECT concat_ws('|', coalesce(sum(n_tup_ins),0), coalesce(sum(n_tup_upd),0),
                coalesce(sum(n_tup_del),0)) FROM pg_stat_user_tables WHERE schemaname='public';""",
            "Production write-counter check",
        )

    def fingerprint(self):
        # Queries return only counts and hashes. Never emit them in logs or artifacts.
        counts = [f'(SELECT count(*) FROM public."{table}")' for table in STATE_TABLES]
        recent = """(SELECT md5(coalesce(string_agg(jsonb_build_array(id,total,"updatedAt")::text,
          ',' ORDER BY id), '')) FROM (SELECT id,total,"updatedAt" FROM public."Order"
          ORDER BY "createdAt" DESC,id DESC LIMIT 50) AS orders)"""
        inventory = [
            f"""(SELECT md5(coalesce(string_agg(jsonb_build_array(id,stock)::text, ',' ORDER BY id),
                '')) FROM public."{table}")""" for table in ("Product", "Variant")
        ]
        raw = self.sql("SELECT json_build_array(" + ",".join(counts + [recent] + inventory) + ");", "Data fingerprint check")
        return hashlib.sha256(raw.encode()).hexdigest()

    def set_timeout(self, name, value):
        require(name in {"lock_timeout", "statement_timeout"}, "Invalid migration timeout name.")
        verb = f"SET {name} = %L" if value is not None else f"RESET {name}"
        extra = ""
        if value is not None:
            require(re.fullmatch(r"[0-9]+(?:\.[0-9]+)?(?:\s?[a-z]+)?", value), "Unrecognized existing timeout value.")
            extra = f", '{value}'"
        statement = self.sql(
            f"SELECT format('ALTER ROLE %I IN DATABASE %I {verb}', current_user, current_database(){extra});",
            "Migration timeout preparation",
        )
        self.sql(statement + ";", "Migration timeout configuration")

    def get_timeout_overrides(self):
        raw = self.sql(
            """SELECT coalesce(json_object_agg(split_part(setting, '=', 1),
                substring(setting FROM position('=' IN setting) + 1)), '{}'::json)
              FROM pg_db_role_setting s CROSS JOIN LATERAL unnest(s.setconfig) AS cfg(setting)
              WHERE s.setdatabase=(SELECT oid FROM pg_database WHERE datname=current_database())
                AND s.setrole=(SELECT oid FROM pg_roles WHERE rolname=current_user)
                AND split_part(setting,'=',1) IN ('lock_timeout','statement_timeout');""",
            "Migration timeout settings check",
        )
        return json.loads(raw)

    def prisma(self, args, label):
        env = {
            key: value for key, value in self.env.items()
            if not key.startswith("PG")
        }
        env.update(DATABASE_URL=self.prisma_url, DIRECT_URL=self.prisma_url)
        return command(
            ["node", "node_modules/prisma/build/index.js", *args],
            label, env=env,
        )


def matches_release_sha(approved, dispatched, checkout):
    """Require the same full Git commit SHA from approval, dispatch and checkout.

    >>> sha = "5a0cd581887fdf59c47cbb84cc140925bb7ad047"
    >>> matches_release_sha(sha, sha, sha)
    True
    >>> all(not matches_release_sha(value, value, value)
    ...     for value in ("", sha[:7], "g" * 40, "a" * 64, sha + "\\n"))
    True
    >>> matches_release_sha(sha, "b" * 40, sha)
    False
    >>> matches_release_sha(sha, sha, "b" * 40)
    False
    """
    return re.fullmatch(r"[0-9a-f]{40}", approved) is not None and approved == dispatched == checkout


def check_release(*, migration=False):
    allowed_refs = {"refs/heads/main"}
    if not migration:
        allowed_refs.add("refs/heads/storefront-production-release")
    require(os.environ.get("GITHUB_REF") in allowed_refs, "Use an approved release workflow ref.")
    require(os.environ.get("GITHUB_RUN_ATTEMPT") == "1", "Start a fresh workflow dispatch.")
    head = command(["git", "rev-parse", "HEAD"], "Release SHA check")
    approved = os.environ.get("APPROVED_RELEASE_SHA", "")
    require(matches_release_sha(approved, os.environ.get("GITHUB_SHA"), head),
            "Checkout does not match the approved workflow SHA.")
    command(["git", "merge-base", "--is-ancestor", RELEASE, "HEAD"], "Commerce baseline ancestry check")
    migration_file = f"prisma/migrations/{MIGRATION}/migration.sql"
    command(["git", "diff", "--quiet", RELEASE, "HEAD", "--", "prisma/migrations",
             "ops/guard-legacy-variant-writes.sql", f":(exclude){migration_file}"],
            "Historical migration and guard comparison")
    for path, expected in REVIEWED_FILES.items():
        content = (ROOT / path).read_bytes().replace(b"\r\n", b"\n")
        require(hashlib.sha256(content).hexdigest() == expected,
                f"Reviewed release checksum differs for {path}.")


def archive_path():
    return Path(os.environ["RUNNER_TEMP"]) / "commerce-encrypted" / "commerce.dump.age"


def checksum(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def receipt_value(production, fingerprint, writes, run_id):
    return hashlib.sha256(json.dumps(
        [RELEASE, os.environ["GITHUB_SHA"], run_id,
         production.host, production.database, fingerprint, writes],
        separators=(",", ":"),
    ).encode()).hexdigest()


def backup_recipient(value):
    value = value.strip()
    if re.fullmatch(r"age1[0-9a-z]{58}", value):
        return value
    # OpenSSH is built into many operator workstations. Retain only the key,
    # leaving the optional OpenSSH comment out of the encryption invocation.
    key = re.fullmatch(r"(ssh-ed25519 [A-Za-z0-9+/]{68})(?: [^\r\n]*)?", value)
    require(key is not None, "Configure an offline age or OpenSSH Ed25519 public recipient.")
    return key.group(1)


def restore_database(production):
    recovery_host = os.environ.get("RESTORE_DB_HOST", "")
    require(recovery_host != production.host and production.database != RESTORE_DATABASE
            and RESTORE_DATABASE not in PROTECTED_RESTORE_DATABASES,
            "Recovery must use a separate Neon endpoint and the dedicated Web Push restore database.")
    return Database("RESTORE_DATABASE_URL", recovery_host, RESTORE_DATABASE)


def schema_dump_parts(dump):
    """Group pg_dump definitions by object, preserving unknown text and repeated definitions."""
    header = re.compile(r"-- Name: (.*); Type: ([A-Z0-9 _-]+); Schema: ([^;]+); Owner: (.*)")
    lines = dump.splitlines()
    objects = {}
    section = []
    key = ("DUMP", "-", "preamble")
    for index, line in enumerate(lines):
        match = header.fullmatch(line) if (
            0 < index < len(lines) - 1 and lines[index - 1] == lines[index + 1] == "--"
        ) else None
        if match:
            section.pop()
            objects.setdefault(key, []).append("\n".join(section).strip("\n"))
            name, kind, schema, _owner = match.groups()
            key = (kind, schema, name)
            section = []
        else:
            section.append(line)
    objects.setdefault(key, []).append("\n".join(section).strip("\n"))
    return objects


def report_schema_differences(source, target):
    def safe_identifier(value):
        if re.fullmatch(r"[A-Za-z0-9_ .()\"-]{1,120}", value):
            return value
        return "[identifier omitted]"

    def columns(definitions):
        result = {}
        for definition in definitions:
            if not re.search(r"(?m)^CREATE (?:UNLOGGED )?TABLE .+ \($", definition):
                continue
            for line in re.findall(r"(?m)^    \S.*$", definition):
                match = re.match(r'    ("(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_$]*) (.*)', line)
                if match and match[1] not in {"CONSTRAINT", "CHECK", "PRIMARY", "UNIQUE", "EXCLUDE", "FOREIGN"}:
                    result[match[1]] = match[2].rstrip(",")
        return result

    for key in sorted(source.keys() | target.keys()):
        before, after = source.get(key), target.get(key)
        if before == after:
            continue
        kind, schema, name = map(safe_identifier, key)
        status = "definition differs" if before and after else "production only" if before else "recovery only"
        print(f"Schema difference: {kind} {schema}.{name} ({status}).", flush=True)
        if kind == "TABLE" and before and after:
            left_columns, right_columns = columns(before), columns(after)
            for column in sorted(left_columns.keys() | right_columns.keys()):
                if left_columns.get(column) != right_columns.get(column):
                    print(f"Schema difference: COLUMN {schema}.{name}.{safe_identifier(column)}.", flush=True)


def compare_restored_schema(production):
    restore = restore_database(production)
    for database in (production, restore):
        database.env["PGOPTIONS"] = "-c default_transaction_read_only=on"
    production.check_identity()
    restore.check_identity(allow_newer=True)

    def schema(database):
        dump = database.client("pg_dump", [
            "-w", "--schema-only", "--no-owner", "--no-privileges", "--lock-wait-timeout=5s",
        ], "Read-only schema dump", timeout=120)
        return dump

    def normalize(dump):
        lines = dump.splitlines()
        normalized = []
        for index, line in enumerate(lines):
            # pg_dump puts these lines outside the SQL definition blocks.
            if index < 12 and (
                re.fullmatch(r"\\restrict [A-Za-z0-9]+", line)
                or line.startswith(("-- Dumped from database version ", "-- Dumped by pg_dump version "))
            ):
                continue
            if (
                index >= len(lines) - 8
                and "-- PostgreSQL database dump complete" in lines[max(0, index - 8):index]
                and re.fullmatch(r"\\unrestrict [A-Za-z0-9]+", line)
            ):
                continue
            normalized.append(line)
        return "\n".join(normalized)

    def public_schema_access(database):
        access = json.loads(database.sql(
            """SELECT json_build_array(
                 n.nspowner = 'pg_database_owner'::regrole,
                 pg_has_role(current_user, n.nspowner, 'USAGE'),
                 has_database_privilege(current_user, current_database(), 'CONNECT'),
                 has_schema_privilege(current_user, n.oid, 'USAGE'),
                 has_schema_privilege(current_user, n.oid, 'CREATE'))
               FROM pg_namespace n WHERE n.nspname = 'public';""",
            "Read-only public schema ownership and privileges",
        ))
        require(isinstance(access, list) and len(access) == 5 and all(access[1:]),
                "Database role lacks effective public schema ownership or required privileges.")
        return access[0]

    production_default = public_schema_access(production)
    recovery_default = public_schema_access(restore)
    print("Production and recovery roles have effective public schema ownership, CONNECT, USAGE, and CREATE.",
          flush=True)
    if production_default != recovery_default:
        default_side = "production" if production_default else "recovery"
        print(f"Public schema ownership differs: {default_side} uses pg_database_owner; the other uses an explicit owner.",
              flush=True)

    def extensions(database):
        rows = json.loads(database.sql(
            """SELECT coalesce(json_agg(json_build_array(n.nspname, e.extname, e.extversion)),
               '[]'::json) FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace;""",
            "Read-only extension inventory",
        ))
        return {("EXTENSION", schema_name, name): [version] for schema_name, name, version in rows}

    source_dump = schema(production)
    target_dump = schema(restore)
    source_extensions, target_extensions = extensions(production), extensions(restore)
    if source_extensions != target_extensions:
        report_schema_differences(source_extensions, target_extensions)
    if source_dump == target_dump:
        require(source_extensions == target_extensions, "Production and restored extension versions or schemas differ.")
        return
    source, target = normalize(source_dump), normalize(target_dump)
    if source == target:
        require(source_extensions == target_extensions, "Production and restored extension versions or schemas differ.")
        print("Schema dumps differ only in PostgreSQL version or session-marker metadata.", flush=True)
        return

    if source != target and production_default != recovery_default:
        # PostgreSQL emits this comment-only public schema entry for non-default ownership.
        no_op = (
            r"(?m)^--\n-- Name: public; Type: SCHEMA; Schema: -; Owner: [^\n]*\n"
            r"--\n\n-- \*not\* creating schema, since initdb creates it\n\n+"
        )
        if production_default:
            candidate, removed = re.subn(no_op, "", target)
            mismatch_resolved = removed == 1 and source == candidate
        else:
            candidate, removed = re.subn(no_op, "", source)
            mismatch_resolved = removed == 1 and candidate == target
        if mismatch_resolved:
            require(source_extensions == target_extensions, "Production and restored extension versions or schemas differ.")
            print("Only the PostgreSQL-generated public schema no-op entry differs; structural definitions match.",
                  flush=True)
            return

    source_objects, target_objects = schema_dump_parts(source), schema_dump_parts(target)
    report_schema_differences(source_objects, target_objects)
    if source_objects == target_objects:
        print("Object definitions match by name; dump ordering or header text differs. Review required.", flush=True)
    raise ReleaseError("Production and restored schema definitions differ.")


def backup(production):
    recipient = backup_recipient(os.environ.get("BACKUP_AGE_RECIPIENT", ""))
    restore = restore_database(production)
    restore.check_identity(allow_newer=True)
    require(restore.sql(
        """SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
           WHERE n.nspname='public' AND c.relkind IN ('r','p','S','v','m','f');""",
        "Restore target emptiness check",
    ) == "0", "Restore target is not empty.")

    production.check_identity()
    production.check_history()
    production.check_quiet()
    writes = production.writes()
    fingerprint = production.fingerprint()
    time.sleep(5)
    production.check_quiet()
    require(production.writes() == writes, "Production writes are still occurring.")

    encrypted = archive_path()
    encrypted.parent.mkdir(mode=0o700, exist_ok=False)
    with tempfile.TemporaryDirectory(prefix="commerce-private-", dir=os.environ["RUNNER_TEMP"]) as folder:
        dump = Path(folder) / "commerce.dump"
        production.client("pg_dump", [
            "-w", "--format=custom", "--no-owner", "--no-privileges",
            "--lock-wait-timeout=5s", "--file", str(dump),
        ], "Production dump", timeout=720)
        production.check_quiet()
        require(production.writes() == writes and production.fingerprint() == fingerprint,
                "Production data changed during backup.")
        # Rehearse from the exact encrypted archive retained by the workflow.
        # Only the operator's key remains usable after the temporary folder is removed.
        rehearsal_key = Path(folder) / "rehearsal.agekey"
        command(["age-keygen", "-o", str(rehearsal_key)], "Restore rehearsal key generation")
        rehearsal_recipient = command(["age-keygen", "-y", str(rehearsal_key)], "Restore rehearsal recipient")
        command([
            "age", "--encrypt", "--recipient", recipient, "--recipient", rehearsal_recipient,
            "--output", str(encrypted), str(dump),
        ], "Backup encryption")
        dump.unlink()
        command([
            "age", "--decrypt", "--identity", str(rehearsal_key),
            "--output", str(dump), str(encrypted),
        ], "Encrypted backup readability check")
        restore.client("pg_restore", [
            "-w", "--list", str(dump),
        ], "Archive readability check", stdout=subprocess.DEVNULL)
        # Use PGDATABASE via the validated libpq environment and a fixed plain database name.
        restore.client("pg_restore", [
            "-w", "--exit-on-error", "--single-transaction", "--no-owner", "--no-privileges",
            "--dbname", RESTORE_DATABASE, str(dump),
        ], "Isolated restore", timeout=720)
        restore.check_history()
        require(restore.fingerprint() == fingerprint, "Restored data fingerprint differs from the backup source.")

    compare_restored_schema(production)

    run_id = os.environ["GITHUB_RUN_ID"]
    archive_hash = checksum(encrypted)
    receipt = receipt_value(production, fingerprint, writes, run_id)
    evidence = {
        "run_id": run_id,
        "sha": os.environ["GITHUB_SHA"],
        "verified_at": int(time.time()),
        "archive_sha256": archive_hash,
        "receipt": receipt,
        "restore_verified": True,
        "restore_host": restore.host,
        "restore_database": restore.database,
    }
    encrypted.with_name("verified-backup.json").write_text(json.dumps(evidence), encoding="utf-8")
    with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as output:
        output.write(f"receipt={receipt}\n")
        output.write(f"archive_sha256={archive_hash}\n")
    print("Production identity and PostgreSQL 18 verified. Backup restored and checked on the isolated database.")


def prior_backup(run_id, production):
    require(re.fullmatch(r"[1-9][0-9]{0,19}", run_id), "Invalid backup run ID.")
    api = os.environ["GITHUB_API_URL"]
    repository = os.environ["GITHUB_REPOSITORY"]

    def lookup(endpoint):
        request = Request(f"{api}/repos/{repository}/actions/{endpoint}", headers={
            "Authorization": "Bearer " + os.environ["BACKUP_REVIEW_TOKEN"],
            "Accept": "application/vnd.github+json",
        })
        with urlopen(request, timeout=15) as response:
            return json.load(response)

    run = lookup(f"runs/{run_id}")
    sha = os.environ["GITHUB_SHA"]
    require(
        str(run.get("id")) == run_id and run.get("head_sha") == sha
        and run.get("head_branch") == "storefront-production-release"
        and run.get("path") == ".github/workflows/production-commerce.yml"
        and run.get("event") == "workflow_dispatch" and run.get("run_attempt") == 1
        and run.get("conclusion") == "success"
        and run.get("head_repository", {}).get("full_name") == repository,
        "Prior backup must be a successful first-attempt release-branch run of this exact SHA.",
    )
    jobs = lookup(f"runs/{run_id}/attempts/1/jobs")["jobs"]
    require(any(job["name"] == "backup" and job["conclusion"] == "success" for job in jobs)
            and any(job["name"] == "migrate" and job["conclusion"] == "skipped" for job in jobs),
            "Prior run did not complete backup-only verification.")
    evidence_path = archive_path().with_name("verified-backup.json")
    require(evidence_path.is_file(), "Prior backup lacks retained restore verification evidence.")
    evidence = json.loads(evidence_path.read_text(encoding="utf-8"))
    created = datetime.fromisoformat(run["created_at"]).astimezone(timezone.utc).timestamp()
    updated = datetime.fromisoformat(run["updated_at"]).astimezone(timezone.utc).timestamp()
    now = time.time()
    verified = evidence.get("verified_at")
    recovery_host = evidence.get("restore_host", "")
    require(evidence.get("run_id") == run_id and evidence.get("sha") == sha
            and evidence.get("restore_verified") is True and type(verified) is int
            and evidence.get("restore_database") == RESTORE_DATABASE
            and re.fullmatch(NEON_HOST, recovery_host) and "-pooler." not in recovery_host
            and recovery_host != production.host and production.database != RESTORE_DATABASE
            and 0 <= now - created <= 3600 and int(created) <= verified <= int(updated)
            and 0 <= now - verified <= 3600,
            "Prior backup evidence is stale or does not match the approved run.")
    return evidence.get("archive_sha256", ""), evidence.get("receipt", "")


def migrate(production):
    prior_run = os.environ.get("PRIOR_BACKUP_RUN_ID", "")
    if prior_run:
        expected_hash, receipt = prior_backup(prior_run, production)
    else:
        expected_hash = os.environ.get("VERIFIED_ARCHIVE_SHA256", "")
        receipt = os.environ.get("VERIFIED_RECEIPT", "")
    require(re.fullmatch(DIGEST, expected_hash) and re.fullmatch(DIGEST, receipt), "Missing verified backup receipt.")
    require(archive_path().is_file() and checksum(archive_path()) == expected_hash, "Encrypted backup is missing or its digest differs.")

    production.check_identity()
    production.check_history()
    production.check_quiet()
    require(receipt_value(production, production.fingerprint(), production.writes(),
                          prior_run or os.environ["GITHUB_RUN_ID"]) == receipt,
            "Production state changed after the backup. Do not migrate.")
    require(production.sql(
        """SELECT count(*) FROM pg_locks l JOIN pg_class c ON c.oid=l.relation
           JOIN pg_namespace n ON n.oid=c.relnamespace
           WHERE l.database=(SELECT oid FROM pg_database WHERE datname=current_database())
           AND n.nspname='public' AND c.relname IN ('Admin','Order')
           AND l.pid IS DISTINCT FROM pg_backend_pid();""",
        "Migration lock check",
    ) == "0", "Migration tables still have lock holders.")

    previous = production.get_timeout_overrides()
    changed = []
    try:
        for name, value in (("lock_timeout", "3s"), ("statement_timeout", "60s")):
            production.set_timeout(name, value)
            changed.append(name)
        require(production.sql(
            "SELECT current_setting('lock_timeout') || '|' || current_setting('statement_timeout');",
            "Migration timeout verification",
        ) == "3s|1min", "Migration timeouts are not effective.")
        require(production.sql(
            """SELECT count(*) FROM pg_trigger WHERE tgrelid=to_regclass('public."Variant"')
               AND tgname IN ('block_variant_delete_during_rollout','block_variant_truncate_during_rollout')
               AND tgenabled IN ('O','A');""", "Variant guard verification",
        ) == "2", "Both variant guards must be enabled.")
        schema = "prisma/schema.prisma"
        production.prisma(["migrate", "deploy", "--schema", schema], "Prisma migration")
        production.check_history(upgraded=True)
        print("Prisma migration and upgraded history verified. Checking the live schema.", flush=True)
        production.prisma(
            ["migrate", "diff", "--from-schema-datasource", schema, "--to-schema-datamodel", schema, "--exit-code"],
            "Prisma schema verification",
        )
    finally:
        restore_failed = False
        for name in reversed(changed):
            try:
                production.set_timeout(name, previous.get(name))
            except (ReleaseError, subprocess.TimeoutExpired):
                restore_failed = True
        require(not restore_failed, "Could not restore migration-role timeout settings. Keep maintenance active.")
    print("Admin Web Push migration and schema verified. The existing variant guard is enabled.")


def main():
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    phase = sys.argv[1] if len(sys.argv) == 2 else ""
    require(phase in {"backup", "migrate"}, "Select a known workflow phase.")
    check_release(migration=phase == "migrate")
    production = Database("PRODUCTION_DATABASE_URL",
                          os.environ.get("PRODUCTION_DB_HOST", ""), os.environ.get("PRODUCTION_DB_NAME", ""))
    (backup if phase == "backup" else migrate)(production)


if __name__ == "__main__":
    try:
        main()
    except ReleaseError as error:
        print(f"Release stopped: {error}", file=sys.stderr)
        sys.exit(1)
    except Exception:
        # External tools, URL parsing and subprocess exceptions can carry sensitive details.
        print("Release stopped by an unexpected error. Keep maintenance active; do not retry a migration blindly.",
              file=sys.stderr)
        sys.exit(1)
