'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { consentEvent, trackView } from './storefront-tracking';
import { readConsent } from './tracking-config';
import type { CommerceAmounts } from './commerce-measurement';

function subscribe(update: () => void) {
  window.addEventListener(consentEvent, update);
  window.addEventListener('focus', update);
  return () => {
    window.removeEventListener(consentEvent, update);
    window.removeEventListener('focus', update);
  };
}

function snapshot() {
  const consent = readConsent(document.cookie);
  return consent ? String(Number(consent.analytics)) + Number(consent.marketing) : '';
}

export function useTrackingPreferences() {
  return useSyncExternalStore(subscribe, snapshot, () => '');
}

export function useCommerceView(event: 'product' | 'cart' | 'checkout', measurement?: CommerceAmounts, key = event as string) {
  const preferences = useTrackingPreferences();
  const visit = useRef({ key, sent: new Set<'ga' | 'meta'>() });
  useEffect(() => {
    if (visit.current.key !== key) visit.current = { key, sent: new Set() };
    if (preferences && measurement?.items.length) trackView(event, visit.current.sent, measurement);
  }, [event, key, measurement, preferences]);
}
