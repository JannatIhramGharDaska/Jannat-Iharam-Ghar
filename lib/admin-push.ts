import { createHash, createECDH, randomUUID } from 'node:crypto';
import { generateRequestDetails } from 'web-push';
import { Prisma, type AdminPushSubscription, type Order } from '@prisma/client';
import { prisma } from './prisma';

const hour = 60 * 60_000;
const lifetime = 24 * hour;
const batchSize = 8;

export function pushConfig() {
  const publicKey = process.env.WEB_PUSH_VAPID_PUBLIC_KEY;
  const privateKey = process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
  const subject = process.env.WEB_PUSH_VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) return null;

  try {
    const key = createECDH('prime256v1');
    key.setPrivateKey(Buffer.from(privateKey, 'base64url'));
    if (key.getPublicKey().toString('base64url') !== publicKey || !/^mailto:[^\s@]+@[^\s@]+$/.test(subject)) return null;
    return { publicKey, privateKey, subject };
  } catch {
    return null;
  }
}

export function pushEndpoint(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    const trusted = ['fcm.googleapis.com', 'updates.push.services.mozilla.com'].includes(url.hostname)
      || /^[a-z0-9-]+\.push\.apple\.com$/.test(url.hostname);
    return trusted && url.protocol === 'https:' && !url.username && !url.password &&
      !url.port && !url.hash && url.pathname.length > 1 ? url.href : null;
  } catch {
    return null;
  }
}

function keyBytes(value: unknown, length: number) {
  if (typeof value !== 'string' || value.length > 100 || !/^[\w-]+$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length === length && bytes.toString('base64url') === value ? bytes : null;
}

export function readPushSubscription(value: unknown) {
  if (!value || typeof value !== 'object') return null;
  const { endpoint, keys } = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const normalized = pushEndpoint(endpoint);
  const point = keyBytes(keys?.p256dh, 65);
  const auth = keyBytes(keys?.auth, 16);
  if (!normalized || !point || point[0] !== 4 || !auth) return null;
  try {
    const key = createECDH('prime256v1');
    key.generateKeys();
    key.computeSecret(point);
    return { endpoint: normalized, p256dh: point.toString('base64url'), auth: auth.toString('base64url') };
  } catch {
    return null;
  }
}

type PushMessage = { title: string; body: string; path: string };

const paymentLabels = new Map([
  ['Cash on Delivery (COD)', 'COD'],
  ['JazzCash (Manual Transfer)', 'JazzCash'],
  ['Easypaisa (Manual Transfer)', 'Easypaisa'],
  ['Bank Transfer', 'Bank transfer'],
]);

export function orderPushMessage(order: Pick<Order, 'id' | 'orderNumber' | 'total' | 'paymentMethod'>): PushMessage {
  const payment = paymentLabels.get(order.paymentMethod) ?? 'Online payment';
  const total = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 }).format(order.total);
  return {
    title: 'New Order — Jannat Ihram Ghar',
    body: `Order #${order.orderNumber} | Rs. ${total} | ${payment}`,
    path: `/admin/orders/${encodeURIComponent(order.id)}`,
  };
}

export async function sendAdminPush(subscription: AdminPushSubscription, message: PushMessage, topicId: string, config: NonNullable<ReturnType<typeof pushConfig>>) {
  const endpoint = pushEndpoint(subscription.endpoint);
  if (!endpoint) return 'expired';
  try {
    const request = generateRequestDetails({
      endpoint,
      keys: { p256dh: subscription.p256dh, auth: subscription.auth },
    }, JSON.stringify(message), {
      vapidDetails: config,
      TTL: 3600,
      topic: createHash('sha256').update(topicId).digest('base64url').slice(0, 32),
      urgency: 'high',
    });
    const response = await fetch(endpoint, {
      method: request.method,
      headers: Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, String(value)])),
      body: Uint8Array.from(request.body),
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    });
    await response.body?.cancel().catch(() => {});
    if (response.status === 404 || response.status === 410) return 'expired';
    return response.ok ? 'accepted' : 'retry';
  } catch {
    return 'retry';
  }
}

export async function removeExpiredSubscription(subscription: AdminPushSubscription) {
  await prisma.adminPushSubscription.deleteMany({
    where: { id: subscription.id, endpoint: subscription.endpoint, p256dh: subscription.p256dh, auth: subscription.auth },
  });
}

export async function processOrderPush(orderId?: string) {
  const config = pushConfig();
  if (!config) return false;
  const now = new Date();
  const token = randomUUID();
  const [claim] = await prisma.$queryRaw<Array<{ orderId: string }>>`
    UPDATE "OrderPushJob" SET "leaseUntil" = ${new Date(+now + 2 * 60_000).toISOString()}::timestamp, "leaseToken" = ${token}
    WHERE "orderId" = (
      SELECT "orderId" FROM "OrderPushJob"
      WHERE "finishedAt" IS NULL AND "nextAttempt" <= ${now.toISOString()}::timestamp
        AND ("leaseUntil" IS NULL OR "leaseUntil" <= ${now.toISOString()}::timestamp)
        ${orderId ? Prisma.sql`AND "orderId" = ${orderId}` : Prisma.empty}
      ORDER BY "nextAttempt" LIMIT 1 FOR UPDATE SKIP LOCKED
    ) RETURNING "orderId"
  `;
  if (!claim) return false;

  const where = { orderId: claim.orderId };
  const job = await prisma.orderPushJob.findUnique({
    where,
    include: { order: { select: { id: true, orderNumber: true, total: true, paymentMethod: true } } },
  });
  if (!job || job.leaseToken !== token) return true;

  if (+now - +job.createdAt >= lifetime) {
    await prisma.orderPushJob.updateMany({
      where: { ...where, leaseToken: token },
      data: { finishedAt: now, leaseToken: null, leaseUntil: null },
    });
    return true;
  }

  if (!job.initialized) {
    await prisma.$transaction(async (tx) => {
      const owned = await tx.orderPushJob.updateMany({
        where: { ...where, leaseToken: token },
        data: { initialized: true },
      });
      if (!owned.count) return;
      await tx.$executeRaw`
        INSERT INTO "OrderPushDelivery" ("orderId", "subscriptionId", "nextAttempt")
        SELECT ${claim.orderId}, id, ${now.toISOString()}::timestamp FROM "AdminPushSubscription"
        WHERE "createdAt" <= ${job.createdAt.toISOString()}::timestamp
        ON CONFLICT DO NOTHING
      `;
    });
  }

  const deliveries = await prisma.orderPushDelivery.findMany({
    where: { ...where, finishedAt: null, nextAttempt: { lte: new Date() } },
    orderBy: { nextAttempt: 'asc' },
    take: batchSize,
  });
  await Promise.all(deliveries.map(async (delivery) => {
    // Admin deletion cascades to devices. Reload immediately before sending.
    const subscription = await prisma.adminPushSubscription.findUnique({
      where: { id: delivery.subscriptionId },
    });
    if (!subscription) return;
    const result = await sendAdminPush(subscription, orderPushMessage(job.order), job.orderId, config);
    if (result === 'expired') {
      await removeExpiredSubscription(subscription);
      return;
    }
    const attempts = delivery.attempts + 1;
    await prisma.orderPushDelivery.updateMany({
      where: { ...where, subscriptionId: delivery.subscriptionId, job: { leaseToken: token } },
      data: result === 'accepted' || attempts >= 5
        ? { attempts, finishedAt: new Date() }
        : { attempts, nextAttempt: new Date(Date.now() + hour * 2 ** (attempts - 1)) },
    });
  }));

  const next = await prisma.orderPushDelivery.findFirst({
    where: { ...where, finishedAt: null },
    orderBy: { nextAttempt: 'asc' },
    select: { nextAttempt: true },
  });
  await prisma.orderPushJob.updateMany({
    where: { ...where, leaseToken: token },
    data: { leaseToken: null, leaseUntil: null, ...(next ? { nextAttempt: next.nextAttempt } : { finishedAt: new Date() }) },
  });
  return true;
}

export async function recoverOrderPush() {
  if (!pushConfig()) return;
  const deadline = Date.now() + 17_000;
  await prisma.orderPushJob.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 7 * 24 * hour) } } });
  await prisma.adminPushRateLimit.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  while (Date.now() < deadline && await processOrderPush()) {
    // Each batch claims one order. Leave remaining work queued for the next run.
  }
}
