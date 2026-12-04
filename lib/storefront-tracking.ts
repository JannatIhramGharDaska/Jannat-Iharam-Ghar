import { gaCommerce, metaCommerce, purchaseEventId, type CommerceAmounts } from './commerce-measurement';
import { canTrackUrl, canUseMetaUrl, consentCookie, gaId, metaId, readConsent, safePageLocation, useVariantCatalogIds, type TrackingConsent } from './tracking-config';

const names = {
  page: ['page_view', 'PageView'],
  product: ['view_item', 'ViewContent'],
  search: ['search', 'Search'],
  add: ['add_to_cart', 'AddToCart'],
  remove: ['remove_from_cart', null],
  cart: ['view_cart', null],
  checkout: ['begin_checkout', 'InitiateCheckout'],
  payment: ['add_payment_info', 'AddPaymentInfo'],
  purchase: ['purchase', 'Purchase'],
} as const;

type Vendor = 'ga' | 'meta';
type MetaQueue = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: IArguments[];
  push?: MetaQueue;
  loaded?: boolean;
  version?: string;
  disablePushState?: boolean;
};
type TrackingWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  fbq?: MetaQueue;
  _fbq?: MetaQueue;
};

const currentWindow = () => window as TrackingWindow;
function setGoogleDisabled(disabled: boolean) {
  if (gaId) Reflect.set(window, 'ga-disable-' + gaId, disabled);
}
export const consentEvent = 'jig-tracking-consent';
const purchaseLedger = new Set<string>();
const purchaseStorageKey = 'jig-measured-purchases';
const campaignStorageKey = 'jig-analytics-campaign';
let campaign = '';
let click: { id: string; time: number } | undefined;
let catalogLocation: { location: string; search?: string; category?: string } | undefined;
let pageKey = '';
let previousPage = '';
let pageReferrer = '';
let pageVendors = new Set<Vendor>();
let metaPaused = false;

export function captureAttribution(url: URL) {
  if (!canTrackUrl(url)) return;
  const params = new URL(safePageLocation(url, true)).searchParams;
  const id = params.get('fbclid');
  if (id && id !== click?.id) click = { id, time: Date.now() };
  params.delete('fbclid');
  if (params.size) campaign = params.toString();
}

function safeReferrer(value: string) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.origin + '/' : '';
  } catch {
    return '';
  }
}

function analyticsLocation(url: URL) {
  const safe = new URL(safePageLocation(url, false));
  try {
    if (campaign) sessionStorage.setItem(campaignStorageKey, campaign);
    if (!campaign) campaign = sessionStorage.getItem(campaignStorageKey) || '';
  } catch {
    // The in-memory campaign remains available.
  }
  if (!safe.search && campaign) {
    const attributed = new URL(safe.pathname + '?' + campaign, safe.origin);
    return safePageLocation(attributed, false);
  }
  return safe.href;
}

function appendScript(src: string) {
  const script = document.createElement('script');
  script.src = src;
  script.async = true;
  document.head.append(script);
}

function startGoogle(pageLocation: string, pageReferrer: string) {
  const w = currentWindow();
  if (!gaId || w.gtag) return;
  const data = w.dataLayer ??= [];
  w.gtag = function () { data.push(arguments); };
  w.gtag('consent', 'default', {
    analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied',
  });
  // Suppress the destination's startup view before Google initializes the tag.
  w.gtag('set', 'send_page_view', false);
  w.gtag('js', new Date());
  w.gtag('config', gaId, {
    send_page_view: false,
    page_location: pageLocation,
    page_referrer: pageReferrer,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  appendScript('https://www.googletagmanager.com/gtag/js?id=' + gaId);
}

function startMeta() {
  const w = currentWindow();
  if (!metaId || w.fbq) return;
  const pixel = function () {
    if (pixel.callMethod) pixel.callMethod.apply(pixel, Array.from(arguments));
    else pixel.queue.push(arguments);
  } as MetaQueue;
  pixel.queue = [];
  pixel.push = pixel;
  pixel.loaded = true;
  pixel.version = '2.0';
  // Next.js sends PageView for navigation, so the Pixel must skip its history listener.
  pixel.disablePushState = true;
  w.fbq = w._fbq = pixel;
  pixel('set', 'autoConfig', false, metaId);
  pixel('init', metaId);
  appendScript('https://connect.facebook.net/en_US/fbevents.js');
}

export function saveTrackingConsent(consent: TrackingConsent) {
  const previous = readConsent(document.cookie);
  const value = `v1a${Number(consent.analytics)}m${Number(consent.marketing)}`;
  document.cookie = `${consentCookie}=${value}; Path=/; Max-Age=15552000; SameSite=Lax; Secure`;
  const saved = readConsent(document.cookie);
  if (!saved || saved.analytics !== consent.analytics || saved.marketing !== consent.marketing) {
    throw new Error('Consent preference could not be saved');
  }
  const w = currentWindow();
  setGoogleDisabled(!consent.analytics);
  if (w.fbq && previous?.marketing !== consent.marketing) {
    metaPaused = !consent.marketing;
    w.fbq('consent', consent.marketing ? 'grant' : 'revoke');
  }
  if (!consent.analytics) {
    try { sessionStorage.removeItem(campaignStorageKey); } catch { /* Storage may be restricted. */ }
  }
  for (const name of canTrackUrl(new URL(window.location.href)) ? document.cookie.split(';').map((cookie) => cookie.trim().split('=')[0]) : []) {
    if ((!consent.analytics && /^_ga(?:_|$)/.test(name)) || (!consent.marketing && /^_fb[pc]$/.test(name))) {
      document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax; Secure`;
      document.cookie = `${name}=; Domain=${window.location.hostname}; Path=/; Max-Age=0; SameSite=Lax; Secure`;
    }
  }
  window.dispatchEvent(new Event(consentEvent));
}

function metaLocationIsSafe(url: URL) {
  const catalog = catalogLocation?.location === url.href ? catalogLocation : undefined;
  if (!canUseMetaUrl(url, catalog?.search, catalog?.category)) return false;
  if (!document.referrer) return true;
  try {
    const referrer = new URL(document.referrer);
    return !referrer.search && !referrer.hash && (
      referrer.origin === url.origin ? canTrackUrl(referrer) : referrer.pathname === '/'
    );
  } catch {
    return false;
  }
}

function track(vendor: Vendor, event: keyof typeof names, data?: CommerceAmounts, fields?: {
  search?: string; transactionId?: string; payment?: string;
}) {
  if (typeof window === 'undefined') return false;
  try {
    const url = new URL(window.location.href);
    if (!canTrackUrl(url)) return false;
    const consent = readConsent(document.cookie);
    if (vendor === 'ga' && gaId && consent?.analytics) {
      const page_location = analyticsLocation(url);
      const page_referrer = pageReferrer || safeReferrer(document.referrer);
      startGoogle(page_location, page_referrer);
      setGoogleDisabled(false);
      currentWindow().gtag?.('event', names[event][0], {
        send_to: gaId, page_location, page_referrer,
        ...(data ? gaCommerce(data) : {}),
        ...(fields?.search ? { search_term: fields.search } : {}),
        ...(fields?.payment ? { payment_type: fields.payment } : {}),
        ...(fields?.transactionId ? { transaction_id: fields.transactionId, order_stage: 'placed' } : {}),
      });
      return true;
    }
    if (vendor === 'meta' && metaId && names[event][1] && consent?.marketing && metaLocationIsSafe(url)) {
      const currentClick = click;
      if (currentClick && !document.cookie.split(';').some((cookie) => {
        const value = cookie.trim();
        return value.startsWith('_fbc=') && value.endsWith('.' + currentClick.id);
      })) {
        document.cookie = `_fbc=fb.1.${currentClick.time}.${currentClick.id}; Path=/; Max-Age=7776000; SameSite=Lax; Secure`;
      }
      startMeta();
      if (metaPaused) {
        currentWindow().fbq?.('consent', 'grant');
        metaPaused = false;
      }
      currentWindow().fbq?.('trackSingle', metaId, names[event][1], {
        ...(data ? metaCommerce(data, useVariantCatalogIds, event === 'purchase') : {}),
        ...(fields?.search ? { search_string: fields.search } : {}),
        ...(fields?.payment ? { payment_type: fields.payment } : {}),
        ...(fields?.transactionId ? { order_id: fields.transactionId, order_stage: 'placed' } : {}),
      }, fields?.transactionId ? { eventID: purchaseEventId(fields.transactionId) } : {});
      return true;
    }
  } catch {
    // Tracking must never interrupt shopping or confirmation.
  }
  return false;
}

export function trackCommerce(event: 'add' | 'remove' | 'payment', measurement?: CommerceAmounts, payment?: string) {
  for (const vendor of ['ga', 'meta'] as const) track(vendor, event, measurement, { payment });
}

export function setCatalogLocation(search?: string, category?: string) {
  catalogLocation = { location: window.location.href, search, category };
  trackPage();
}

export function trackSearch(term: string, sent: Set<Vendor>) {
  for (const vendor of ['ga', 'meta'] as const) {
    if (!sent.has(vendor) && track(vendor, 'search', undefined, { search: term })) sent.add(vendor);
  }
}

export function trackPage() {
  const url = new URL(window.location.href);
  const w = currentWindow();
  const consent = readConsent(document.cookie);
  const eligible = canTrackUrl(url);
  setGoogleDisabled(!eligible || !consent?.analytics);
  const pauseMeta = !eligible || !consent?.marketing || !metaLocationIsSafe(url);
  if (w.fbq && pauseMeta !== metaPaused) {
    metaPaused = pauseMeta;
    w.fbq('consent', pauseMeta ? 'revoke' : 'grant');
  }
  if (!eligible) {
    pageKey = previousPage = pageReferrer = '';
    pageVendors.clear();
    return;
  }
  captureAttribution(url);
  const next = JSON.stringify([url.pathname, url.searchParams.get('page'), url.searchParams.get('category'), url.searchParams.get('search'), url.searchParams.get('buyNow')]);
  if (next !== pageKey) {
    pageKey = next;
    pageReferrer = previousPage;
    previousPage = url.origin + url.pathname;
    pageVendors = new Set();
  }
  trackView('page', pageVendors);
}

export function trackView(event: 'page' | 'product' | 'cart' | 'checkout', sent: Set<Vendor>, measurement?: CommerceAmounts) {
  for (const vendor of ['ga', 'meta'] as const) {
    if (!sent.has(vendor) && track(vendor, event, measurement)) sent.add(vendor);
  }
}

export function trackPurchase(order: string, measurement: CommerceAmounts, payment: string) {
  if (!/^JIG-[A-Z0-9-]{1,32}$/.test(order) || !measurement?.items?.length) return;
  const send = () => {
    let ledger: Record<string, number> = {};
    try {
      const saved = JSON.parse(localStorage.getItem(purchaseStorageKey) || '{}');
      if (saved && typeof saved === 'object') ledger = saved;
    } catch { /* The in-memory check is still available. */ }
    for (const vendor of ['ga', 'meta'] as const) {
      const key = vendor + ':' + order;
      if (purchaseLedger.has(key) || ledger[key]) continue;
      if (track(vendor, 'purchase', measurement, { transactionId: order, payment })) {
        purchaseLedger.add(key);
        ledger[key] = Date.now();
      }
    }
    try {
      const cutoff = Date.now() - 90 * 86400_000;
      localStorage.setItem(purchaseStorageKey, JSON.stringify(Object.fromEntries(
        Object.entries(ledger).filter(([, time]) => time > cutoff).sort((a, b) => b[1] - a[1]).slice(0, 200),
      )));
    } catch { /* The in-memory check is still available. */ }
  };
  try {
    if (!canTrackUrl(new URL(window.location.href))) return;
    const consent = readConsent(document.cookie);
    if (!(gaId && consent?.analytics) && !(metaId && consent?.marketing)) return;
    if (navigator.locks?.request) void navigator.locks.request('jig-analytics-purchase', send).catch(() => {});
    else send();
  } catch { /* Confirmation is independent of delivery. */ }
}
