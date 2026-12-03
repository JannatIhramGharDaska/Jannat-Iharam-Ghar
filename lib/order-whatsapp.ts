export const orderUpdateTypes = [
  { status: 'Pending', label: 'Order Confirmation', message: 'Aap ke order ka shukriya. Humein aap ka order mil gaya hai.' },
  { status: 'Confirmed', label: 'Order Accepted', message: 'Aap ka order confirm ho gaya hai.' },
  { status: 'Processing', label: 'Order Processing', message: 'Hum aap ka order bhejne ke liye tayyar kar rahe hain.' },
  { status: 'Shipped', label: 'Order Shipped', message: 'Aap ka order bhej diya gaya hai aur raaste mein hai.' },
  { status: 'Delivered', label: 'Order Delivered', message: 'Delivery record ke mutabiq, aap ka order pohanch gaya hai. Umeed hai aap ko apni purchase pasand aayi hogi.' },
  { status: 'Cancelled', label: 'Order Cancelled', message: 'Aap ka order cancel ho gaya hai. Agar aap ka koi sawal ho, to isi message par reply kar dein.' },
] as const;

const signOff = 'Shukriya,\n*Jannat Ihram Ghar*';

type ShippingDetails = { shippingProvider?: string | null; trackingNumber?: string | null };

export type OrderForWhatsApp = ShippingDetails & {
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  status: string;
  paymentMethod: string;
  subtotal: number;
  discount: number;
  deliveryFee: number;
  total: number;
  pricingBreakdown?: {
    saleDiscount?: number;
    quantityDiscount?: number;
    couponDiscount?: number;
    codFee?: number;
  } | null;
  items: Array<{
    product: { name: string };
    variant?: string | null;
    variantDetails?: { color?: string | null; size?: string | null; sizeMl?: number | null } | null;
    quantity: number;
    price: number;
  }>;
};

export function normalizePakistaniMobile(phone: string) {
  const formatted = phone.trim().replace(/^((?:\+92|0092|92)[\s.-]*)\(0\)/, '$1');
  if (!/^\+?[\d ().-]+$/.test(formatted)) return null;
  const compact = formatted.replace(/[\s().-]/g, '');
  const match = /^(?:\+92|0092|92)?0?(3\d{9})$/.exec(compact);
  return match ? `+92${match[1]}` : null;
}

export function orderWhatsAppLink(phone: string, message: string) {
  const normalized = normalizePakistaniMobile(phone);
  if (!normalized || !message.trim()) return null;
  const query = new URLSearchParams({ text: message });
  return `https://wa.me/${normalized.slice(1)}?${query.toString().replace(/\+/g, '%20')}`;
}

const amount = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 });

export function isOrderUpdateAllowed(status: string, template: string) {
  return status === template || (status === 'Confirmed' && template === 'Pending');
}

export function formatReviewRequestDraft(order: Pick<OrderForWhatsApp, 'customerName' | 'orderNumber'>, productName: string) {
  return [
    `Assalam-o-Alaikum, ${order.customerName.trim()}!`,
    'Aap ki purchase ka shukriya. Agar aap apna tajurba share karna chahein, to neeche diye gaye link par review dein.',
    `*Order ID:* ${order.orderNumber}\n*Product:* ${productName}`,
  ].join('\n\n');
}

export function formatReviewRequestMessage(draft: string, reviewUrl: string) {
  return `${draft.trim()}\n\n*Review Link:*\n${reviewUrl}\n\n${signOff}`;
}

export function formatOrderUpdate(order: OrderForWhatsApp, shipping: ShippingDetails = order, template = order.status) {
  const update = orderUpdateTypes.find(({ status }) => status === (
    isOrderUpdateAllowed(order.status, template) ? template : order.status
  ));
  const pricing = order.pricingBreakdown;
  const discounts = [
    ['Sale savings included in subtotal', pricing?.saleDiscount ?? 0],
    ['Quantity discount', pricing?.quantityDiscount ?? 0],
    ['Coupon discount', pricing?.couponDiscount ?? 0],
  ] as const;
  const detailedDiscounts = discounts.filter(([, value]) => value > 0);
  const remainingDiscount = Math.round((order.discount - (pricing?.quantityDiscount ?? 0) - (pricing?.couponDiscount ?? 0)) * 100) / 100;
  const courier = shipping.shippingProvider?.trim();
  const tracking = shipping.trackingNumber?.trim();

  return [
    `Assalam-o-Alaikum, ${order.customerName.trim()}!`,
    '',
    update?.message ?? 'Aap ke order ki update neeche di gayi hai.',
    '',
    `*Order ID:* ${order.orderNumber}`,
    `*Status:* ${order.status}`,
    '',
    '*Items:*',
    ...order.items.map((item) => {
      const details = item.variantDetails;
      const options = [item.variant?.trim()];
      if (details?.color) options.push(`Color: ${details.color}`);
      if (details?.size) options.push(`Size: ${details.size}`);
      if (details?.sizeMl) options.push(`${details.sizeMl} ml`);
      const label = options.filter(Boolean).join('; ');
      return `- ${item.product.name}${label ? ` (${label})` : ''} × ${item.quantity} — PKR ${amount.format(item.price * item.quantity)}`;
    }),
    '',
    `Items subtotal: PKR ${amount.format(order.subtotal)}`,
    ...detailedDiscounts.map(([label, value]) => `*${label}:* PKR ${amount.format(value)}`),
    ...(remainingDiscount > 0 ? [`*Discount:* PKR ${amount.format(remainingDiscount)}`] : []),
    `Delivery charges: PKR ${amount.format(order.deliveryFee)}`,
    ...(pricing?.codFee && pricing.codFee > 0 ? [`Cash on delivery fee: PKR ${amount.format(pricing.codFee)}`] : []),
    `*Order total: PKR ${amount.format(order.total)}*`,
    `*Payment method:* ${order.paymentMethod}`,
    ...(courier || tracking ? ['', ...(courier ? [`*Courier:* ${courier}`] : []), ...(tracking ? [`*Tracking number:* ${tracking}`] : [])] : []),
    '',
    signOff,
  ].join('\n');
}
