const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const migrationDir = path.join(root, 'prisma', 'migrations');
const coupon = '20261112000000_discount_coupons';
const recovered = '20261112115850_add_coupon';
const expectedCoupon = {
  [coupon]: '8a5e32351270e418158c073dc02e9735cf0cbdc3d50d1ea1002c83b8629e08cf',
  [recovered]: 'eecb7d5ab0a11ddbfb91a75797097fab8358247297e219516de5593044f4cc49',
};

function run(command, args, env, input) {
  const result = spawnSync(command, args, { cwd: root, env, input, encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error(`${path.basename(command)} ${args.slice(0, 2).join(' ')} failed (exit ${result.status}).`);
  }
  return result.stdout.trim();
}

function initialize() {
  const admin = new URL(process.env.COMMERCE_LOCAL_ADMIN_URL ?? '');
  assert.ok(['postgres:', 'postgresql:'].includes(admin.protocol));
  assert.equal(admin.hostname, '127.0.0.1', 'Use a disposable local PostgreSQL server.');
  assert.equal(admin.pathname, '/postgres');
  assert.ok(admin.port && admin.username && !admin.search && !admin.hash);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG/i.test(key)));
  const localDatabase = `commerce_fresh_${randomUUID().replaceAll('-', '')}`;
  const psql = process.env.COMMERCE_PSQL ?? 'psql';
  const psqlEnv = {
    ...env, PGHOST: admin.hostname, PGPORT: admin.port, PGUSER: decodeURIComponent(admin.username),
    PGPASSWORD: decodeURIComponent(admin.password), PGSSLMODE: 'disable', PGCONNECT_TIMEOUT: '5',
  };
  const sql = (database, statement) => run(
    psql, ['-X', '-w', '-qAt', '-v', 'ON_ERROR_STOP=1'], { ...psqlEnv, PGDATABASE: database }, statement,
  );
  assert.equal(sql('postgres', 'SELECT inet_server_addr(), current_database();'), '127.0.0.1|postgres');

  const names = fs.readdirSync(migrationDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const files = new Map(names.map((name) => [
    name, fs.readFileSync(path.join(migrationDir, name, 'migration.sql'), 'utf8').replaceAll('\r\n', '\n'),
  ]));
  const checksums = Object.fromEntries([...files].map(([name, file]) => [
    name, createHash('sha256').update(file).digest('hex'),
  ]));
  for (const [name, digest] of Object.entries(expectedCoupon)) {
    assert.equal(checksums[name], digest, `Unexpected historical checksum for ${name}.`);
  }
  assert.equal(names[names.indexOf(recovered) - 1], coupon, 'Coupon migrations must be adjacent.');

  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'commerce-fresh-prisma-'));
  try {
    const schema = path.join(workspace, 'schema.prisma');
    const staged = path.join(workspace, 'migrations');
    fs.copyFileSync(path.join(root, 'prisma', 'schema.prisma'), schema);
    fs.mkdirSync(staged);
    fs.copyFileSync(path.join(migrationDir, 'migration_lock.toml'), path.join(staged, 'migration_lock.toml'));

    sql('postgres', `CREATE DATABASE "${localDatabase}" TEMPLATE template0;`);
    console.log(`Created disposable database ${localDatabase}.`);
    admin.pathname = '/' + localDatabase;
    const prismaEnv = { ...env, DATABASE_URL: admin.href, DIRECT_URL: admin.href };
    const prisma = (...args) => run(process.execPath, [
      path.join(root, 'node_modules', 'prisma', 'build', 'index.js'), ...args,
    ], prismaEnv);
    const stage = (subset) => {
      for (const name of subset) {
        const directory = path.join(staged, name);
        fs.mkdirSync(directory);
        fs.writeFileSync(path.join(directory, 'migration.sql'), files.get(name));
      }
    };

    stage(names.filter((name) => name < recovered));
    prisma('migrate', 'deploy', '--schema', schema);

    // Both historical files create these objects. Remove the first copy only in
    // the empty database created above so Prisma actually executes both files.
    prisma('db', 'execute', '--schema', schema, '--file', path.join(__dirname, 'replay-coupon-on-empty-schema.sql'));

    stage(names.filter((name) => name >= recovered));
    prisma('migrate', 'deploy', '--schema', schema);
    prisma('migrate', 'status', '--schema', schema);
    prisma('migrate', 'diff', '--from-schema-datasource', schema, '--to-schema-datamodel', schema, '--exit-code');
    const ledger = JSON.parse(sql(localDatabase, `
      SELECT json_agg(json_build_array(migration_name, checksum,
        finished_at IS NOT NULL AND rolled_back_at IS NULL) ORDER BY migration_name)
      FROM public."_prisma_migrations";
    `));
    assert.deepEqual(ledger, names.map((name) => [name, checksums[name], true]));
    console.log('Fresh schema and every completed migration checksum verified.');
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}

try {
  initialize();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
