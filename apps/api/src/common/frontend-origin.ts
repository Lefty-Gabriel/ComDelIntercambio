export function frontendOrigin(env = process.env): string | undefined {
  const production = env.NODE_ENV === 'production';
  const configured = env.FRONTEND_URL?.trim() || (production ? '' : 'http://localhost:5174');
  try {
    const url = new URL(configured);
    if (
      url.origin === configured.replace(/\/$/, '') &&
      ['http:', 'https:'].includes(url.protocol) &&
      (!production || (
        url.protocol === 'https:' &&
        !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      ))
    ) return url.origin;
  } catch {
    return undefined;
  }
}
