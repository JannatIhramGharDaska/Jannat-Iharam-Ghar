const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { test } = require('node:test');
const Module = require('node:module');
const path = require('node:path');

process.env.DATABASE_URL = 'postgresql://fixture:fixture@127.0.0.1:1/fixture';
process.env.DIRECT_URL = process.env.DATABASE_URL;
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'CommonJS', moduleResolution: 'Node' } });
const resolve = Module._resolveFilename;
Module._resolveFilename = function (name, ...args) {
  return resolve.call(this, name.startsWith('@/') ? path.resolve(__dirname, '..', name.slice(2)) : name, ...args);
};

const { prisma } = require('../lib/prisma.ts');
const auth = require('../lib/auth.ts');
const invites = require('../app/api/reviews/invite/route.ts');
const reviews = require('../app/api/reviews/submit/route.ts');
const { isReviewRequestSameOrigin, reviewDeadline } = require('../lib/review-invite.ts');
const { orderWhatsAppLink } = require('../lib/order-whatsapp.ts');

const hash = (token) => createHash('sha256').update(token).digest('hex');
const origin = 'http://localhost:3108';
const jsonRequest = (path, data, requestOrigin = origin) => new Request(origin + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: requestOrigin }, body: JSON.stringify(data),
});
const inviteRequest = (requestOrigin) => jsonRequest('/api/reviews/invite', { orderItemId: 'fixture-item' }, requestOrigin);
const verifyToken = (token) => reviews.GET(new Request(`${origin}/api/reviews/submit?token=${token}`));
const submitToken = (token) => reviews.POST(jsonRequest('/api/reviews/submit', { token, rating: 5, comment: 'Great fixture product.' }));

test('Next dev loopback origins match the browser host while cross-origin requests stay blocked', () => {
  const previous = process.env.NODE_ENV;
  const request = (requestOrigin, host = '127.0.0.1:3108') => new Request('http://localhost:3108/api/reviews/invite', {
    headers: { Origin: requestOrigin, Host: host },
  });
  try {
    process.env.NODE_ENV = 'development';
    assert.equal(isReviewRequestSameOrigin(request('http://127.0.0.1:3108')), true);
    assert.equal(isReviewRequestSameOrigin(request('http://localhost:3108')), false);
    assert.equal(isReviewRequestSameOrigin(request('https://127.0.0.1:3108')), false);
    assert.equal(isReviewRequestSameOrigin(request('http://127.0.0.1:3109')), false);
    assert.equal(isReviewRequestSameOrigin(request('http://unrelated.example', 'unrelated.example')), false);
    process.env.NODE_ENV = 'production';
    assert.equal(isReviewRequestSameOrigin(request('http://127.0.0.1:3108')), false);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test('review invites use the production URL and remain delivered-only, expiring, hashed, and single-use', async () => {
  const item = {
    id: 'fixture-item', productId: 'fixture-product', orderId: 'fixture-order',
    order: { status: 'Pending', createdAt: new Date(), customerName: 'Amina' }, product: { name: 'Fixture Abaya' }, review: null,
  };
  let invite;
  let rotateWhileSubmitting = false;
  prisma.orderItem.findUnique = async () => item;
  prisma.reviewInvite.upsert = async ({ create, update }) => {
    invite = invite ? { ...invite, ...update, generationCount: invite.generationCount + 1 } : { id: 'invite', usedAt: null, ...create };
    return invite;
  };
  prisma.reviewInvite.findUnique = async ({ where }) => where.tokenHash === invite?.tokenHash ? { ...invite, orderItem: item } : null;
  prisma.$transaction = async (run) => run({
    reviewInvite: { updateMany: async ({ where, data }) => {
      if (rotateWhileSubmitting) invite = { ...invite, tokenHash: hash('replacement') };
      if (where.tokenHash !== invite.tokenHash || invite.usedAt) return { count: 0 };
      invite.usedAt = data.usedAt;
      return { count: 1 };
    } },
    order: { findUnique: async () => item.order },
    review: { create: async ({ data }) => { item.review = { id: 'review', ...data }; } },
  });

  auth.isAdmin = async () => false;
  assert.equal((await invites.POST(inviteRequest())).status, 401);
  auth.isAdmin = async () => true;
  assert.equal((await invites.POST(inviteRequest('https://unrelated.example'))).status, 403);
  assert.equal((await invites.POST(inviteRequest())).status, 400);
  item.order.status = 'Delivered';
  const recent = item.order.createdAt;
  item.order.createdAt = new Date(Date.now() - 16 * 24 * 60 * 60 * 1000);
  assert.match((await (await invites.POST(inviteRequest())).json()).error, /period expired/);
  item.order.createdAt = recent;

  async function generate() {
    const response = await invites.POST(inviteRequest());
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { reviewUrl, expiresAt } = await response.json();
    const url = new URL(reviewUrl);
    assert.equal(url.origin, 'https://jannatihramghar.com');
    assert.match(url.pathname, /^\/review\/[a-f0-9]{64}$/);
    const token = url.pathname.split('/').at(-1);
    assert.equal(invite.tokenHash, hash(token));
    assert.equal(Date.parse(expiresAt), reviewDeadline(recent));
    return { token, reviewUrl };
  }

  const first = await generate();
  assert.equal((await verifyToken(first.token)).status, 200);
  const second = await generate();
  assert.equal((await verifyToken(first.token)).status, 404);
  assert.equal(invite.generationCount, 2);
  const draft = `Edited review request & thanks!\n\n${second.reviewUrl}`;
  const whatsapp = new URL(orderWhatsAppLink('0300-0000000', draft));
  assert.equal(whatsapp.pathname, '/923000000000');
  assert.equal(whatsapp.searchParams.get('text'), draft);

  rotateWhileSubmitting = true;
  assert.equal((await submitToken(second.token)).status, 400);
  assert.equal(invite.usedAt, null);
  assert.equal(item.review, null);
  rotateWhileSubmitting = false;

  const third = await generate();
  assert.equal((await submitToken(third.token)).status, 201);
  assert.equal(item.review.status, 'Pending');
  assert.equal((await verifyToken(third.token)).status, 400);
  assert.equal((await submitToken(third.token)).status, 400);
  assert.equal((await invites.POST(inviteRequest())).status, 400);
});
