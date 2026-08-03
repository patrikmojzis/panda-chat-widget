export type PandaGatewayUrlValidationResult =
  | { valid: true; baseUrl: string }
  | { valid: false; reason: 'invalid_gateway_base_url' };

export function normalizePandaGatewayBaseUrl(value: unknown): PandaGatewayUrlValidationResult {
  if (typeof value !== 'string') return { valid: false, reason: 'invalid_gateway_base_url' };

  try {
    const parsed = new URL(value.trim());
    if (
      parsed.protocol !== 'https:' ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.search !== '' ||
      parsed.hash !== '' ||
      parsed.port === '0'
    ) {
      return { valid: false, reason: 'invalid_gateway_base_url' };
    }

    parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return { valid: true, baseUrl: parsed.toString().replace(/\/$/, '') };
  } catch {
    return { valid: false, reason: 'invalid_gateway_base_url' };
  }
}

export function appendPandaGatewayPath(baseUrl: string, path: '/oauth/token' | '/v1/events'): URL {
  return new URL(`${baseUrl.replace(/\/$/, '')}${path}`);
}
