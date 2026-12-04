// Use a fresh loopback database named jig_push_fixture with the project schema and push migration applied.
const assert = require('node:assert/strict');
const { createECDH, randomBytes, randomUUID } = require('node:crypto');
const path = require('node:path');
const Module = require('node:module');
const { test } = require('node:test');

for (const key of ['DATABASE_URL', 'DIRECT_URL']) {
  const url = new URL(process.env[key]);
  assert.equal(url.protocol, 'postgresql:');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/jig_push_fixture');
  assert.equal(url.search, '');
}
process.env.JWT_SECRET = randomBytes(32).toString('hex');
const vapid = createECDH('prime256v1');
vapid.generateKeys();
Object.assign(process.env, {
  WEB_PUSH_VAPID_PUBLIC_KEY: vapid.getPublicKey().toString('base64url'),
  WEB_PUSH_VAPID_PRIVATE_KEY: vapid.getPrivateKey().toString('base64url'),
  WEB_PUSH_VAPID_SUBJECT: 'mailto:fixture@example.com',
});

require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'CommonJS', moduleResolution: 'Node' } });
const resolve = Module._resolveFilename;
Module._resolveFilename = function (name, ...args) {
  return resolve.call(this, name.startsWith('@/') ? path.join(__dirname, '..', name.slice(2)) : name, ...args);
};
const callbacks = [];
let cookie;
const load = Module._load;
Module._load = function (name, ...args) {
  if (name === 'next/headers') return { cookies: async () => ({ get: () => cookie && { value: cookie } }) };
  const resolved = load.call(this, name, ...args);
  if (name === 'next/server') return { ...resolved, after: (callback) => callbacks.push(callback) };
  return resolved;
};
const { prisma } = require('../lib/prisma.ts');
const { createAdminToken } = require('../lib/auth.ts');
const { pushEndpoint, recoverOrderPush } = require('../lib/admin-push.ts');
const { adminReturnPath } = require('../lib/admin-return-path.ts');
const notifications = require('../app/api/admin/notifications/route.ts');
const checkout = require('../app/api/orders/route.ts');
const orders = require('../app/api/orders/[id]/route.ts');

function device(suffix) {
  const key = createECDH('prime256v1');
  key.generateKeys();
  return {
    endpoint: 'https://web.push.apple.com/fixture-' + suffix,
    keys: { p256dh: key.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
  };
}

function settings(action, data, origin = 'http://localhost') {
  return notifications.POST(new Request('http://localhost/api/admin/notifications', {
    method: 'POST',
    headers: { origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...data }),
  }));
}

test('admin devices, committed orders, retries and recovery on isolated PostgreSQL', async () => {
  const originalFetch = global.fetch;
  const accepted = [];
  const providerStatuses = new Map();
  global.fetch = async (url, options) => {
    assert.ok(url.startsWith('https://web.push.apple.com/fixture-'));
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    const headers = new Headers(options.headers);
    assert.match(headers.get('authorization'), /^vapid /i);
    assert.equal(headers.get('content-encoding'), 'aes128gcm');
    assert.ok(options.body instanceof Uint8Array);
    const status = providerStatuses.get(url) ?? 201;
    if (status instanceof Error) throw status;
    if (status === 201) accepted.push(url);
    return new Response(null, { status });
  };

  try {
    const owner = await prisma.admin.create({ data: { username: 'owner', password: 'fixture' } });
    const other = await prisma.admin.create({ data: { username: 'other', password: 'fixture' } });
    const primary = device('primary');
    const temporary = device('temporary');
    const expired = device('expired');
    const missing = device('missing');
    const recovering = device('recovering');
    assert.equal((await settings('enable', { subscription: primary })).status, 401);
    cookie = createAdminToken(owner.username, owner.id);
    assert.equal((await settings('enable', { subscription: primary }, 'https://untrusted.example')).status, 403);
    assert.equal((await settings('enable', { subscription: { ...primary, endpoint: 'https://127.0.0.1/test' } })).status, 400);
    for (const subscription of [primary, temporary, expired, missing, recovering]) {
      assert.equal((await settings('enable', { subscription })).status, 200);
    }
    const config = await (await notifications.GET()).json();
    assert.deepEqual(config, { publicKey: process.env.WEB_PUSH_VAPID_PUBLIC_KEY });
    const testResponse = await settings('test', { endpoint: primary.endpoint });
    assert.equal(testResponse.status, 200);
    assert.deepEqual(accepted, [primary.endpoint]);

    cookie = createAdminToken(other.username, other.id);
    assert.equal((await settings('enable', { subscription: primary })).status, 409);
    assert.equal((await settings('test', { endpoint: primary.endpoint })).status, 409);
    const revoked = device('revoked');
    assert.equal((await settings('enable', { subscription: revoked })).status, 200);
    await prisma.admin.delete({ where: { id: other.id } });
    assert.equal((await notifications.GET()).status, 401);
    assert.equal(await prisma.adminPushSubscription.count({ where: { endpoint: revoked.endpoint } }), 0);

    cookie = createAdminToken(owner.username, owner.id);
    assert.equal((await settings('disable', { endpoint: temporary.endpoint })).status, 200);
    assert.deepEqual(await (await settings('status', { endpoint: temporary.endpoint })).json(), { subscribed: false });
    providerStatuses.set(expired.endpoint, 410);
    providerStatuses.set(missing.endpoint, 404);
    providerStatuses.set(recovering.endpoint, new Error('Simulated network outage'));
    assert.equal((await settings('test', { endpoint: expired.endpoint })).status, 410);
    assert.equal(await prisma.adminPushSubscription.count({ where: { endpoint: expired.endpoint } }), 0);
    assert.equal((await settings('test', { endpoint: primary.endpoint })).status, 200);
    assert.equal((await settings('test', { endpoint: primary.endpoint })).status, 429);
    accepted.length = 0;

    const category = await prisma.category.create({ data: { name: 'Fixture', slug: 'fixture' } });
    const product = await prisma.product.create({
      data: { name: 'Fixture', sku: 'FIX', description: '', images: '[]', price: 1500, stock: 3, categoryId: category.id },
    });
    const attempt = randomUUID();
    function order(expectedTotal, idempotencyKey = attempt) {
      return checkout.POST(new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          customerName: 'Fixture Customer', customerPhone: '03000000000', deliveryAddress: 'Fixture Street', city: 'Fixture',
          items: [{ productId: product.id, quantity: 1 }], expectedTotal,
        }),
      }));
    }

    assert.equal((await order(1, randomUUID())).status, 400);
    assert.equal(callbacks.length, 0);
    assert.equal(await prisma.orderPushJob.count(), 0);
    const results = await Promise.all([order(), order()]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 201]);
    assert.equal(await prisma.order.count(), 1);
    assert.equal(await prisma.orderPushJob.count(), 1);
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock, 2);
    assert.equal(callbacks.length, 1);
    assert.deepEqual(accepted, []);
    await callbacks.shift()();
    assert.deepEqual(accepted, [primary.endpoint]);
    assert.equal(await prisma.adminPushSubscription.count({ where: { endpoint: missing.endpoint } }), 0);
    const [job] = await prisma.orderPushJob.findMany();
    assert.equal(job.finishedAt, null);

    await prisma.orderPushJob.update({ where: { orderId: job.orderId }, data: { leaseUntil: new Date(Date.now() - 1), nextAttempt: new Date(0) } });
    await prisma.orderPushDelivery.updateMany({ where: { finishedAt: null }, data: { nextAttempt: new Date(0) } });
    providerStatuses.delete(recovering.endpoint);
    await Promise.all([recoverOrderPush(), recoverOrderPush()]);
    assert.deepEqual(accepted, [primary.endpoint, recovering.endpoint]);
    assert.ok((await prisma.orderPushJob.findUniqueOrThrow({ where: { orderId: job.orderId } })).finishedAt);
    assert.equal((await order()).status, 200);
    assert.equal(callbacks.length, 0);

    const orderPath = '/admin/orders/' + job.orderId;
    assert.equal(adminReturnPath(orderPath), orderPath);
    assert.equal(adminReturnPath('//untrusted.example'), '/admin/dashboard');
    assert.equal(pushEndpoint('https://web.push.apple.com.untrusted.example/push'), null);
    const params = { params: Promise.resolve({ id: job.orderId }) };
    const details = new Request('http://localhost/api/orders/' + job.orderId);
    assert.equal((await orders.GET(details, params)).status, 200);
    await prisma.admin.delete({ where: { id: owner.id } });
    assert.equal((await orders.GET(details, params)).status, 401);
    assert.equal(await prisma.adminPushSubscription.count(), 0);
  } finally {
    global.fetch = originalFetch;
    await prisma.$disconnect();
  }
});
