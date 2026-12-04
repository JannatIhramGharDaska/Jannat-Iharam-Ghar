import type { Prisma, Promotion } from '@prisma/client';

export type SaleSettings = {
  subtitle: string;
  banner: string;
  badge: string;
  button: string;
  homepage: boolean;
  countdown: boolean;
  order: number;
  overrides: Record<string, { type: 'PERCENT' | 'FIXED'; value: number }>;
};

export type QuantitySettings = { minimum: number; reward: number; maxApplications: number; mixVariants: boolean };

export const saleSettings = (promotion: Promotion) => promotion.settings as unknown as SaleSettings;
export const quantitySettings = (promotion: Promotion) => promotion.settings as unknown as QuantitySettings;

export function activePromotions(db: Prisma.TransactionClient, now = new Date()) {
  return db.promotion.findMany({
    where: {
      active: true,
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      ],
    },
    orderBy: { id: 'asc' },
  });
}

export function applies(promotion: Promotion, product: { id: string; categoryId: string }) {
  return (!promotion.productIds.length && !promotion.categoryIds.length) ||
    promotion.productIds.includes(product.id) || promotion.categoryIds.includes(product.categoryId);
}

export const cents = (value: number) => Math.round(value * 100);

export function reduction(amount: number, type: string, value: number) {
  return Math.min(amount, type === 'FIXED' ? cents(value) : Math.round(amount * value / 100));
}

export function salePrice(regular: number, baseSale: number | null, campaigns: Promotion[], product: { id: string; categoryId: string }) {
  let amount = Math.min(regular, baseSale === null ? regular : Math.max(0, cents(baseSale)));
  let campaign: Promotion | undefined;
  for (const offer of campaigns) {
    if (!applies(offer, product)) continue;
    const rule = saleSettings(offer).overrides[product.id] ?? offer;
    const proposed = regular - reduction(regular, rule.type, rule.value);
    if (proposed < amount) {
      amount = proposed;
      campaign = offer;
    }
  }
  return { amount, campaign };
}

export type PricingLine = {
  product: { id: string; categoryId: string };
  variantId: string | null;
  quantity: number;
  regular: number;
  amount: number;
  campaign?: Promotion;
};

export function quantityOffers<Line extends PricingLine>(lines: Line[], offers: Promotion[]) {
  const units = lines.flatMap((line) => Array.from({ length: line.quantity }, () => ({ line, remaining: line.amount })));
  function evaluate(offer: Promotion) {
    const settings = quantitySettings(offer);
    const reward = offer.type === 'GET_PERCENT' || offer.type === 'FREE';
    const threshold = settings.minimum + (reward ? settings.reward : 0);
    const groups = new Map<string, typeof units>();
    for (const unit of units) {
      const line = unit.line;
      if (!applies(offer, line.product)) continue;
      if (line.campaign && !(line.campaign.allowOffers && offer.allowOffers)) continue;
      const key = settings.mixVariants ? '' : line.product.id + ':' + (line.variantId ?? '');
      const group = groups.get(key) ?? [];
      group.push(unit);
      groups.set(key, group);
    }
    const qualifyingGroups = Array.from(groups.values());
    if (!settings.mixVariants) {
      // Each group can use one variant from each product. Other variants
      // can qualify in separate groups without sharing any units.
      const byProduct = new Map<string, typeof qualifyingGroups>();
      for (const group of qualifyingGroups) {
        const productId = group[0].line.product.id;
        const list = byProduct.get(productId) ?? [];
        list.push(group);
        byProduct.set(productId, list);
      }
      qualifyingGroups.length = 0;
      for (const list of byProduct.values()) {
        list.sort((a, b) => b.length - a.length);
        for (const [index, group] of list.entries()) {
          (qualifyingGroups[index] ??= []).push(...group);
        }
      }
    }
    if (!qualifyingGroups.length) return undefined;

    const allocationGroups = qualifyingGroups.map((group) => {
      const applications = Math.floor(group.length / threshold);
      const sorted = [...group].sort((a, b) => reward ? a.remaining - b.remaining : b.remaining - a.remaining);
      return { applications, sorted };
    }).filter((group) => group.applications > 0);
    allocationGroups.sort((a, b) => reward
      ? a.sorted[0].remaining - b.sorted[0].remaining
      : b.sorted[0].remaining - a.sorted[0].remaining);

    const allocations: { unit: typeof units[number]; amount: number }[] = [];
    let applicationsLeft = settings.maxApplications;
    for (const group of allocationGroups) {
      const applications = Math.min(applicationsLeft, group.applications);
      if (!applications) break;
      const discounted = group.sorted.slice(0, applications * (reward ? settings.reward : settings.minimum));
      let fixed = cents(offer.value) * applications;
      for (const unit of discounted) {
        const amount = offer.type === 'FIXED'
          ? Math.min(unit.remaining, fixed)
          : reduction(unit.remaining, 'PERCENT', offer.type === 'FREE' ? 100 : offer.value);
        fixed -= amount;
        allocations.push({ unit, amount });
      }
      applicationsLeft -= applications;
    }
    return {
      allocations,
      amount: allocations.reduce((sum, allocation) => sum + allocation.amount, 0),
      additional: Math.max(0, threshold - Math.max(...qualifyingGroups.map((group) => group.length))),
    };
  }
  const ranked = offers.map((offer) => ({ offer, result: evaluate(offer) }))
    .filter((item): item is { offer: Promotion; result: NonNullable<typeof item.result> } => item.result !== undefined)
    .sort((a, b) => b.result.amount - a.result.amount);
  const applied: { offer: Promotion; amount: number }[] = [];
  for (const { offer, result } of ranked) {
    if (!result.amount || applied.some((item) => !item.offer.allowOffers || !offer.allowOffers)) continue;
    const current = evaluate(offer);
    if (!current?.amount) continue;
    for (const { unit, amount } of current.allocations) unit.remaining -= amount;
    applied.push({ offer, amount: current.amount });
  }
  return {
    applied,
    units,
    progress: ranked.filter(({ result }) => result.additional > 0).map(({ offer, result }) => ({
      id: offer.id, name: offer.name, message: offerMessage(offer), additional: result.additional,
    })),
  };
}

export function offerMessage(offer: Promotion) {
  if (offer.message) return offer.message;
  const { minimum, reward } = quantitySettings(offer);
  if (offer.type === 'FREE') return `Buy ${minimum} and get ${reward} free`;
  if (offer.type === 'GET_PERCENT') return `Buy ${minimum} and get ${reward} at ${offer.value}% off`;
  return `Buy ${minimum} and get ${offer.type === 'FIXED' ? 'PKR ' + offer.value : offer.value + '%'} off`;
}
