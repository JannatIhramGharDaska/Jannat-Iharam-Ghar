export type CommerceItem = {
  productId: string;
  name: string;
  category?: string;
  variantId?: string;
  variant?: string;
  quantity: number;
  price: number;
  discount?: number;
};

export type CommerceAmounts = {
  items: CommerceItem[];
  value: number;
  shipping?: number;
  codFee?: number;
  total?: number;
  coupon?: string;
};

export const currency = 'PKR';

export function paymentType(method: string) {
  switch (method) {
    case 'Cash on Delivery (COD)': return 'COD';
    case 'Bank Transfer': return 'Bank transfer';
    case 'JazzCash (Manual Transfer)': return 'JazzCash';
    case 'Easypaisa (Manual Transfer)': return 'Easypaisa';
    default: return 'Online payment';
  }
}

export function purchaseEventId(orderNumber: string) {
  return 'jig-purchase-' + orderNumber;
}

export function metaCommerce(amounts: CommerceAmounts, variants: boolean, purchase = false) {
  const contents = amounts.items.map((item) => ({
    id: (variants && item.variantId) || item.productId,
    quantity: item.quantity,
    item_price: item.price,
  }));
  const summarize = (field: 'name' | 'category' | 'variantId' | 'variant') =>
    [...new Set(amounts.items.map((item) => item[field]).filter(Boolean))].join(', ').slice(0, 255) || undefined;
  return {
    currency,
    value: purchase ? amounts.total ?? amounts.value : amounts.value,
    content_type: 'product',
    content_ids: [...new Set(contents.map(({ id }) => id))],
    contents,
    num_items: contents.reduce((total, item) => total + item.quantity, 0),
    content_name: summarize('name'),
    content_category: summarize('category'),
    variant_ids: summarize('variantId'),
    variant_names: summarize('variant'),
    shipping: amounts.shipping,
    cod_fee: amounts.codFee,
    ...(amounts.coupon ? { coupon: amounts.coupon } : {}),
  };
}

export function gaCommerce(amounts: CommerceAmounts) {
  let items = amounts.items;
  if (items.length > 200) {
    // GA4 limits each event to 200 item entries. A checkout has at most 100 lines.
    const totals = new Map<string, { item: CommerceItem; quantity: number; value: number; discount: number }>();
    for (const item of items) {
      const key = JSON.stringify([item.productId, item.variantId ?? item.variant]);
      const group = totals.get(key) ?? { item, quantity: 0, value: 0, discount: 0 };
      group.quantity += item.quantity;
      group.value += Math.round(item.price * 100) * item.quantity;
      group.discount += Math.round((item.discount ?? 0) * 100) * item.quantity;
      totals.set(key, group);
    }
    items = [...totals.values()].map(({ item, quantity, value, discount }) => ({
      ...item,
      quantity,
      price: Number((value / (quantity * 100)).toFixed(8)),
      discount: Number((discount / (quantity * 100)).toFixed(8)),
    }));
  }
  return {
    currency,
    value: amounts.value,
    shipping: amounts.shipping,
    cod_fee: amounts.codFee,
    coupon: amounts.coupon,
    items: items.map((item) => ({
      item_id: item.productId,
      item_name: item.name,
      item_category: item.category,
      item_variant: item.variant || item.variantId,
      variant_id: item.variantId,
      quantity: item.quantity,
      price: item.price,
      discount: item.discount,
    })),
  };
}
