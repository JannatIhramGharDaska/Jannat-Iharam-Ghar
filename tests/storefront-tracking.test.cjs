const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const { test } = require('node:test');

Object.assign(process.env, {
  NODE_ENV: 'production',
  NEXT_PUBLIC_JIG_TRACKING_ORIGIN: 'https://fixture.example',
  NEXT_PUBLIC_GA4_MEASUREMENT_ID: 'G-FIXTURE',
  NEXT_PUBLIC_META_PIXEL_ID: '12345678',
  NEXT_PUBLIC_META_CATALOG_ID_MODE: 'variant',
  META_CAPI_GRAPH_VERSION: 'v25.0',
  META_CAPI_ACCESS_TOKEN: 'mock-server-token',
  META_CAPI_TEST_EVENT_CODE: 'TEST123',
});
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'CommonJS', moduleResolution: 'Node' } });
const resolve = Module._resolveFilename;
Module._resolveFilename = function (name, ...args) {
  return resolve.call(this, name.startsWith('@/') ? path.resolve(__dirname, '..', name.slice(2)) : name, ...args);
};

const { canTrackUrl, canUseMetaUrl, safePageLocation } = require('../lib/tracking-config.ts');
const { metaPurchaseRequest, sendMetaPurchase } = require('../lib/meta-conversions.ts');
const commerce = require('../lib/commerce-measurement.ts');

const item = { productId: 'product', name: 'Ittar', category: 'Fragrances', variantId: 'variant', variant: '6 ml', quantity: 2, price: 350.25, discount: 49.75 };
const amounts = { items: [item], shipping: 200, codFee: 70, total: 970.5, value: 700.5, coupon: 'fixture-coupon-id' };

test('payloads preserve PKR, variant, quantity, shipping and separate placed-order values', () => {
  const google = commerce.gaCommerce(amounts);
  assert.equal(google.value, 700.5);
  assert.equal(google.currency, 'PKR');
  assert.equal(google.shipping, 200);
  assert.equal(google.cod_fee, 70);
  assert.equal(google.items[0].item_id, 'product');
  assert.equal(google.items[0].item_variant, '6 ml');
  assert.equal(google.items[0].variant_id, 'variant');
  assert.equal(google.items[0].discount, 49.75);
  assert.deepEqual(commerce.metaCommerce(amounts, true, true).contents, [{ id: 'variant', item_price: 350.25, quantity: 2 }]);
  assert.equal(commerce.metaCommerce(amounts, false, true).value, 970.5);
});

test('large GA4 orders keep every product variant within the item limit', () => {
  const items = Array.from({ length: 201 }, (_, i) => ({
    ...item, variantId: 'variant-' + i % 100, quantity: i % 2 + 1, price: (301 + i) / 100,
  }));
  const value = items.reduce((sum, item) => sum + Math.round(item.price * 100) * item.quantity, 0) / 100;
  const google = commerce.gaCommerce({ items, value });
  assert.equal(google.items.length, 100);
  assert.equal(google.items.reduce((sum, item) => sum + item.quantity, 0), 301);
  assert.equal(Math.round(google.items.reduce((sum, item) => sum + item.quantity * item.price, 0) * 100), Math.round(value * 100));
});

test('allowlists omit private URLs and query values while preserving supported UTM attribution', () => {
  const url = new URL('https://fixture.example/shop?search=test%40example.org&utm_source=instagram&utm_campaign=ramadan&phone=03001234567#private');
  assert.equal(safePageLocation(url, false), 'https://fixture.example/shop?utm_source=instagram&utm_campaign=ramadan');
  assert.equal(canUseMetaUrl(url), false);
  assert.equal(canUseMetaUrl(new URL('https://fixture.example/shop?search=Ittar'), 'Ittar'), true);
  assert.equal(canTrackUrl(new URL('https://fixture.example/admin/orders/abc')), false);
  assert.equal(canTrackUrl(new URL('https://fixture.example/review/private-token')), false);
  assert.equal(canTrackUrl(new URL('https://jannatihramghar.com/shop')), false);
  process.env.NODE_ENV = 'development';
  try { assert.equal(canTrackUrl(new URL('https://fixture.example/shop')), false); }
  finally { process.env.NODE_ENV = 'production'; }
});

test('CAPI requires same-origin marketing consent and a matching signal and sends only placed-order fields', async () => {
  const build = (cookie, origin = 'https://fixture.example') => new Request('https://fixture.example/api/orders', {
    method: 'POST', headers: { origin, cookie, 'user-agent': 'Fixture browser' },
  });
  const matching = '_fbp=fb.1.1712345678901.12345';
  assert.equal(metaPurchaseRequest(build('jig_tracking_consent=v1a1m0; ' + matching)), undefined);
  assert.equal(metaPurchaseRequest(build('jig_tracking_consent=v1a0m1')), undefined);
  assert.equal(metaPurchaseRequest(build('jig_tracking_consent=v1a0m1; ' + matching, 'https://other.example')), undefined);
  const context = metaPurchaseRequest(build('jig_tracking_consent=v1a0m1; ' + matching));
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    assert.equal(url, 'https://graph.facebook.com/v25.0/12345678/events');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer mock-server-token');
    const payload = JSON.parse(options.body);
    assert.equal(payload.test_event_code, 'TEST123');
    assert.equal(payload.data[0].event_id, commerce.purchaseEventId('JIG-FIXTURE'));
    assert.equal(payload.data[0].custom_data.order_stage, 'placed');
    assert.equal(payload.data[0].custom_data.payment_type, 'COD');
    assert.deepEqual(Object.keys(payload.data[0].user_data).sort(), ['client_user_agent', 'fbp']);
    assert.equal(options.body.includes('mock-server-token'), false);
    return Response.json({ events_received: 1 });
  };
  try {
    await sendMetaPurchase(context, 'JIG-FIXTURE', amounts, 'COD', 1712345678);
  } finally { global.fetch = originalFetch; }
});

test('browser tags wait for consent, deduplicate page views and purchases, and stop after revocation', async () => {
  const scripts = [];
  const storage = () => {
    const values = new Map();
    return { getItem: (name) => values.get(name) ?? null, setItem: (name, value) => values.set(name, value), removeItem: (name) => values.delete(name) };
  };
  let cookie = '';
  global.document = {
    get cookie() { return cookie; },
    set cookie(next) { cookie = next.split(';')[0]; },
    referrer: 'https://search.example/private?email=sample@example.org',
    createElement: () => ({}),
    head: { append: (element) => scripts.push(element.src) },
  };
  global.window = { location: { href: 'https://fixture.example/?utm_source=instagram' }, dispatchEvent() {} };
  global.sessionStorage = storage();
  global.localStorage = storage();
  const tracking = require('../lib/storefront-tracking.ts');
  tracking.trackPage();
  assert.deepEqual(scripts, []);
  tracking.saveTrackingConsent({ analytics: true, marketing: false });
  tracking.trackPage();
  tracking.trackPage();
  const commands = window.dataLayer.map((args) => [...args]);
  assert.deepEqual(commands[1], ['set', 'send_page_view', false]);
  assert.equal(commands[2][0], 'js');
  assert.equal(commands[3][2].send_page_view, false);
  global.window.location.href = 'https://fixture.example/checkout';
  tracking.trackPage();
  tracking.trackPurchase('JIG-FIXTURE', amounts, 'COD');
  tracking.trackPurchase('JIG-FIXTURE', amounts, 'COD');
  const google = window.dataLayer.map((args) => [...args]).filter(([command]) => command === 'event');
  assert.deepEqual(google.map((event) => event[1]), ['page_view', 'page_view', 'purchase']);
  assert.equal(google[2][2].transaction_id, 'JIG-FIXTURE');
  assert.equal(google[2][2].order_stage, 'placed');
  assert.match(google[1][2].page_location, /utm_source=instagram/);
  assert.equal(google[0][2].page_referrer, 'https://search.example/');

  document.referrer = '';
  tracking.saveTrackingConsent({ analytics: true, marketing: true });
  tracking.trackPage();
  tracking.trackPurchase('JIG-FIXTURE', amounts, 'COD');
  tracking.trackPurchase('JIG-FIXTURE', amounts, 'COD');
  const meta = window.fbq.queue.map((args) => [...args]).filter(([command]) => command === 'trackSingle');
  assert.equal(window.fbq.disablePushState, true);
  assert.deepEqual(meta.map((event) => event[2]), ['PageView', 'Purchase']);
  assert.equal(meta[1][4].eventID, commerce.purchaseEventId('JIG-FIXTURE'));
  tracking.saveTrackingConsent({ analytics: false, marketing: false });
  tracking.trackPurchase('JIG-SECOND', amounts, 'COD');
  assert.equal(window.dataLayer.map((args) => [...args]).filter((args) => args[1] === 'purchase').length, 1);
  assert.equal(window.fbq.queue.map((args) => [...args]).filter((args) => args[2] === 'Purchase').length, 1);
});
