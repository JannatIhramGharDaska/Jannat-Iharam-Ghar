const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const { test } = require('node:test');

process.env.DATABASE_URL = 'postgresql://fixture:fixture@127.0.0.1:1/fixture';
process.env.DIRECT_URL = process.env.DATABASE_URL;
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'CommonJS', moduleResolution: 'Node' } });
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (name, ...args) {
  return resolveFilename.call(this, name.startsWith('@/') ? path.resolve(__dirname, '..', name.slice(2)) : name, ...args);
};

const { priceCheckout } = require('../lib/checkout-pricing.ts');
const { promotionInput } = require('../lib/promotion-input.ts');
const { variantInput } = require('../lib/variant-input.ts');
const { availableStock } = require('../lib/variant.ts');
const { prisma } = require('../lib/prisma.ts');
const auth = require('../lib/auth.ts');
const productRoute = require('../app/api/products/[id]/route.ts');
const ordersRoute = require('../app/api/orders/route.ts');
const promotionsRoute = require('../app/api/admin/promotions/route.ts');
const quoteRoute = require('../app/api/checkout/quote/route.ts');
const { saleCatalog } = require('../lib/sale-catalog.ts');

const first = { id: 'a', categoryId: 'ihram', name: 'Ihram', price: 1200, salePrice: null, stock: 20, stockMode: 'STANDARD', variants: [] };
const cheap = { ...first, id: 'b', name: 'Belt', price: 300 };
const variant = { id: 'v1', name: 'Large', price: 1500, salePrice: 1300, stock: 4, independentStock: true, active: true, sizeMl: null };
const variantProduct = { ...first, stock: 0, variants: [variant, { ...variant, id: 'v2', name: 'Small' }] };
const line = (productId, quantity, variantId) => ({ productId, quantity, variantId });
const offer = (overrides = {}) => ({
  id: 'quantity', kind: 'QUANTITY', name: 'Bulk discount', message: '', type: 'PERCENT', value: 10,
  active: true, startsAt: null, endsAt: null, productIds: [], categoryIds: [], allowOffers: false, allowCoupons: false,
  settings: { minimum: 2, reward: 1, maxApplications: 1, mixVariants: true }, ...overrides,
});
const campaign = (overrides = {}) => ({
  ...offer(), id: 'sale', kind: 'SALE', name: 'Eid Sale', productIds: ['a'],
  settings: { overrides: {}, homepage: true, order: 0 }, ...overrides,
});
const coupon = { id: 'coupon', code: 'SAVE', type: 'FIXED', value: 200, minSubtotal: 0, usedCount: 0, maxUses: 2, active: true, expiresAt: null };

function db(products = [first, cheap], promotions = []) {
  return {
    product: { findMany: async ({ where }) => products.filter((product) => where.id.in.includes(product.id)) },
    promotion: { findMany: async ({ where }) => {
      const now = where.AND[0].OR[1].startsAt.lte;
      return promotions.filter((promotion) => promotion.active && (!promotion.startsAt || promotion.startsAt <= now) && (!promotion.endsAt || promotion.endsAt > now));
    } },
    coupon: { findUnique: async () => coupon },
  };
}

test('products without variants and independent variant stock, identity and legacy name', async () => {
  const plain = await priceCheckout(db(), [line('a', 1)], '', true);
  assert.equal(plain.summary.total, 1470);
  const variantDb = db([variantProduct]);
  const result = await priceCheckout(variantDb, [line('a', 2, 'v1'), { ...line('a', 2), variant: 'Large' }], '', false);
  assert.equal(result.stock.get('variant:v1').quantity, 4);
  assert.equal(result.items[1].variantId, 'v1');
  assert.equal(result.items[0].price, 1300);
  assert.equal(result.summary.saleDiscount, 800);
  await assert.rejects(priceCheckout(variantDb, [line('a', 3, 'v1'), line('a', 2, 'v1')], '', false), /Insufficient stock/);
  await assert.rejects(priceCheckout(variantDb, [line('a', 1, 'invalid')], '', false), /available variant/);
  const archivedDb = db([{ ...first, variants: [{ ...variant, active: false }] }]);
  await assert.rejects(priceCheckout(archivedDb, [line('a', 1)], '', false), /available variant/);
  assert.equal(availableStock({ stock: 16, stockMode: 'ML' }, { ...variant, independentStock: false, sizeMl: 5 }), 3);
});

test('quantity offer variants, progress, caps and lowest-priced reward', async () => {
  const free = offer({ type: 'FREE' });
  const two = await priceCheckout(db([first, cheap], [free]), [line('a', 1), line('b', 1)], '', false);
  assert.equal(two.summary.progress[0].additional, 1);
  const three = await priceCheckout(db([first, cheap], [free]), [line('a', 2), line('b', 1)], '', false);
  assert.equal(three.summary.quantityDiscount, 300);
  const half = await priceCheckout(db([first, cheap], [offer({ type: 'GET_PERCENT', value: 50 })]), [line('a', 3), line('b', 3)], '', false);
  assert.equal(half.summary.quantityDiscount, 150);
  const mixed = [line('a', 1, 'v1'), line('a', 1, 'v2')];
  assert.equal((await priceCheckout(db([variantProduct], [offer()]), mixed, '', false)).summary.quantityDiscount, 260);
  assert.equal((await priceCheckout(db([variantProduct], [offer({ settings: { ...offer().settings, mixVariants: false } })]), mixed, '', false)).summary.progress[0].additional, 1);
  const fixed = await priceCheckout(db([cheap], [offer({ type: 'FIXED', value: 2000 })]), [line('b', 2)], '', false);
  assert.equal(fixed.summary.total, 200);
});

test('promotion stacking and coupon totals are server calculated', async () => {
  const sale = campaign({ value: 25 });
  const priced = await priceCheckout(db([first], [offer(), sale]), [line('a', 2)], '', false);
  assert.equal(priced.summary.saleDiscount, 600);
  assert.equal(priced.summary.quantityDiscount, 0);
  await assert.rejects(priceCheckout(db([first], [offer(), sale]), [line('a', 2)], 'SAVE', false), /cannot be combined/);
  const compatible = [{ ...sale, allowOffers: true, allowCoupons: true }, offer({ allowOffers: true, allowCoupons: true })];
  const result = await priceCheckout(db([first], compatible), [{ ...line('a', 2), price: 0 }], 'SAVE', true);
  assert.equal(result.summary.originalSubtotal, 2400);
  assert.equal(result.summary.quantityDiscount, 180);
  assert.equal(result.summary.savings, 980);
  assert.equal(result.summary.total, 1690);
});

test('Pakistan schedule parsing, expiration, overlap and homepage visibility', async () => {
  const parsed = promotionInput({
    ...campaign(), startsAt: '2026-11-30T08:30', endsAt: '2026-11-30T09:00',
    settings: { ...campaign().settings, order: 2 },
  });
  assert.equal(parsed.startsAt.toISOString(), '2026-11-30T03:30:00.000Z');
  assert.throws(() => promotionInput({ ...parsed, startsAt: '2026-02-30T08:30' }), /valid Pakistan date/);
  const ended = campaign({ id: 'expired', value: 90, endsAt: new Date(1) });
  const future = campaign({ id: 'future', value: 90, startsAt: new Date('2999-01-01') });
  const disabled = campaign({ id: 'disabled', value: 90, active: false });
  const hidden = campaign({ id: 'hidden', value: 15, settings: { overrides: {}, homepage: false, order: 0 } });
  const visible = campaign({ id: 'visible', value: 10 });
  const database = db([first], [ended, future, disabled, hidden, visible]);
  const result = await priceCheckout(database, [line('a', 1)], '', false);
  assert.equal(result.items[0].price, 1020);
  prisma.product.findMany = async () => [{ ...first, images: '[]', sku: 'ABC', category: { name: 'Ihram' } }];
  assert.deepEqual((await saleCatalog(undefined, 1, database.promotion.findMany({
    where: { AND: [{ OR: [{}, { startsAt: { lte: new Date() } }] }] },
  }))).map((entry) => entry.offer.id), ['visible']);
  assert.deepEqual(await saleCatalog('expired', 1, Promise.resolve([visible])), []);
});

test('variant update API retains ID, saves independent fields and archives removed rows', async () => {
  assert.throws(() => variantInput({ name: 'Test', stock: -1 }, 'STANDARD'), /non-negative/);
  prisma.product.findUnique = async () => variantProduct;
  auth.isAdmin = async () => false;
  const params = { params: Promise.resolve({ id: 'a' }) };
  const request = (payload) => new Request('http://localhost/api/products/a', { method: 'PATCH', body: JSON.stringify(payload) });
  assert.equal((await productRoute.PATCH(request({}), params)).status, 401);
  assert.equal((await promotionsRoute.POST(request({}))).status, 401);
  auth.isAdmin = async () => true;

  const rows = [...variantProduct.variants.map((entry) => ({ ...entry }))];
  prisma.$transaction = async (run) => run({
    product: { update: async () => {}, findUniqueOrThrow: async () => ({ ...first, variants: rows }) },
    variant: {
      updateMany: async ({ where, data }) => {
        const selected = where.id.notIn ? rows.filter((entry) => !where.id.notIn.includes(entry.id)) : rows.filter((entry) => entry.id === where.id && (where.stock === undefined || where.stock === entry.stock));
        for (const row of selected) Object.assign(row, data);
        return { count: selected.length };
      },
      create: async ({ data }) => rows.push({ ...data, id: 'new-variant' }),
    },
  });
  const saved = await productRoute.PATCH(request({ variants: [
    { ...variant, price: 1600, salePrice: 1400, color: 'White', size: 'L', stock: 5, previousStock: 4, images: ['https://example.com/i.jpg'] },
    { name: 'Medium', price: 1000, stock: 3 },
  ] }), params);
  assert.equal(saved.status, 200);
  const updated = (await saved.json()).product.variants;
  assert.equal(updated.find((entry) => entry.id === 'v1').stock, 5);
  assert.equal(updated.find((entry) => entry.id === 'v1').salePrice, 1400);
  assert.equal(updated.find((entry) => entry.id === 'v2').active, false);
  assert.equal(updated.find((entry) => entry.id === 'new-variant').independentStock, true);
});

test('checkout quote matches stored totals and guarded reservation allows only one concurrent order in fixture', async () => {
  const product = { ...first, stock: 1 };
  const fixture = db([product]);
  const stored = [];
  const transaction = {
    ...fixture,
    product: {
      findMany: async () => [{ ...product }],
      updateMany: async ({ where, data }) => {
        assert.equal(where.isArchived, false);
        if (product.stock < where.stock.gte) return { count: 0 };
        product.stock -= data.stock.decrement;
        return { count: 1 };
      },
    },
    order: { create: async ({ data }) => {
      stored.push(data);
      return { ...data, items: data.items.create.map((item) => ({ ...item, product })) };
    } },
  };
  prisma.product.findMany = fixture.product.findMany;
  prisma.promotion.findMany = fixture.promotion.findMany;
  prisma.$transaction = async (run, options) => {
    assert.equal(options.isolationLevel, 'Serializable');
    return run(transaction);
  };
  const items = [line('a', 1)];
  const request = (payload) => new Request('http://localhost/fixture', { method: 'POST', body: JSON.stringify(payload) });
  const quote = await (await quoteRoute.POST(request({ items, cod: true }))).json();
  const details = { customerName: 'Fixture', customerPhone: '03000000000', city: 'Lahore', deliveryAddress: 'Fixture', items };
  assert.equal((await ordersRoute.POST(request({ ...details, expectedTotal: 1 }))).status, 400);
  assert.equal(product.stock, 1);
  const results = await Promise.all([1, 2].map(() => ordersRoute.POST(request({ ...details, expectedTotal: quote.total }))));
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 400]);
  assert.equal(stored[0].pricingBreakdown.total, quote.total);
  assert.equal(stored[0].total, 1470);
  assert.equal(product.stock, 0);
});
