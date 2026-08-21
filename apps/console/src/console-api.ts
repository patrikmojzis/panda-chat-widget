export type CurrentUser = {
  id: string;
  email: string;
};

export type CurrentWorkspace = {
  id: string;
  name: string;
};

export type CurrentContext = {
  user: CurrentUser;
  workspace: CurrentWorkspace;
};

export type SetupStatus = {
  setupRequired: boolean;
};

export type SetupInput = {
  email: string;
  password: string;
  workspaceName: string;
};

export type LoginInput = {
  email: string;
  password: string;
};

export type ConsoleSite = {
  id: string;
  workspaceId: string;
  name: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ConsoleWidget = {
  id: string;
  siteId: string;
  publicKey: string;
  name: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type WidgetBootstrapConfig = {
  assistant: {
    displayName: string;
    avatarUrl: string | null;
  };
  launcher: {
    label: string;
    icon: 'message';
  };
  welcome: {
    title: string;
    subtitle: string;
  };
  theme: {
    colorMode: 'light' | 'dark' | 'system';
    accent: 'blue';
    radius: 'md';
  };
  locale: 'auto' | 'en' | 'sk' | 'cs';
};

export type ConsoleWidgetInstall = {
  snippetAvailable: boolean;
  snippet: string | null;
};

export type ConsoleWidgetSettings = {
  widget: ConsoleWidget;
  config: WidgetBootstrapConfig;
  install: ConsoleWidgetInstall;
};

export type ConsoleAllowedDomain = {
  id: string;
  widgetId: string;
  domain: string;
  enabled: boolean;
  createdAt: string;
};

export type CreateSiteInput = {
  name: string;
};

export type CreateWidgetInput = {
  name: string;
};

export type UpdateSiteInput = {
  name?: string;
  enabled?: boolean;
};

export type UpdateWidgetSettingsInput = {
  name?: string;
  enabled?: boolean;
  config?: {
    assistant?: {
      displayName?: string;
      avatar?: { pngBase64: string } | null;
    };
    launcher?: {
      label?: string;
      icon?: 'message';
    };
    welcome?: {
      title?: string;
      subtitle?: string;
    };
    theme?: {
      colorMode?: 'light' | 'dark' | 'system';
      accent?: 'blue';
      radius?: 'md';
    };
    locale?: 'auto' | 'en' | 'sk' | 'cs';
  };
};

export type PandaWidgetConnection = {
  status: 'not_configured' | 'configured';
  platformConfigured: boolean;
  gatewayBaseUrl: string | null;
  eventType: string | null;
  clientId: string | null;
  secretConfigured: boolean;
  replyTokenConfigured: boolean;
  replyApiUrl: string | null;
  revision: number | null;
  lastTestStatus: 'success' | 'failed' | null;
  lastTestedAt: string | null;
  lastTestErrorCode: string | null;
  mtls: {
    status: 'disabled' | 'pending' | 'active' | 'rotation_pending';
    active: PandaGatewayMtlsCredentialMetadata | null;
    pending: PandaGatewayMtlsCredentialMetadata | null;
  };
  delivery: {
    queued: number;
    claimed: number;
    sent: number;
    replied: number;
    failed: number;
    latestFailure: { errorCode: string | null; httpStatus: number | null; failedAt: string | null } | null;
  };
  replyToken?: string | null;
};

export type PandaGatewayMtlsCredentialMetadata = {
  id: string;
  caFingerprintSha256: string;
  clientFingerprintSha256: string;
  notBefore: string;
  notAfter: string;
  lastTestStatus: 'success' | 'failed' | null;
  lastTestedAt: string | null;
  lastTestErrorCode: string | null;
};

export type SavePandaWidgetConnectionInput = {
  gatewayBaseUrl: string;
  eventType: string;
  clientId: string;
  clientSecret?: string;
};

export type WidgetIdentityProvider = {
  authPolicy: 'allow-anonymous' | 'require-authenticated';
  platformConfigured: boolean;
  issuer: string | null;
  secretConfigured: boolean;
  previousSecretValidUntil: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  identitySecret?: string | null;
};

export type CreateDomainInput = {
  domain: string;
};

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`API request failed with status ${status}`);
    this.name = 'ApiError';
    this.status = status;
  }
}

type ApiRequestOptions = {
  body?: unknown;
  method?: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT';
};

type SiteListResponse = {
  sites: ConsoleSite[];
};

type SiteResponse = {
  site: ConsoleSite;
};

type WidgetListResponse = {
  widgets: ConsoleWidget[];
};

type WidgetResponse = {
  widget: ConsoleWidget;
};

type WidgetSettingsResponse = ConsoleWidgetSettings;

type DomainListResponse = {
  domains: ConsoleAllowedDomain[];
};

type DomainResponse = {
  domain: ConsoleAllowedDomain;
};

export function getSetupStatus(): Promise<SetupStatus> {
  return apiRequest('/api/auth/setup-status');
}

export function getCurrentContext(): Promise<CurrentContext> {
  return apiRequest('/api/me');
}

export function setupFirstOwner(input: SetupInput): Promise<CurrentContext> {
  return apiRequest('/api/auth/setup', { method: 'POST', body: input });
}

export function login(input: LoginInput): Promise<CurrentContext> {
  return apiRequest('/api/auth/login', { method: 'POST', body: input });
}

export function logout(): Promise<void> {
  return apiRequest('/api/auth/logout', { method: 'POST' });
}

export async function listSites(): Promise<ConsoleSite[]> {
  const response = await apiRequest<SiteListResponse>('/api/console/sites');

  return response.sites;
}

export async function getSite(siteId: string): Promise<ConsoleSite> {
  const response = await apiRequest<SiteResponse>(`/api/console/sites/${encodeURIComponent(siteId)}`);

  return response.site;
}

export async function createSite(input: CreateSiteInput): Promise<ConsoleSite> {
  const response = await apiRequest<SiteResponse>('/api/console/sites', { method: 'POST', body: input });

  return response.site;
}

export async function updateSite(siteId: string, input: UpdateSiteInput): Promise<ConsoleSite> {
  const response = await apiRequest<SiteResponse>(`/api/console/sites/${encodeURIComponent(siteId)}`, {
    method: 'PATCH',
    body: input,
  });

  return response.site;
}

export function deleteSite(siteId: string): Promise<void> {
  return apiRequest(`/api/console/sites/${encodeURIComponent(siteId)}`, { method: 'DELETE' });
}

export async function listWidgets(siteId: string): Promise<ConsoleWidget[]> {
  const response = await apiRequest<WidgetListResponse>(`/api/console/sites/${encodeURIComponent(siteId)}/widgets`);

  return response.widgets;
}

export async function createWidget(siteId: string, input: CreateWidgetInput): Promise<ConsoleWidget> {
  const response = await apiRequest<WidgetResponse>(`/api/console/sites/${encodeURIComponent(siteId)}/widgets`, {
    method: 'POST',
    body: input,
  });

  return response.widget;
}

export function deleteWidget(siteId: string, widgetId: string): Promise<void> {
  return apiRequest(
    `/api/console/sites/${encodeURIComponent(siteId)}/widgets/${encodeURIComponent(widgetId)}`,
    { method: 'DELETE' },
  );
}

export function getWidgetSettings(siteId: string, widgetId: string): Promise<ConsoleWidgetSettings> {
  return apiRequest<WidgetSettingsResponse>(
    `/api/console/sites/${encodeURIComponent(siteId)}/widgets/${encodeURIComponent(widgetId)}/settings`,
  );
}

export function updateWidgetSettings(
  siteId: string,
  widgetId: string,
  input: UpdateWidgetSettingsInput,
): Promise<ConsoleWidgetSettings> {
  return apiRequest<WidgetSettingsResponse>(
    `/api/console/sites/${encodeURIComponent(siteId)}/widgets/${encodeURIComponent(widgetId)}/settings`,
    { method: 'PATCH', body: input },
  );
}

function pandaConnectionPath(siteId: string, widgetId: string): string {
  return `/api/console/sites/${encodeURIComponent(siteId)}/widgets/${encodeURIComponent(widgetId)}/panda-connection`;
}

export function getPandaWidgetConnection(siteId: string, widgetId: string): Promise<PandaWidgetConnection> {
  return apiRequest(pandaConnectionPath(siteId, widgetId));
}

export function savePandaWidgetConnection(
  siteId: string,
  widgetId: string,
  input: SavePandaWidgetConnectionInput,
): Promise<PandaWidgetConnection> {
  return apiRequest(pandaConnectionPath(siteId, widgetId), { method: 'PUT', body: input });
}

export function disconnectPandaWidgetConnection(siteId: string, widgetId: string): Promise<void> {
  return apiRequest(pandaConnectionPath(siteId, widgetId), { method: 'DELETE' });
}

export function testPandaWidgetConnection(siteId: string, widgetId: string): Promise<{ ok: true }> {
  return apiRequest(`${pandaConnectionPath(siteId, widgetId)}/test`, { method: 'POST' });
}

export function generatePendingPandaMtlsCredential(
  siteId: string,
  widgetId: string,
): Promise<PandaWidgetConnection> {
  return apiRequest(`${pandaConnectionPath(siteId, widgetId)}/mtls/pending`, { method: 'POST' });
}

export async function downloadPendingPandaMtlsCa(siteId: string, widgetId: string): Promise<Blob> {
  const response = await fetch(`${pandaConnectionPath(siteId, widgetId)}/mtls/pending/ca.pem`, {
    credentials: 'include',
    headers: { accept: 'application/x-pem-file' },
    method: 'GET',
  });
  if (!response.ok) throw new ApiError(response.status);
  return response.blob();
}

export function testPendingPandaMtlsCredential(siteId: string, widgetId: string): Promise<{ ok: true }> {
  return apiRequest(`${pandaConnectionPath(siteId, widgetId)}/mtls/pending/test`, { method: 'POST' });
}

export function activatePendingPandaMtlsCredential(
  siteId: string,
  widgetId: string,
): Promise<PandaWidgetConnection> {
  return apiRequest(`${pandaConnectionPath(siteId, widgetId)}/mtls/pending/activate`, { method: 'POST' });
}

export function cancelPendingPandaMtlsCredential(siteId: string, widgetId: string): Promise<void> {
  return apiRequest(`${pandaConnectionPath(siteId, widgetId)}/mtls/pending`, { method: 'DELETE' });
}

export function disablePandaMtls(siteId: string, widgetId: string): Promise<void> {
  return apiRequest(`${pandaConnectionPath(siteId, widgetId)}/mtls`, { method: 'DELETE' });
}

export function rotatePandaWidgetReplyToken(siteId: string, widgetId: string): Promise<{ replyToken: string }> {
  return apiRequest(`${pandaConnectionPath(siteId, widgetId)}/reply-token/rotate`, { method: 'POST' });
}

function identityProviderPath(siteId: string, widgetId: string): string {
  return `/api/console/sites/${encodeURIComponent(siteId)}/widgets/${encodeURIComponent(widgetId)}/identity-provider`;
}

export function getWidgetIdentityProvider(siteId: string, widgetId: string): Promise<WidgetIdentityProvider> {
  return apiRequest(identityProviderPath(siteId, widgetId));
}

export function saveWidgetIdentityProvider(
  siteId: string,
  widgetId: string,
  input: { authPolicy: WidgetIdentityProvider['authPolicy']; issuer: string },
): Promise<WidgetIdentityProvider> {
  return apiRequest(identityProviderPath(siteId, widgetId), { method: 'PUT', body: input });
}

export function rotateWidgetIdentitySecret(siteId: string, widgetId: string): Promise<WidgetIdentityProvider> {
  return apiRequest(`${identityProviderPath(siteId, widgetId)}/rotate`, { method: 'POST' });
}

export async function listWidgetDomains(siteId: string, widgetId: string): Promise<ConsoleAllowedDomain[]> {
  const response = await apiRequest<DomainListResponse>(
    `/api/console/sites/${encodeURIComponent(siteId)}/widgets/${encodeURIComponent(widgetId)}/domains`,
  );

  return response.domains;
}

export async function createWidgetDomain(
  siteId: string,
  widgetId: string,
  input: CreateDomainInput,
): Promise<ConsoleAllowedDomain> {
  const response = await apiRequest<DomainResponse>(
    `/api/console/sites/${encodeURIComponent(siteId)}/widgets/${encodeURIComponent(widgetId)}/domains`,
    { method: 'POST', body: input },
  );

  return response.domain;
}

export function deleteWidgetDomain(siteId: string, widgetId: string, domainId: string): Promise<void> {
  return apiRequest(
    `/api/console/sites/${encodeURIComponent(siteId)}/widgets/${encodeURIComponent(widgetId)}/domains/${encodeURIComponent(domainId)}`,
    { method: 'DELETE' },
  );
}

export async function updateWidgetDomain(
  siteId: string,
  widgetId: string,
  domainId: string,
  enabled: boolean,
): Promise<ConsoleAllowedDomain> {
  const response = await apiRequest<DomainResponse>(
    `/api/console/sites/${encodeURIComponent(siteId)}/widgets/${encodeURIComponent(widgetId)}/domains/${encodeURIComponent(domainId)}`,
    { method: 'PATCH', body: { enabled } },
  );

  return response.domain;
}

async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    accept: 'application/json',
  };
  const init: RequestInit = {
    credentials: 'include',
    headers,
    method,
  };

  if (method !== 'GET') {
    headers['x-panda-csrf'] = '1';
  }

  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  const response = await fetch(path, init);

  if (!response.ok) {
    throw new ApiError(response.status);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}
