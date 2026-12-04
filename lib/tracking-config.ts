export const consentCookie = 'jig_tracking_consent';
export const trackingOrigin = process.env.NEXT_PUBLIC_JIG_TRACKING_ORIGIN || 'https://jannatihramghar.com';
export const gaId = /^G-[A-Z0-9]+$/.test(process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID || '')
  ? process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID : undefined;
export const metaId = /^\d{5,25}$/.test(process.env.NEXT_PUBLIC_META_PIXEL_ID || '')
  ? process.env.NEXT_PUBLIC_META_PIXEL_ID : undefined;
export const useVariantCatalogIds = process.env.NEXT_PUBLIC_META_CATALOG_ID_MODE === 'variant';

export function canTrackUrl(url: URL) {
  return process.env.NODE_ENV === 'production' && url.origin === trackingOrigin &&
    /^(?:\/|\/(?:shop|cart|checkout|wishlist)\/?|\/(?:product|sale)\/[a-zA-Z0-9_-]+\/?)$/.test(url.pathname);
}

export type TrackingConsent = { analytics: boolean; marketing: boolean };

export function readConsent(cookies: string): TrackingConsent | undefined {
  const value = cookies.split(';').map((part) => part.trim()).find((part) => part.startsWith(consentCookie + '='))?.split('=')[1];
  const match = /^v1a([01])m([01])$/.exec(value || '');
  return match ? { analytics: match[1] === '1', marketing: match[2] === '1' } : undefined;
}

const campaignKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_id', 'utm_content', 'utm_term'];

function safeCampaignValue(value: string) {
  return /^[a-z0-9][a-z0-9 ._+~-]{0,79}$/i.test(value) && !/\d(?:[ .+-]?\d){6}/.test(value);
}

export function safePageLocation(url: URL, marketing: boolean) {
  const result = new URL(url.pathname, url.origin);
  for (const key of campaignKeys) {
    const value = url.searchParams.get(key);
    if (value && safeCampaignValue(value)) result.searchParams.set(key, value);
  }
  const click = url.searchParams.get('fbclid');
  if (marketing && click && /^[a-zA-Z0-9_-]{8,250}$/.test(click)) result.searchParams.set('fbclid', click);
  return result.href;
}

export function canUseMetaUrl(url: URL, catalogSearch?: string, catalogCategory?: string) {
  if (url.hash) return false;
  return [...url.searchParams].every(([key, value]) => {
    if (campaignKeys.includes(key)) return safeCampaignValue(value);
    if (key === 'fbclid') return /^[a-zA-Z0-9_-]{8,250}$/.test(value);
    if (key === 'buyNow') return value === '1';
    if (key === 'page') return /^\d{1,4}$/.test(value);
    if (key === 'category') return !!catalogCategory && value === catalogCategory;
    return key === 'search' && !!catalogSearch && value.trim().toLowerCase() === catalogSearch.toLowerCase();
  });
}
