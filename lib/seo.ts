export const SITE_URL = 'https://jannatihramghar.com';

export function categoryPath(name: string) {
  return `/shop?category=${encodeURIComponent(name)}`;
}

export function productPath(id: string) {
  return `/product/${encodeURIComponent(id)}`;
}

export function absoluteUrl(path: string) {
  return new URL(path, SITE_URL).href;
}

export function serializeJsonLd(data: object) {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
