'use client';

import { useRef, useState } from 'react';
import { Copy, MessageCircle } from 'lucide-react';
import { formatReviewRequestDraft, formatReviewRequestMessage, normalizePakistaniMobile, orderWhatsAppLink } from '@/lib/order-whatsapp';
import { reviewDeadline } from '@/lib/review-invite';

type Invitation = {
  generationCount: number;
  lastGeneratedAt: string | null;
  expiresAt: string;
};

type Props = {
  order: { status: string; createdAt: string; orderNumber: string; customerName: string; customerPhone: string };
  item: {
    id: string;
    product: { name: string };
    reviewInvite: (Invitation & { usedAt: string | null }) | null;
    review: { rating: number; status: string } | null;
  };
  busy: boolean;
};

const secondary = 'inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-amber-500/40 px-3 py-2 text-sm font-semibold text-amber-200 hover:bg-amber-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300 disabled:opacity-50 sm:w-auto';
const inputClass = 'w-full min-w-0 rounded-lg border border-amber-500/30 bg-zinc-900 p-3 text-sm text-zinc-100 focus:outline-none focus:ring-1 focus:ring-amber-400';

export default function OrderItemReviewActions({ order, item, busy }: Props) {
  const [generated, setGenerated] = useState<(Invitation & { reviewUrl: string }) | null>(null);
  const [generating, setGenerating] = useState(false);
  const generationLock = useRef(false);
  const linkInput = useRef<HTMLInputElement>(null);
  const [copyStatus, setCopyStatus] = useState('');
  const [error, setError] = useState('');
  const [showDraft, setShowDraft] = useState(false);
  const [draft, setDraft] = useState('');

  const saved = item.reviewInvite;
  const latest = generated && generated.generationCount >= (saved?.generationCount ?? 0) ? generated : null;
  const invite = latest ?? saved;
  const eligible = order.status === 'Delivered' && !item.review && !saved?.usedAt && Date.now() < reviewDeadline(order.createdAt);
  const reviewUrl = eligible && latest && Date.now() < Date.parse(latest.expiresAt) ? latest.reviewUrl : null;
  const phone = normalizePakistaniMobile(order.customerPhone);
  const whatsapp = reviewUrl && draft.trim() ? orderWhatsAppLink(order.customerPhone, formatReviewRequestMessage(draft, reviewUrl)) : null;

  async function generate() {
    if (!eligible || busy || generationLock.current) return;
    generationLock.current = true;
    setGenerating(true);
    setError('');
    setCopyStatus('');
    setGenerated(null);
    setShowDraft(false);
    try {
      const response = await fetch('/api/reviews/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderItemId: item.id }),
      });
      const data = await response.json();
      if (!response.ok || typeof data.reviewUrl !== 'string') throw new Error(data.error || 'Could not generate review link.');
      setGenerated(data);
      setDraft(formatReviewRequestDraft(order, item.product.name));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate review link.');
    } finally {
      setGenerating(false);
      generationLock.current = false;
    }
  }

  async function copy() {
    if (!reviewUrl) return;
    try {
      await navigator.clipboard.writeText(reviewUrl);
      setCopyStatus('Review link copied.');
    } catch {
      linkInput.current?.focus();
      linkInput.current?.select();
      setCopyStatus('Link selected. Copy it using your device’s copy command.');
    }
  }

  return (
    <div className="space-y-2 text-sm">
      <div className="space-y-1 text-xs text-zinc-300">
        {invite ? <p>Review links generated: {invite.generationCount}{invite.lastGeneratedAt && ` · ${new Date(invite.lastGeneratedAt).toLocaleString()}`}</p> : <p>Review link not generated yet.</p>}
        {saved?.usedAt && <p className="text-amber-300">Review link used</p>}
        {item.review && <p>Review received: {item.review.rating}/5 · {item.review.status}</p>}
        {!item.review && !saved?.usedAt && !eligible && (
          <p>{order.status === 'Delivered' ? 'The 15-day review period has ended.' : 'Review links are available after delivery.'}</p>
        )}
      </div>

      {eligible && (
        <>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={generate} disabled={busy || generating} className={secondary}>
              {generating ? 'Generating…' : 'Generate Review Link'}
            </button>
            {reviewUrl && <>
              <button type="button" onClick={copy} disabled={busy} className={secondary}>
                <Copy aria-hidden="true" size={16} /> Copy Review Link
              </button>
              <button type="button" aria-expanded={showDraft} onClick={() => setShowDraft(!showDraft)} disabled={busy}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-800 px-3 py-2 font-semibold text-white hover:bg-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300 disabled:opacity-50 sm:w-auto">
                <MessageCircle aria-hidden="true" size={17} /> Send Review Request via WhatsApp
              </button>
            </>}
          </div>
          {invite && <p className="text-xs text-zinc-400">Generating another link replaces the previous one.</p>}
          {error && <p role="alert" className="text-red-300">{error}</p>}
          {reviewUrl && <>
            <label className="block text-xs text-zinc-300">
              Review link
              <input ref={linkInput} className={`${inputClass} mt-1`} type="url" readOnly value={reviewUrl} />
            </label>
            {copyStatus && <p role="status" className="text-xs text-emerald-300">{copyStatus}</p>}
            {showDraft && (
              <div className="space-y-2 rounded-lg border border-emerald-700/50 p-3">
                {phone ? <p className="text-xs text-zinc-300">To {phone}</p> : <p role="alert" className="text-xs text-red-300">This order has no valid Pakistani mobile number.</p>}
                <label className="block font-semibold text-amber-200">Review request message
                  <textarea className={`${inputClass} mt-1 resize-y`} rows={5} value={draft} onChange={(event) => setDraft(event.target.value)} />
                </label>
                <p className="text-xs text-zinc-400">The review link above is added to your message. Press Send in WhatsApp when ready.</p>
                {whatsapp && !busy ? (
                  <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-lg bg-emerald-800 px-4 py-2 font-bold text-white hover:bg-emerald-700">Open WhatsApp</a>
                ) : <button type="button" className={secondary} disabled>Open WhatsApp</button>}
              </div>
            )}
          </>}
        </>
      )}
    </div>
  );
}
