import type { Prisma } from '@prisma/client';

function text(value: unknown, max = 200) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function date(value: unknown) {
  if (!value) return null;
  const local = text(value);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local)) throw new Error('Enter a valid Pakistan date and time.');
  const parsed = new Date(local + ':00+05:00');
  if (!Number.isFinite(+parsed) || new Date(+parsed + 5 * 3600000).toISOString().slice(0, 16) !== local) {
    throw new Error('Enter a valid Pakistan date and time.');
  }
  return parsed;
}

function whole(value: unknown, min: number, max: number, label: string) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw new Error(label + ' must be between ' + min + ' and ' + max + '.');
  return number;
}

function amount(type: string, raw: unknown) {
  if (type === 'FREE') return 100;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || value > (type === 'FIXED' ? 1e9 : 100)) {
    throw new Error('Enter a positive discount within the allowed range.');
  }
  return value;
}

function ids(value: unknown) {
  if (!Array.isArray(value) || value.length > 1000 || value.some((id) => typeof id !== 'string' || !id || id.length > 80)) {
    throw new Error('Invalid product or category selection.');
  }
  return [...new Set<string>(value)];
}

export function promotionInput(raw: Record<string, unknown>): Prisma.PromotionCreateInput {
  const { kind, type } = raw;
  if (kind !== 'QUANTITY' && kind !== 'SALE') throw new Error('Invalid promotion kind.');
  if (type !== 'PERCENT' && type !== 'FIXED' && !(kind === 'QUANTITY' && (type === 'FREE' || type === 'GET_PERCENT'))) {
    throw new Error('Invalid discount type.');
  }
  const name = text(raw.name);
  if (!name) throw new Error('Enter an offer name.');
  const startsAt = date(raw.startsAt);
  const endsAt = date(raw.endsAt);
  if (startsAt && endsAt && endsAt <= startsAt) throw new Error('End time must be after start time.');
  const productIds = ids(raw.productIds);
  const categoryIds = ids(raw.categoryIds);
  const draft = raw.settings as Record<string, unknown> | undefined;
  if (!draft || typeof draft !== 'object') throw new Error('Enter promotion settings.');

  let settings: Prisma.InputJsonObject;
  if (kind === 'QUANTITY') {
    settings = {
      minimum: whole(draft.minimum, 1, 10000, 'Minimum quantity'),
      reward: type === 'FREE' || type === 'GET_PERCENT' ? whole(draft.reward, 1, 10000, 'Reward quantity') : 0,
      maxApplications: whole(draft.maxApplications, 1, 10000, 'Maximum applications'),
      mixVariants: draft.mixVariants === true,
    };
  } else {
    if (!productIds.length && !categoryIds.length) throw new Error('Select products or categories for this sale.');
    const banner = text(draft.banner, 1000);
    if (banner && !/^https:\/\/[^\s]+$/i.test(banner)) throw new Error('Enter an HTTPS banner image URL.');
    const overrides: Record<string, { type: string; value: number }> = Object.create(null);
    for (const [id, rule] of Object.entries(draft.overrides ?? {})) {
      if (!productIds.includes(id) || (rule?.type !== 'FIXED' && rule?.type !== 'PERCENT')) {
        throw new Error('Overrides must belong to manually selected products.');
      }
      overrides[id] = { type: rule.type, value: amount(rule.type, rule.value) };
    }
    settings = {
      subtitle: text(draft.subtitle), banner, badge: text(draft.badge, 50),
      button: text(draft.button, 70), homepage: draft.homepage === true,
      countdown: draft.countdown === true, order: whole(draft.order, 0, 10000, 'Display order'), overrides,
    };
  }
  return {
    kind, type, name, message: text(raw.message, 4000), startsAt, endsAt, settings,
    productIds, categoryIds, value: amount(type, raw.value), active: raw.active === true,
    allowCoupons: raw.allowCoupons === true, allowOffers: raw.allowOffers === true,
  };
}
