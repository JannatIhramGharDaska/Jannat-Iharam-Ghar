'use client';

import { useState } from 'react';

export default function PromotionImage({ slot, onUpload }: {
  slot: 'sale-banner' | 'variant-image';
  onUpload: (url: string) => void;
}) {
  const [status, setStatus] = useState('');
  return (
    <label className="block text-sm">
      Upload image
      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
        className="block w-full" disabled={status === 'Uploading…'}
        onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          if (!file) return;
          event.currentTarget.value = '';
          setStatus('Uploading…');
          try {
            const form = new FormData();
            form.set('file', file);
            form.set('slot', slot + ':' + crypto.randomUUID());
            const response = await fetch('/api/media', { method: 'POST', body: form });
            const data = await response.json();
            if (!response.ok || !data.asset?.url) throw new Error(data.error || 'Upload failed.');
            onUpload(data.asset.url);
            setStatus('Image ready');
          } catch (error) {
            setStatus(error instanceof Error ? error.message : 'Upload failed.');
          }
        }} />
      <span role="status">{status}</span>
    </label>
  );
}
