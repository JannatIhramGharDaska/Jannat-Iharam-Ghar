const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

test('push worker shows a tagged alert and opens only the expected admin page', async () => {
  const events = {};
  const opened = [];
  const shown = [];
  const origin = 'https://jannatihramghar.com';
  const self = {
    addEventListener: (event, handler) => { events[event] = handler; },
    location: { origin },
    registration: { showNotification: async (title, options) => shown.push({ title, options }) },
    clients: { matchAll: async () => [], openWindow: async (url) => opened.push(url) },
  };
  runInNewContext(readFileSync(join(__dirname, '../public/admin/push-sw.js'), 'utf8'), { self, URL });

  let completion;
  const waitUntil = (promise) => { completion = promise; };
  events.push({ waitUntil, data: { json: () => ({ title: 'New Order', body: 'Rs. 4,500 | COD', path: '/admin/orders/fixture-123' }) } });
  await completion;
  assert.equal(shown[0].title, 'New Order');
  assert.equal(shown[0].options.tag, '/admin/orders/fixture-123');
  let closed = false;
  events.notificationclick({ waitUntil, notification: { data: shown[0].options.data, close: () => { closed = true; } } });
  await completion;
  assert.equal(closed, true);
  assert.deepEqual(opened, [origin + '/admin/orders/fixture-123']);

  events.notificationclick({ waitUntil, notification: { data: { path: '//outside.example' }, close() {} } });
  await completion;
  assert.equal(opened[1], origin + '/admin/dashboard');
});
