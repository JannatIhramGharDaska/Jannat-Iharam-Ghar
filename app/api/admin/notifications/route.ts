import { NextResponse } from 'next/server';
import { currentAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { pushConfig, pushEndpoint, readPushSubscription, removeExpiredSubscription, sendAdminPush } from '@/lib/admin-push';

function response(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function rateLimit(adminId: string, action: string) {
  const minute = Math.floor(Date.now() / 60_000);
  const rate = await prisma.adminPushRateLimit.upsert({
    where: { key: `${adminId}:${action}:${minute}` },
    create: { key: `${adminId}:${action}:${minute}`, expiresAt: new Date((minute + 2) * 60_000), count: 1 },
    update: { count: { increment: 1 } },
  });
  return rate.count <= (action === 'test' ? 3 : 12);
}

export async function GET() {
  try {
    if (!(await currentAdmin())) return response({ error: 'Sign in again to manage notifications.' }, 401);
    return response({ publicKey: pushConfig()?.publicKey ?? null });
  } catch {
    return response({ error: 'Notification settings are temporarily unavailable.' }, 503);
  }
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  const actualOrigin = new URL(request.url).origin;
  if (origin !== actualOrigin ||
      request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return response({ error: 'Untrusted notification request.' }, 403);
  }

  try {
    const admin = await currentAdmin();
    if (!admin) return response({ error: 'Sign in again to manage notifications.' }, 401);
    const text = await request.text();
    if (text.length > 4096) return response({ error: 'Notification request is too large.' }, 413);
    let body: { action?: unknown; endpoint?: unknown; subscription?: unknown } | null;
    try {
      body = JSON.parse(text);
    } catch {
      return response({ error: 'Invalid notification request.' }, 400);
    }
    const action = body?.action;
    if (action !== 'status' && action !== 'enable' && action !== 'disable' && action !== 'test') {
      return response({ error: 'Invalid notification action.' }, 400);
    }
    if (action !== 'status' && !(await rateLimit(admin.id, action))) return response({ error: 'Too many attempts. Try again in a minute.' }, 429);

    const config = pushConfig();
    if (action === 'enable') {
      if (!config) return response({ error: 'Web Push has not been configured.' }, 503);
      const subscription = readPushSubscription(body?.subscription);
      if (!subscription) return response({ error: 'This browser provided an unsupported push subscription.' }, 400);
      const device = await prisma.adminPushSubscription.upsert({
        where: { endpoint: subscription.endpoint },
        create: { ...subscription, adminId: admin.id, createdAt: new Date() },
        update: {},
        select: { id: true, adminId: true },
      });
      if (device.adminId !== admin.id) return response({ error: 'This browser subscription belongs to another admin. Reset it before trying again.' }, 409);
      const updated = await prisma.adminPushSubscription.updateMany({
        where: { id: device.id, adminId: admin.id },
        data: { p256dh: subscription.p256dh, auth: subscription.auth },
      });
      if (!updated.count) return response({ error: 'The device registration changed. Try again.' }, 409);
      return response({ subscribed: true });
    }

    const endpoint = pushEndpoint(body?.endpoint);
    if (!endpoint) return response({ error: 'This device has no supported push subscription.' }, 400);
    const where = { adminId: admin.id, endpoint };
    if (action === 'disable') {
      await prisma.adminPushSubscription.deleteMany({ where });
      return response({ subscribed: false });
    }

    const device = await prisma.adminPushSubscription.findFirst({ where });
    if (action === 'status') return response({ subscribed: !!device });
    if (!device) return response({ error: 'Enable notifications on this device first.' }, 409);
    if (!config) return response({ error: 'Web Push has not been configured.' }, 503);
    const result = await sendAdminPush(device, {
      title: 'Test notification — Jannat Ihram Ghar',
      body: 'This device is set up to receive new order notifications.',
      path: '/admin/notifications',
    }, 'test', config);
    if (result === 'expired') {
      await removeExpiredSubscription(device);
      return response({ error: 'This device subscription has expired. Enable notifications again.', subscribed: false }, 410);
    }
    return result === 'accepted' ? response({ sent: true }) : response({ error: 'The push service could not accept the test. Try again shortly.' }, 502);
  } catch {
    return response({ error: 'Notification settings are temporarily unavailable.' }, 503);
  }
}
