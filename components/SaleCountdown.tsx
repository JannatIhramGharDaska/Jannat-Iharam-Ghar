'use client';

import { useEffect, useState } from 'react';

export default function SaleCountdown({ end }: { end: string }) {
  const [seconds, setSeconds] = useState<number>();
  useEffect(() => {
    const tick = () => setSeconds(Math.max(0, Math.ceil((+new Date(end) - Date.now()) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [end]);
  if (seconds === undefined) return null;
  if (seconds === 0) return <p className="text-sm">Sale ended</p>;
  const days = Math.floor(seconds / 86400);
  const clock = [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, '0')).join(':');
  return <p className="text-sm font-semibold tabular-nums text-[#FFD76A]">Ends in {days > 0 && days + 'd '}{clock}</p>;
}
