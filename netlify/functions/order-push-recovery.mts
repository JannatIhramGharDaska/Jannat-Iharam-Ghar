import { recoverOrderPush } from '../../lib/admin-push';

export default async function () {
  try {
    await recoverOrderPush();
    return new Response(null, { status: 204 });
  } catch {
    console.error('Order push recovery interrupted; remaining jobs stay queued.');
    return new Response(null, { status: 503 });
  }
}
