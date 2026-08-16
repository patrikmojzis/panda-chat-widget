import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { rmSync } from 'node:fs';

const CACHE_DIR = '/tmp/pcw-r6-vite-test-cache-' + process.pid;
let vite;
let appMod, apiMod;

before(async () => {
  vite = await createServer({
    configFile: new URL('../vite.config.ts', import.meta.url).pathname,
    server: { middlewareMode: true },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    cacheDir: CACHE_DIR,
    logLevel: 'silent',
  });
  appMod = await vite.ssrLoadModule('/src/App.tsx');
  apiMod = await vite.ssrLoadModule('/src/console-api.ts');
});

after(async () => {
  if (vite) await vite.close();
  try { rmSync(CACHE_DIR, { recursive: true, force: true }); } catch {}
});

// ═══════════════════════════════════════════════════════════════
// Route parser
// ═══════════════════════════════════════════════════════════════
describe('parseConsoleRoute (real production export)', () => {
  test('/ → sites', () => assert.deepEqual(appMod.parseConsoleRoute('/console'), { page: 'sites' }));
  test('/console/ → sites', () => assert.deepEqual(appMod.parseConsoleRoute('/console/'), { page: 'sites' }));
  test('/console/sites → sites', () => assert.deepEqual(appMod.parseConsoleRoute('/console/sites'), { page: 'sites' }));
  test('/console/sites/new → createSite', () => assert.deepEqual(appMod.parseConsoleRoute('/console/sites/new'), { page: 'createSite' }));
  test('/console/sites/abc → siteDetail', () => assert.deepEqual(appMod.parseConsoleRoute('/console/sites/abc'), { page: 'siteDetail', siteId: 'abc' }));
  test('encoded siteId', () => assert.deepEqual(appMod.parseConsoleRoute('/console/sites/foo%20%2F%20%C5%BE'), { page: 'siteDetail', siteId: 'foo / ž' }));
  test('malformed percent fallback', () => assert.deepEqual(appMod.parseConsoleRoute('/console/sites/%ZZ'), { page: 'siteDetail', siteId: '%ZZ' }));
  test('create widget', () => assert.deepEqual(appMod.parseConsoleRoute('/console/sites/s1/widgets/new'), { page: 'createWidget', siteId: 's1' }));
  test('widget detail', () => assert.deepEqual(appMod.parseConsoleRoute('/console/sites/s1/widgets/w2'), { page: 'widgetDetail', siteId: 's1', widgetId: 'w2' }));
  test('unknown → notFound', () => assert.deepEqual(appMod.parseConsoleRoute('/console/unknown'), { page: 'notFound' }));
  test('/other → notFound', () => assert.deepEqual(appMod.parseConsoleRoute('/other'), { page: 'notFound' }));
});

// ═══════════════════════════════════════════════════════════════
// Site detail page seam
// ═══════════════════════════════════════════════════════════════
describe('loadSiteDetailPageState', () => {
  const siteFix = Object.freeze({ id: 's1', name: 'Test Site', createdAt: '2026-01-01T00:00:00Z' });
  const widgetsFix = Object.freeze([Object.freeze({ id: 'w1', name: 'W', publicKey: 'pk-abc' })]);
  test('ready with identity-preserved fixtures', async () => {
    const calls = [];
    const result = await appMod.loadSiteDetailPageState('s1', {
      getSite: async (id) => { calls.push(['getSite', id]); return siteFix; },
      listWidgets: async (id) => { calls.push(['listWidgets', id]); return widgetsFix; },
    }, () => true);
    assert.deepEqual(calls, [['getSite', 's1'], ['listWidgets', 's1']]);
    assert.equal(result.status, 'ready');
    assert.equal(result.site, siteFix);
    assert.equal(result.widgets, widgetsFix);
  });
  test('404 from getSite → notFound', async () => {
    const r = await appMod.loadSiteDetailPageState('s1', {
      getSite: async () => { throw new apiMod.ApiError(404, ''); },
      listWidgets: async () => [],
    }, () => true);
    assert.deepEqual(r, { status: 'notFound' });
  });
  test('generic error → error', async () => {
    const r = await appMod.loadSiteDetailPageState('s1', {
      getSite: async () => { throw new Error('net'); },
      listWidgets: async () => [],
    }, () => true);
    assert.deepEqual(r, { status: 'error' });
  });
  test('stale success → null', async () => {
    assert.equal(await appMod.loadSiteDetailPageState('s1', { getSite: async () => siteFix, listWidgets: async () => widgetsFix }, () => false), null);
  });
  test('stale error → null', async () => {
    assert.equal(await appMod.loadSiteDetailPageState('s1', { getSite: async () => { throw new apiMod.ApiError(404, ''); }, listWidgets: async () => [] }, () => false), null);
  });
});

// ═══════════════════════════════════════════════════════════════
// Create widget page seam
// ═══════════════════════════════════════════════════════════════
describe('loadCreateWidgetPageState', () => {
  const siteFix = Object.freeze({ id: 's1', name: 'Test', createdAt: '2026-01-01T00:00:00Z' });
  test('ready', async () => { const r = await appMod.loadCreateWidgetPageState('s1', { getSite: async () => siteFix }, () => true); assert.equal(r.status, 'ready'); assert.equal(r.site, siteFix); });
  test('404 → notFound', async () => { assert.deepEqual(await appMod.loadCreateWidgetPageState('s1', { getSite: async () => { throw new apiMod.ApiError(404, ''); } }, () => true), { status: 'notFound' }); });
  test('current generic rejection returns error', async () => { assert.deepEqual(await appMod.loadCreateWidgetPageState('s1', { getSite: async () => { throw new Error('net'); } }, () => true), { status: 'error' }); });
  test('stale generic rejection returns null', async () => { assert.equal(await appMod.loadCreateWidgetPageState('s1', { getSite: async () => { throw new Error('net'); } }, () => false), null); });
  test('stale 404 rejection returns null', async () => { assert.equal(await appMod.loadCreateWidgetPageState('s1', { getSite: async () => { throw new apiMod.ApiError(404, ''); } }, () => false), null); });
  test('stale success returns null', async () => { assert.equal(await appMod.loadCreateWidgetPageState('s1', { getSite: async () => siteFix }, () => false), null); });
});

describe('submitCreateWidgetPage', () => {
  test('success navigates to site detail', async () => {
    const nav = [];
    const r = await appMod.submitCreateWidgetPage('s / ž', 'My Widget', {
      createWidget: async (sid, inp) => { assert.equal(sid, 's / ž'); assert.deepEqual(inp, { name: 'My Widget' }); },
    }, (p) => nav.push(p));
    assert.equal(r, 'created'); assert.deepEqual(nav, ['/console/sites/s / ž']);
  });
  test('404 returns notFound, no navigation', async () => { const nav = []; const r = await appMod.submitCreateWidgetPage('s1', 'W', { createWidget: async () => { throw new apiMod.ApiError(404, ''); } }, (p) => nav.push(p)); assert.equal(r, 'notFound'); assert.deepEqual(nav, []); });
  test('generic error returns error, no navigation', async () => { const nav = []; const r = await appMod.submitCreateWidgetPage('s1', 'W', { createWidget: async () => { throw new Error('fail'); } }, (p) => nav.push(p)); assert.equal(r, 'error'); assert.deepEqual(nav, []); });
});

// ═══════════════════════════════════════════════════════════════
// ConsoleRouteView: exact key and all props across three tuples
// ═══════════════════════════════════════════════════════════════
describe('ConsoleRouteView: exact widget-settings key and props across two-dimensional tuples', () => {
  const callback = () => {};
  test('widget-detail produces exact key and props', () => {
    const el1 = appMod.ConsoleRouteView({ route: { page: 'widgetDetail', siteId: 'site-a', widgetId: 'widget-shared' }, onNavigate: callback });
    const el2 = appMod.ConsoleRouteView({ route: { page: 'widgetDetail', siteId: 'site-b', widgetId: 'widget-shared' }, onNavigate: callback });
    const el3 = appMod.ConsoleRouteView({ route: { page: 'widgetDetail', siteId: 'site-a', widgetId: 'widget-other' }, onNavigate: callback });
    assert.equal(el1.key, JSON.stringify(['site-a', 'widget-shared']));
    assert.equal(el2.key, JSON.stringify(['site-b', 'widget-shared']));
    assert.equal(el3.key, JSON.stringify(['site-a', 'widget-other']));
    assert.notEqual(el1.key, el2.key); assert.notEqual(el1.key, el3.key); assert.notEqual(el2.key, el3.key);
    // All props on all tuples
    assert.equal(el1.props.siteId, 'site-a'); assert.equal(el1.props.widgetId, 'widget-shared'); assert.equal(el1.props.onNavigate, callback);
    assert.equal(el2.props.siteId, 'site-b'); assert.equal(el2.props.widgetId, 'widget-shared'); assert.equal(el2.props.onNavigate, callback);
    assert.equal(el3.props.siteId, 'site-a'); assert.equal(el3.props.widgetId, 'widget-other'); assert.equal(el3.props.onNavigate, callback);
  });
});

test('Sites route renders a stable programmatic heading focus target', () => {
  const markup = renderToStaticMarkup(createElement(appMod.ConsoleRouteView, {
    route: { page: 'sites' },
    onNavigate: () => {},
  }));
  const headings = [...markup.matchAll(/<h2\b[^>]*>Sites<\/h2>/g)];
  assert.equal(headings.length, 1);
  assert.match(headings[0][0], /\bid="sites-title"/);
  assert.match(headings[0][0], /\btabindex="-1"/);
});

// ═══════════════════════════════════════════════════════════════
// API request table with special-character IDs, exact sentinels,
// per-function 404, bodylessness, and global traps
// ═══════════════════════════════════════════════════════════════
describe('console-api request contracts via fake fetch', { concurrency: false }, () => {
  // Save originals
  const savedFetchDesc = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
  const savedLSDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const savedSSDesc = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const hadDocument = 'document' in globalThis;
  const savedDocDesc = hadDocument ? Object.getOwnPropertyDescriptor(globalThis, 'document') : undefined;
  const savedCookieDesc = hadDocument && globalThis.document ? Object.getOwnPropertyDescriptor(globalThis.document, 'cookie') : undefined;

  function installTraps() {
    Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('localStorage accessed'); }, configurable: true });
    Object.defineProperty(globalThis, 'sessionStorage', { get() { throw new Error('sessionStorage accessed'); }, configurable: true });
    // Ensure document exists with a throwing cookie
    if (!('document' in globalThis)) {
      Object.defineProperty(globalThis, 'document', { value: {}, writable: true, configurable: true });
    }
    Object.defineProperty(globalThis.document, 'cookie', {
      get() { throw new Error('document.cookie accessed'); },
      set() { throw new Error('document.cookie written'); },
      configurable: true,
    });
  }

  function restoreTraps() {
    // Restore localStorage
    if (savedLSDesc) Object.defineProperty(globalThis, 'localStorage', savedLSDesc);
    else delete globalThis.localStorage;
    // Restore sessionStorage
    if (savedSSDesc) Object.defineProperty(globalThis, 'sessionStorage', savedSSDesc);
    else delete globalThis.sessionStorage;
    // Restore document/cookie
    if (hadDocument) {
      if (savedDocDesc) Object.defineProperty(globalThis, 'document', savedDocDesc);
      if (globalThis.document && savedCookieDesc) Object.defineProperty(globalThis.document, 'cookie', savedCookieDesc);
      else if (globalThis.document) delete globalThis.document.cookie;
    } else {
      delete globalThis.document;
    }
  }

  after(() => {
    if (savedFetchDesc) Object.defineProperty(globalThis, 'fetch', savedFetchDesc);
    restoreTraps();
  });

  function installFakeFetch(responseBody, status = 200) {
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
      calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body, credentials: init.credentials });
      return new Response(status === 204 ? null : JSON.stringify(responseBody), { status, headers: { 'content-type': 'application/json' } });
    };
    return calls;
  }

  function installIdentityFakeFetch(responseBody, status = 200) {
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
      calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body, credentials: init.credentials });
      const response = new Response(status === 204 ? null : JSON.stringify(responseBody), { status, headers: { 'content-type': 'application/json' } });
      if (status !== 204) Object.defineProperty(response, 'json', { value: async () => responseBody });
      return response;
    };
    return calls;
  }

  // Sentinel objects for exact identity checks
  const SITE_SENTINEL = Object.freeze({ id: 'site-sentinel', name: 'Site / ž', createdAt: '2026-01-01T00:00:00Z' });
  const WIDGET_SENTINEL = Object.freeze({ id: 'widget-sentinel', name: 'Widget / 漢', publicKey: 'pk-漢' });
  const DOMAIN_SENTINEL = Object.freeze({ id: 'domain-sentinel', domain: 'example.com', createdAt: '2026-01-01T00:00:00Z' });
  const CONTEXT_SENTINEL = Object.freeze({ user: Object.freeze({ email: 'a@b.c' }), workspace: Object.freeze({ name: 'W / ž' }) });
  const SETTINGS_SENTINEL = Object.freeze({ widget: {}, config: {}, install: {} });
  const PANDA_CONNECTION_SENTINEL = Object.freeze({ status: 'configured', secretConfigured: true, replyTokenConfigured: true });
  const PANDA_TEST_SENTINEL = Object.freeze({ ok: true });
  const PANDA_TOKEN_SENTINEL = Object.freeze({ replyToken: 'pcwr_once' });

  const SETUP_STATUS_RESPONSE = Object.freeze({ setupRequired: false });
  const SITE_LIST_RESPONSE = Object.freeze({ sites: Object.freeze([SITE_SENTINEL]) });
  const SITE_RESPONSE = Object.freeze({ site: SITE_SENTINEL });
  const WIDGET_LIST_RESPONSE = Object.freeze({ widgets: Object.freeze([WIDGET_SENTINEL]) });
  const WIDGET_RESPONSE = Object.freeze({ widget: WIDGET_SENTINEL });
  const DOMAIN_LIST_RESPONSE = Object.freeze({ domains: Object.freeze([DOMAIN_SENTINEL]) });
  const DOMAIN_RESPONSE = Object.freeze({ domain: DOMAIN_SENTINEL });

  const table = [
    { fn: 'getSetupStatus', args: [], method: 'GET', path: '/api/auth/setup-status', response: SETUP_STATUS_RESPONSE, expectedIdentity: SETUP_STATUS_RESPONSE, exactResult: (r) => { assert.equal(r.setupRequired, false); } },
    { fn: 'getCurrentContext', args: [], method: 'GET', path: '/api/me', response: CONTEXT_SENTINEL, expectedIdentity: CONTEXT_SENTINEL, exactResult: (r) => { assert.deepEqual(r, CONTEXT_SENTINEL); } },
    { fn: 'setupFirstOwner', args: [{ email: 'a@b.c', password: 'x', workspaceName: 'W' }], method: 'POST', path: '/api/auth/setup', hasBody: true, expectedBody: { email: 'a@b.c', password: 'x', workspaceName: 'W' }, response: CONTEXT_SENTINEL, expectedIdentity: CONTEXT_SENTINEL, exactResult: (r) => { assert.deepEqual(r, CONTEXT_SENTINEL); } },
    { fn: 'login', args: [{ email: 'a@b.c', password: 'x' }], method: 'POST', path: '/api/auth/login', hasBody: true, expectedBody: { email: 'a@b.c', password: 'x' }, response: CONTEXT_SENTINEL, expectedIdentity: CONTEXT_SENTINEL, exactResult: (r) => { assert.deepEqual(r, CONTEXT_SENTINEL); } },
    { fn: 'logout', args: [], method: 'POST', path: '/api/auth/logout', status: 204, expectedIdentity: undefined, exactResult: (r) => { assert.equal(r, undefined); } },
    { fn: 'listSites', args: [], method: 'GET', path: '/api/console/sites', response: SITE_LIST_RESPONSE, expectedIdentity: SITE_LIST_RESPONSE.sites, exactResult: (r) => { assert.deepEqual(r[0], SITE_SENTINEL); assert.equal(r.length, 1); } },
    { fn: 'getSite', args: ['site / ž'], method: 'GET', path: '/api/console/sites/site%20%2F%20%C5%BE', response: SITE_RESPONSE, expectedIdentity: SITE_SENTINEL, exactResult: (r) => { assert.deepEqual(r, SITE_SENTINEL); assert.equal(r.id, 'site-sentinel'); } },
    { fn: 'createSite', args: [{ name: 'S' }], method: 'POST', path: '/api/console/sites', hasBody: true, expectedBody: { name: 'S' }, response: SITE_RESPONSE, expectedIdentity: SITE_SENTINEL, exactResult: (r) => { assert.deepEqual(r, SITE_SENTINEL); assert.equal(r.id, 'site-sentinel'); } },
    { fn: 'updateSite', args: ['site / ž', { name: 'Renamed', enabled: false }], method: 'PATCH', path: '/api/console/sites/site%20%2F%20%C5%BE', hasBody: true, expectedBody: { name: 'Renamed', enabled: false }, response: SITE_RESPONSE, expectedIdentity: SITE_SENTINEL, exactResult: (r) => { assert.deepEqual(r, SITE_SENTINEL); } },
    { fn: 'deleteSite', args: ['site / ž'], method: 'DELETE', path: '/api/console/sites/site%20%2F%20%C5%BE', status: 204, expectedIdentity: undefined, exactResult: (r) => { assert.equal(r, undefined); } },
    { fn: 'listWidgets', args: ['site / ž'], method: 'GET', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets', response: WIDGET_LIST_RESPONSE, expectedIdentity: WIDGET_LIST_RESPONSE.widgets, exactResult: (r) => { assert.deepEqual(r[0], WIDGET_SENTINEL); assert.equal(r.length, 1); } },
    { fn: 'createWidget', args: ['site / ž', { name: 'W' }], method: 'POST', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets', hasBody: true, expectedBody: { name: 'W' }, response: WIDGET_RESPONSE, expectedIdentity: WIDGET_SENTINEL, exactResult: (r) => { assert.deepEqual(r, WIDGET_SENTINEL); assert.equal(r.id, 'widget-sentinel'); } },
    { fn: 'deleteWidget', args: ['site / ž', 'widget / 漢'], method: 'DELETE', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2', status: 204, expectedIdentity: undefined, exactResult: (r) => { assert.equal(r, undefined); } },
    { fn: 'getWidgetSettings', args: ['site / ž', 'widget / 漢'], method: 'GET', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/settings', response: SETTINGS_SENTINEL, expectedIdentity: SETTINGS_SENTINEL, exactResult: (r) => { assert.deepEqual(r, SETTINGS_SENTINEL); } },
    { fn: 'updateWidgetSettings', args: ['site / ž', 'widget / 漢', { name: 'N' }], method: 'PATCH', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/settings', hasBody: true, expectedBody: { name: 'N' }, response: SETTINGS_SENTINEL, expectedIdentity: SETTINGS_SENTINEL, exactResult: (r) => { assert.deepEqual(r, SETTINGS_SENTINEL); } },
    { fn: 'getPandaWidgetConnection', args: ['site / ž', 'widget / 漢'], method: 'GET', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/panda-connection', response: PANDA_CONNECTION_SENTINEL, expectedIdentity: PANDA_CONNECTION_SENTINEL, exactResult: (r) => { assert.equal(r.secretConfigured, true); } },
    { fn: 'savePandaWidgetConnection', args: ['site / ž', 'widget / 漢', { gatewayBaseUrl: 'https://gw.example', eventType: 'widget.message', clientId: 'client', clientSecret: 'write-only' }], method: 'PUT', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/panda-connection', hasBody: true, expectedBody: { gatewayBaseUrl: 'https://gw.example', eventType: 'widget.message', clientId: 'client', clientSecret: 'write-only' }, response: PANDA_CONNECTION_SENTINEL, expectedIdentity: PANDA_CONNECTION_SENTINEL, exactResult: (r) => { assert.equal(r.status, 'configured'); } },
    { fn: 'disconnectPandaWidgetConnection', args: ['site / ž', 'widget / 漢'], method: 'DELETE', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/panda-connection', status: 204, expectedIdentity: undefined, exactResult: (r) => { assert.equal(r, undefined); } },
    { fn: 'testPandaWidgetConnection', args: ['site / ž', 'widget / 漢'], method: 'POST', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/panda-connection/test', response: PANDA_TEST_SENTINEL, expectedIdentity: PANDA_TEST_SENTINEL, exactResult: (r) => { assert.equal(r.ok, true); } },
    { fn: 'generatePendingPandaMtlsCredential', args: ['site / ž', 'widget / 漢'], method: 'POST', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/panda-connection/mtls/pending', response: PANDA_CONNECTION_SENTINEL, expectedIdentity: PANDA_CONNECTION_SENTINEL, exactResult: (r) => { assert.equal(r.status, 'configured'); } },
    { fn: 'testPendingPandaMtlsCredential', args: ['site / ž', 'widget / 漢'], method: 'POST', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/panda-connection/mtls/pending/test', response: PANDA_TEST_SENTINEL, expectedIdentity: PANDA_TEST_SENTINEL, exactResult: (r) => { assert.equal(r.ok, true); } },
    { fn: 'activatePendingPandaMtlsCredential', args: ['site / ž', 'widget / 漢'], method: 'POST', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/panda-connection/mtls/pending/activate', response: PANDA_CONNECTION_SENTINEL, expectedIdentity: PANDA_CONNECTION_SENTINEL, exactResult: (r) => { assert.equal(r.status, 'configured'); } },
    { fn: 'cancelPendingPandaMtlsCredential', args: ['site / ž', 'widget / 漢'], method: 'DELETE', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/panda-connection/mtls/pending', status: 204, expectedIdentity: undefined, exactResult: (r) => { assert.equal(r, undefined); } },
    { fn: 'disablePandaMtls', args: ['site / ž', 'widget / 漢'], method: 'DELETE', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/panda-connection/mtls', status: 204, expectedIdentity: undefined, exactResult: (r) => { assert.equal(r, undefined); } },
    { fn: 'rotatePandaWidgetReplyToken', args: ['site / ž', 'widget / 漢'], method: 'POST', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/panda-connection/reply-token/rotate', response: PANDA_TOKEN_SENTINEL, expectedIdentity: PANDA_TOKEN_SENTINEL, exactResult: (r) => { assert.equal(r.replyToken, 'pcwr_once'); } },
    { fn: 'listWidgetDomains', args: ['site / ž', 'widget / 漢'], method: 'GET', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/domains', response: DOMAIN_LIST_RESPONSE, expectedIdentity: DOMAIN_LIST_RESPONSE.domains, exactResult: (r) => { assert.deepEqual(r[0], DOMAIN_SENTINEL); assert.equal(r.length, 1); } },
    { fn: 'createWidgetDomain', args: ['site / ž', 'widget / 漢', { domain: 'x.com' }], method: 'POST', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/domains', hasBody: true, expectedBody: { domain: 'x.com' }, response: DOMAIN_RESPONSE, expectedIdentity: DOMAIN_SENTINEL, exactResult: (r) => { assert.deepEqual(r, DOMAIN_SENTINEL); assert.equal(r.id, 'domain-sentinel'); } },
    { fn: 'deleteWidgetDomain', args: ['site / ž', 'widget / 漢', 'domain / ü'], method: 'DELETE', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/domains/domain%20%2F%20%C3%BC', status: 204, expectedIdentity: undefined, exactResult: (r) => { assert.equal(r, undefined); } },
    { fn: 'updateWidgetDomain', args: ['site / ž', 'widget / 漢', 'domain / ü', false], method: 'PATCH', path: '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/domains/domain%20%2F%20%C3%BC', hasBody: true, expectedBody: { enabled: false }, response: DOMAIN_RESPONSE, expectedIdentity: DOMAIN_SENTINEL, exactResult: (r) => { assert.deepEqual(r, DOMAIN_SENTINEL); } },
  ];

  for (const { fn, args, method, path, hasBody, expectedBody, status, response, expectedIdentity, exactResult } of table) {
    test(`console-api ${fn}: exact request, result, 404, and browser-state isolation`, async () => {
      installTraps();
      try {
        // Success
        const calls = installFakeFetch(response ?? {}, status ?? 200);
        const result = await apiMod[fn](...args);
        assert.equal(calls.length, 1, `${fn}: exactly 1 fetch`);
        assert.equal(calls[0].url, path);
        assert.equal(calls[0].method, method);
        assert.equal(calls[0].credentials, 'include');
        assert.equal(calls[0].headers.accept, 'application/json');
        assert.ok(!calls[0].headers.Authorization);
        if (method === 'GET') { assert.ok(!calls[0].headers['x-panda-csrf']); }
        else { assert.equal(calls[0].headers['x-panda-csrf'], '1'); }
        if (hasBody) {
          assert.equal(calls[0].headers['content-type'], 'application/json');
          assert.deepEqual(JSON.parse(calls[0].body), expectedBody);
        } else {
          assert.equal(calls[0].body, undefined, `${fn}: no body`);
          assert.equal(calls[0].headers['content-type'], undefined, `${fn}: no content-type`);
        }
        exactResult(result);
        // 404
        const calls404 = installFakeFetch({}, 404);
        await assert.rejects(() => apiMod[fn](...args), (err) => {
          assert.ok(err instanceof apiMod.ApiError); assert.equal(err.status, 404); return true;
        });
        assert.equal(calls404.length, 1, `${fn} 404: exactly 1 fetch`);
        // Identity-only control: still a native Response, with only instance json() shadowed.
        const identityCalls = installIdentityFakeFetch(response ?? {}, status ?? 200);
        const identityResult = await apiMod[fn](...args);
        assert.equal(identityCalls.length, 1, `${fn} identity: exactly 1 fetch`);
        assert.equal(identityResult, expectedIdentity, `${fn}: exact result identity`);
      } finally { restoreTraps(); }
    });
  }

  test('console-api downloads only the pending public CA without CSRF or browser storage', async () => {
    installTraps();
    try {
      const calls = [];
      globalThis.fetch = async (url, init = {}) => {
        calls.push({ url, ...init });
        return new Response('-----BEGIN CERTIFICATE-----\npublic-only\n-----END CERTIFICATE-----\n', {
          headers: { 'content-type': 'application/x-pem-file' },
        });
      };
      const result = await apiMod.downloadPendingPandaMtlsCa('site / ž', 'widget / 漢');
      assert.equal(await result.text(), '-----BEGIN CERTIFICATE-----\npublic-only\n-----END CERTIFICATE-----\n');
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, '/api/console/sites/site%20%2F%20%C5%BE/widgets/widget%20%2F%20%E6%BC%A2/panda-connection/mtls/pending/ca.pem');
      assert.equal(calls[0].method, 'GET');
      assert.equal(calls[0].credentials, 'include');
      assert.equal(calls[0].headers.accept, 'application/x-pem-file');
      assert.equal(calls[0].headers['x-panda-csrf'], undefined);

      globalThis.fetch = async () => new Response('{}', { status: 404 });
      await assert.rejects(() => apiMod.downloadPendingPandaMtlsCa('s', 'w'), (error) => {
        assert.ok(error instanceof apiMod.ApiError);
        assert.equal(error.status, 404);
        return true;
      });
    } finally { restoreTraps(); }
  });

  test('console-api globals: fetch/localStorage/sessionStorage/document descriptors are restored', () => {
    installTraps();
    restoreTraps();
    // localStorage and sessionStorage must be back to original
    const curLS = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const curSS = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    if (savedLSDesc) { assert.equal(typeof curLS, 'object'); }
    else { assert.equal(curLS, undefined); }
    if (savedSSDesc) { assert.equal(typeof curSS, 'object'); }
    else { assert.equal(curSS, undefined); }
    // document must match original presence
    if (!hadDocument) { assert.ok(!('document' in globalThis), 'document must be absent if originally absent'); }
  });
});
