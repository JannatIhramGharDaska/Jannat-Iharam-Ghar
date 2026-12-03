const REVIEW_WINDOW_MS = 15 * 24 * 60 * 60 * 1_000;

export function reviewDeadline(createdAt: string | Date) {
  const placedAt = typeof createdAt === 'string' ? Date.parse(createdAt) : createdAt.getTime();
  return placedAt + REVIEW_WINDOW_MS;
}

export function isReviewRequestSameOrigin(req: Request) {
  const origin = req.headers.get('origin');
  if (!origin) return true;

  try {
    const url = new URL(req.url);
    const host = req.headers.get('host');
    // Next dev can report localhost in req.url even when the browser requested 127.0.0.1.
    const loopback = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;
    if (process.env.NODE_ENV === 'development' && host && loopback.test(host) && loopback.test(url.host)) {
      return new URL(origin).origin === new URL(`${url.protocol}//${host}`).origin;
    }
    return new URL(origin).origin === url.origin;
  } catch {
    return false;
  }
}
