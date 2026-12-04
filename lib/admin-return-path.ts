export function adminReturnPath(value: unknown) {
  if (typeof value !== 'string') return '/admin/dashboard';
  return /^(?:\/admin\/(?:dashboard|notifications)|\/admin\/orders\/[a-zA-Z0-9_-]{1,128})$/.test(value)
    ? value
    : '/admin/dashboard';
}
