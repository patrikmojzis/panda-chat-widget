export function readWidgetEmbedOrigin(headers: Record<string, unknown>): string | undefined {
  const forwarded = headers['x-panda-embed-origin'];
  if (typeof forwarded === 'string') return forwarded;
  return typeof headers.origin === 'string' ? headers.origin : undefined;
}
