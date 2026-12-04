import { metaCommerce, purchaseEventId, type CommerceAmounts } from './commerce-measurement';
import { canTrackUrl, metaId, readConsent, trackingOrigin, useVariantCatalogIds } from './tracking-config';

export function metaPurchaseRequest(request: Request) {
  const token = process.env.META_CAPI_ACCESS_TOKEN;
  const version = process.env.META_CAPI_GRAPH_VERSION;
  const cookies = request.headers.get('cookie') || '';
  if (!token || !metaId || !/^v\d+\.\d+$/.test(version || '') ||
      !readConsent(cookies)?.marketing || request.headers.get('origin') !== trackingOrigin ||
      !canTrackUrl(new URL('/checkout', request.url))) return;
  const userAgent = request.headers.get('user-agent')?.slice(0, 512);
  if (!userAgent) return;
  const cookie = (name: string) => {
    const value = cookies.split(';').map((part) => part.trim()).find((part) => part.startsWith(name + '='))?.slice(name.length + 1);
    return value && /^fb\.\d+\.\d{10,16}\.[a-zA-Z0-9_-]{1,250}$/.test(value) ? value : undefined;
  };
  const fbp = cookie('_fbp');
  const fbc = cookie('_fbc');
  if (!fbp && !fbc) return;
  return { token, version, testCode: process.env.META_CAPI_TEST_EVENT_CODE, userAgent, fbp, fbc };
}

export async function sendMetaPurchase(
  context: NonNullable<ReturnType<typeof metaPurchaseRequest>>,
  orderNumber: string,
  amounts: CommerceAmounts,
  payment: string,
  eventTime: number,
) {
  const response = await fetch(`https://graph.facebook.com/${context.version}/${metaId}/events`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${context.token}`, 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(2200),
    body: JSON.stringify({
      ...(context.testCode ? { test_event_code: context.testCode } : {}),
      data: [{
        event_name: 'Purchase',
        event_id: purchaseEventId(orderNumber),
        event_time: eventTime,
        action_source: 'website',
        event_source_url: trackingOrigin + '/checkout',
        user_data: { client_user_agent: context.userAgent, fbp: context.fbp, fbc: context.fbc },
        custom_data: { ...metaCommerce(amounts, useVariantCatalogIds, true), order_id: orderNumber, payment_type: payment, order_stage: 'placed' },
      }],
    }),
  });
  if (!response.ok || (await response.json()).events_received !== 1) throw new Error('Meta did not accept the purchase event');
}
