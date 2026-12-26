// Домен ссылки задаёт сервер. Host и Origin запроса не используются.
export function getPortalOrigin(): string | undefined {
  const value = process.env.PORTAL_URL?.trim();
  if (!value || /[?#\\\r\n]/.test(value)) {
    return undefined;
  }
  const url = URL.parse(value);
  if (!url || url.username || url.password || url.pathname !== '/') {
    return undefined;
  }
  if (url.protocol === 'https:') {
    return url.origin;
  }
  if (
    url.protocol === 'http:' &&
    process.env.NODE_ENV !== 'production' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  ) {
    return url.origin;
  }
  return undefined;
}
