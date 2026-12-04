'use client';

import { useEffect, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { canTrackUrl, gaId, metaId } from '@/lib/tracking-config';
import { saveTrackingConsent, trackPage } from '@/lib/storefront-tracking';
import { useTrackingPreferences } from '@/lib/use-storefront-tracking';

const button = 'min-h-11 rounded-lg border border-[#8f6a30] px-3 text-sm font-semibold text-[#f5d480] hover:bg-[#2b2113] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f5d480]';
const primary = 'min-h-11 rounded-lg bg-[#f5d480] px-3 text-sm font-bold text-[#17110a] hover:bg-[#ffe4a1] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f5d480]';

export default function TrackingPreferences() {
  const pathname = usePathname();
  const query = useSearchParams();
  const preference = useTrackingPreferences();
  const [eligible, setEligible] = useState(false);
  const [customize, setCustomize] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setEligible(Boolean((gaId || metaId) && canTrackUrl(new URL(window.location.href))));
    if (gaId || metaId) trackPage();
  }, [pathname, query, preference]);

  if (!eligible) return null;
  function save(nextAnalytics: boolean, nextMarketing: boolean) {
    try {
      saveTrackingConsent({ analytics: Boolean(gaId && nextAnalytics), marketing: Boolean(metaId && nextMarketing) });
      setCustomize(false);
    } catch {
      setError('Your choices could not be saved. Optional tracking stays off without permission.');
    }
  }
  function open() {
    setAnalytics(preference[0] === '1');
    setMarketing(preference[1] === '1');
    setCustomize(true);
  }

  if (preference && !customize) return (
    <div className="mx-auto w-full max-w-7xl px-4 text-right sm:px-6">
      <button type="button" onClick={open} className="min-h-11 text-xs font-medium text-[#e7cc8a] underline underline-offset-4">
        Cookie preferences
      </button>
    </div>
  );

  return (
    <section aria-labelledby="tracking-preferences-heading" className="border-b border-[#72572b] bg-[#11100d] text-[#eee8dc]">
      <div className="mx-auto max-w-7xl space-y-3 px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
          <div>
            <h2 id="tracking-preferences-heading" className="text-sm font-bold text-[#f5d480]">Cookie preferences</h2>
            <p className="text-sm">Choose whether to allow optional analytics and marketing cookies.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} onClick={() => save(true, true)}>Accept</button>
            <button type="button" className={button} onClick={() => save(false, false)}>Reject</button>
            {!customize && <button type="button" className={button} onClick={open}>Customize</button>}
          </div>
        </div>
        {customize && <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <legend className="sr-only">Optional cookies</legend>
          {gaId && <label className="flex min-h-11 items-center gap-2 text-sm"><input className="accent-[#f5d480]" type="checkbox" checked={analytics} onChange={(event) => setAnalytics(event.target.checked)} /> Analytics</label>}
          {metaId && <label className="flex min-h-11 items-center gap-2 text-sm"><input className="accent-[#f5d480]" type="checkbox" checked={marketing} onChange={(event) => setMarketing(event.target.checked)} /> Marketing</label>}
          <button type="button" className={primary} onClick={() => save(analytics, marketing)}>Save choices</button>
          <button type="button" className={button} onClick={() => setCustomize(false)}>Cancel</button>
        </fieldset>}
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      </div>
    </section>
  );
}
