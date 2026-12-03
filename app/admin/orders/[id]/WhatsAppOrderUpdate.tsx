'use client';

import { useId, useState } from 'react';
import {
  formatOrderUpdate, isOrderUpdateAllowed, normalizePakistaniMobile, orderUpdateTypes, orderWhatsAppLink,
  type OrderForWhatsApp,
} from '@/lib/order-whatsapp';

const fieldClass = 'w-full min-w-0 rounded-lg border border-amber-500/30 bg-zinc-900 p-3 text-zinc-100 focus:outline-none focus:ring-1 focus:ring-amber-400 disabled:opacity-60';

export default function WhatsAppOrderUpdate({ order, busy }: { order: OrderForWhatsApp; busy: boolean }) {
  const id = useId();
  const [template, setTemplate] = useState(order.status);
  const [courier, setCourier] = useState('');
  const [tracking, setTracking] = useState('');
  const [draft, setDraft] = useState<string | null>(null);
  const savedCourier = order.shippingProvider?.trim();
  const savedTracking = order.trackingNumber?.trim();
  const phone = normalizePakistaniMobile(order.customerPhone);
  const generated = formatOrderUpdate(order, {
    shippingProvider: savedCourier || courier,
    trackingNumber: savedTracking || tracking,
  }, template);
  const preview = draft ?? generated;
  const href = orderWhatsAppLink(order.customerPhone, preview);

  return (
    <details className="rounded-2xl border border-emerald-700/50 bg-[#151515] p-3 sm:p-4">
      <summary className="flex w-full cursor-pointer list-none items-center justify-center gap-2 rounded-lg border border-emerald-500/50 bg-[#126447] px-4 py-3 text-center text-sm font-bold text-white hover:bg-[#157653] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 sm:w-fit [&::-webkit-details-marker]:hidden">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5 shrink-0">
          <path d="M12.04 2a9.84 9.84 0 0 0-8.53 14.75L2.12 22l5.37-1.41a9.86 9.86 0 0 0 4.54 1.12h.01A9.86 9.86 0 0 0 12.04 2Zm0 18.04a8.18 8.18 0 0 1-4.17-1.14l-.3-.18-3.18.84.85-3.1-.2-.32a8.17 8.17 0 1 1 7 3.9Zm4.48-6.12c-.25-.12-1.46-.72-1.68-.8-.23-.08-.39-.12-.55.13-.17.24-.64.8-.78.96-.15.17-.29.19-.54.06-.24-.12-1.04-.38-1.98-1.22a7.4 7.4 0 0 1-1.37-1.7c-.14-.25-.01-.38.11-.5.11-.11.25-.29.37-.43.13-.15.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.13-.55-1.34-.76-1.83-.2-.48-.4-.42-.55-.43h-.47c-.17 0-.43.06-.66.31-.22.25-.86.84-.86 2.05s.88 2.38 1 2.54c.13.16 1.74 2.65 4.21 3.72.59.25 1.05.4 1.41.52.59.19 1.13.16 1.55.1.47-.07 1.46-.6 1.66-1.17.21-.58.21-1.07.15-1.17-.06-.11-.23-.17-.47-.3Z" />
        </svg>
        Send WhatsApp Update
      </summary>

      <div className="mt-4 max-w-3xl space-y-3">
        {phone ? (
          <p className="text-sm text-zinc-300">To <span className="font-semibold text-zinc-100">{phone}</span></p>
        ) : (
          <p className="text-sm text-red-300" role="alert">This order does not have a valid Pakistani mobile number.</p>
        )}

        <div>
          <label htmlFor={`${id}-template`} className="mb-1 block text-sm font-semibold text-amber-200">Message type</label>
          <select id={`${id}-template`} value={template} disabled={draft !== null} className={fieldClass} onChange={(event) => setTemplate(event.target.value)}>
            {!orderUpdateTypes.some(({ status }) => status === order.status) && <option value={order.status}>Order Update</option>}
            {orderUpdateTypes.map(({ status, label }) => (
              <option key={status} value={status} disabled={!isOrderUpdateAllowed(order.status, status)}>{label}</option>
            ))}
          </select>
          <p className="mt-1 text-xs text-zinc-400">Available templates follow the saved order status.</p>
        </div>

        {(!savedCourier || !savedTracking) && (
          <fieldset className="grid gap-2 sm:grid-cols-2" disabled={draft !== null}>
            <legend className="mb-1 text-sm font-semibold text-amber-200">Optional tracking for this message</legend>
            {!savedCourier && <label className="block text-sm text-zinc-300">Courier
              <input className={`${fieldClass} mt-1`} maxLength={100} value={courier} onChange={(event) => setCourier(event.target.value)} />
            </label>}
            {!savedTracking && <label className="block text-sm text-zinc-300">Tracking number
              <input className={`${fieldClass} mt-1`} maxLength={100} value={tracking} onChange={(event) => setTracking(event.target.value)} />
            </label>}
          </fieldset>
        )}

        <div>
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
            <label htmlFor={`${id}-preview`} className="text-sm font-semibold text-amber-200">Message preview</label>
            {draft !== null && <button type="button" className="text-sm text-amber-300 underline" onClick={() => setDraft(null)}>Restore template</button>}
          </div>
          <textarea id={`${id}-preview`} rows={10} value={preview} className={`${fieldClass} resize-y`}
            onChange={(event) => setDraft(event.target.value === generated ? null : event.target.value)} />
          {draft !== null && <p className="mt-1 text-xs text-zinc-400">Restore the template to change the message type or tracking fields.</p>}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {href && !busy ? (
            <a href={href} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-[#126447] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#157653]">Open WhatsApp</a>
          ) : (
            <button type="button" disabled className="rounded-lg bg-[#126447] px-4 py-2.5 text-sm font-bold text-white opacity-50">Open WhatsApp</button>
          )}
          <p className="text-xs text-zinc-300">Review the message, then press Send in WhatsApp.</p>
        </div>
      </div>
    </details>
  );
}
