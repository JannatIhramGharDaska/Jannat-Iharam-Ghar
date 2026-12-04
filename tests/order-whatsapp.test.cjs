const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const Module = require('node:module');

process.env.DATABASE_URL = 'postgresql://fixture:fixture@127.0.0.1:1/fixture';
process.env.DIRECT_URL = process.env.DATABASE_URL;
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'CommonJS', moduleResolution: 'Node' } });
const resolve = Module._resolveFilename;
Module._resolveFilename = function (name, ...args) {
  return resolve.call(this, name.startsWith('@/') ? path.resolve(__dirname, '..', name.slice(2)) : name, ...args);
};

const { formatOrderUpdate, formatReviewRequestDraft, formatReviewRequestMessage, isOrderUpdateAllowed, normalizePakistaniMobile, orderWhatsAppLink } = require('../lib/order-whatsapp.ts');
const { prisma } = require('../lib/prisma.ts');
const auth = require('../lib/auth.ts');
const orderRoute = require('../app/api/orders/[id]/route.ts');

const order = {
  id: 'fixture-order', orderNumber: 'JIG-FIXTURE', customerName: 'Amina & family', customerPhone: '0300-0000000',
  status: 'Shipped', paymentMethod: 'Cash on Delivery (COD)', subtotal: 2850, discount: 150, deliveryFee: 200, total: 2970,
  pricingBreakdown: { saleDiscount: 250, quantityDiscount: 150, couponDiscount: 0, codFee: 70 },
  shippingProvider: 'TCS', trackingNumber: 'A+B/12', adminNotes: 'Internal details',
  items: [
    { id: 'line-1', productId: 'abaya', variantId: 'black-large', variant: 'Night / Large', quantity: 2, price: 1250,
      product: { name: 'Abaya' }, variantDetails: { color: 'Night Black', size: 'L' } },
    { id: 'line-2', productId: 'ittar', variantId: null, variant: 'Small bottle', quantity: 1, price: 350,
      product: { name: 'Amber & Oud' }, variantDetails: { sizeMl: 3 } },
  ],
};

test('normalizes Pakistani customer mobile numbers and rejects invalid recipients', () => {
  for (const phone of ['0300-0000000', '3000000000', '+92 300 0000000', '0092-3000000000', '923000000000', '+92 (0) 300 0000000', '+92 0300 0000000', '(0300) 000-0000']) {
    assert.equal(normalizePakistaniMobile(phone), '+923000000000', phone);
  }
  for (const phone of ['', '0300000000', '030000000000', '+1 300 0000000', '+0300 0000000', '03000000000 ext 12', '03000000000/03000000000', '++923000000000']) {
    assert.equal(normalizePakistaniMobile(phone), null, phone);
    assert.equal(orderWhatsAppLink(phone, 'Hello'), null);
  }
  assert.equal(orderWhatsAppLink(order.customerPhone, '  '), null);
});

test('formats all six status templates and uses the actual saved status', () => {
  const cases = {
    Pending: 'Humein aap ka order mil gaya hai', Confirmed: 'Aap ka order confirm ho gaya hai', Processing: 'bhejne ke liye tayyar kar rahe hain',
    Shipped: 'bhej diya gaya hai aur raaste mein hai', Delivered: 'aap ka order pohanch gaya hai', Cancelled: 'Aap ka order cancel ho gaya hai',
  };
  for (const [status, line] of Object.entries(cases)) {
    const message = formatOrderUpdate({ ...order, status });
    assert.ok(message.includes(line), status);
    assert.ok(message.startsWith('Assalam-o-Alaikum, Amina & family!'));
    assert.ok(message.includes(`*Status:* ${status}`));
    assert.ok(message.endsWith('*Jannat Ihram Ghar*'));
  }
  assert.equal(isOrderUpdateAllowed('Pending', 'Shipped'), false);
  assert.match(formatOrderUpdate({ ...order, status: 'Pending' }, order, 'Shipped'), /Humein aap ka order mil gaya hai/);
  const confirmedReceipt = formatOrderUpdate({ ...order, status: 'Confirmed' }, order, 'Pending');
  assert.match(confirmedReceipt, /Humein aap ka order mil gaya hai/);
  assert.match(confirmedReceipt, /\*Status:\* Confirmed/);
});

test('formats multiple items, variant details, saved charges and optional tracking, and encodes the edited message', () => {
  const message = formatOrderUpdate(order);
  for (const line of [
    'Assalam-o-Alaikum, Amina & family!', '*Order ID:* JIG-FIXTURE', 'Abaya (Night / Large; Color: Night Black; Size: L) × 2',
    'Amber & Oud (Small bottle; 3 ml) × 1', '*Sale savings included in subtotal:* PKR 250', '*Quantity discount:* PKR 150',
    'Delivery charges: PKR 200', 'Cash on delivery fee: PKR 70', '*Order total: PKR 2,970*', '*Payment method:* Cash on Delivery (COD)',
    '*Courier:* TCS', '*Tracking number:* A+B/12', '*Jannat Ihram Ghar*',
  ]) assert.ok(message.includes(line), line);
  assert.doesNotMatch(message, /Internal details/);
  assert.match(formatOrderUpdate({ ...order, pricingBreakdown: { couponDiscount: 150 } }), /\*Coupon discount:\* PKR 150/);
  const legacy = { ...order, pricingBreakdown: null, shippingProvider: null, trackingNumber: null };
  assert.match(formatOrderUpdate(legacy), /\*Discount:\* PKR 150/);
  assert.doesNotMatch(formatOrderUpdate(legacy), /Courier:|Tracking number:/);
  assert.match(formatOrderUpdate(legacy, { trackingNumber: 'TEST-22' }), /\*Tracking number:\* TEST-22/);
  const edited = message + '\nPlease call when available & quote #123.';
  const url = new URL(orderWhatsAppLink(order.customerPhone, edited));
  assert.equal(url.origin + url.pathname, 'https://wa.me/923000000000');
  assert.equal(url.searchParams.get('text'), edited);
  assert.match(url.search, /%2B/);
});

test('review request uses Roman Urdu, keeps the editable draft, and appends the link before the brand', () => {
  const reviewUrl = 'https://jannatihramghar.com/review/example';
  const draft = formatReviewRequestDraft(order, 'Abaya');
  assert.ok(draft.startsWith('Assalam-o-Alaikum, Amina & family!'));
  assert.match(draft, /Aap ki purchase ka shukriya/);
  assert.match(draft, /\*Order ID:\* JIG-FIXTURE\n\*Product:\* Abaya/);
  const edited = draft + '\n\nAap ka feedback hamare liye aham hai.';
  const message = formatReviewRequestMessage(edited, reviewUrl);
  assert.equal(message, `${edited}\n\n*Review Link:*\n${reviewUrl}\n\nShukriya,\n*Jannat Ihram Ghar*`);
  assert.equal(new URL(orderWhatsAppLink(order.customerPhone, message)).searchParams.get('text'), message);
});

test('admin order details expose variant options only for matching and unambiguous order lines', async () => {
  const params = { params: Promise.resolve({ id: order.id }) };
  const request = new Request('http://localhost/api/orders/fixture-order');
  auth.currentAdmin = async () => null;
  assert.equal((await orderRoute.GET(request, params)).status, 401);
  auth.currentAdmin = async () => ({ id: 'fixture-admin' });
  const lines = [...order.items, { ...order.items[0], id: 'historical', variant: 'Original label' }];
  prisma.order.findUnique = async () => order;
  prisma.order.update = async ({ data }) => {
    assert.deepEqual(data, { isNew: false });
    return { ...order, items: lines };
  };
  prisma.variant.findMany = async ({ where }) => {
    assert.deepEqual(where.OR.slice(0, 2), [{ productId: 'abaya', id: 'black-large' }, { productId: 'ittar', name: 'Small bottle' }]);
    return [
      { id: 'black-large', productId: 'abaya', name: 'Night / Large', color: 'jig-color:v1:#141414:Night Black', size: 'L', sizeMl: null },
      { id: 'bottle-1', productId: 'ittar', name: 'Small bottle', color: null, size: null, sizeMl: 3 },
      { id: 'bottle-2', productId: 'ittar', name: 'Small bottle', color: null, size: null, sizeMl: 6 },
    ];
  };
  const response = await orderRoute.GET(request, params);
  assert.equal(response.status, 200);
  const result = (await response.json()).order;
  assert.deepEqual(result.items[0].variantDetails, { color: 'Night Black', size: 'L', sizeMl: null });
  assert.equal(result.items[1].variantDetails, null);
  assert.equal(result.items[2].variantDetails, null);
  assert.equal(result.items[2].variant, 'Original label');
});
