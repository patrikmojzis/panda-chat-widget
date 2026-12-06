import { randomUUID, sign, X509Certificate } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from 'kysely';
import { createPandaConnectionCrypto } from './panda-connection-crypto.ts';
import { createPandaGatewayClient, PandaGatewayRequestError } from './panda-gateway-client.ts';
import { generatePandaMtlsCredential } from './panda-mtls-certificate.ts';
import { activatePendingPandaGatewayMtlsCredential, insertPendingPandaGatewayMtlsCredential,
  readPandaGatewayMtlsCredentials, recordPandaGatewayMtlsCredentialTest } from './panda-mtls-credentials.ts';
import { pandaGatewayClientTlsIdentity } from './panda-mtls-runtime.ts';
import { readPandaWidgetConnection, recordPandaConnectionTest } from './panda-widget-connections.ts';
import type { ServerRuntime } from './server-runtime.ts';

// One-time SalesPanda operation. Never handle any other connection or pre-existing pending identity.
export async function rotateSalesPanda({ database: db, config }: ServerRuntime) {
  const key = config.pandaGateway.credentialsMasterKey;
  if (!key || process.env.NODE_ENV !== 'production' ||
      Date.now() > Date.parse('2026-12-07T04:00:00Z')) return;
  const fingerprint = '417d3daf99e05bed765527186f85c9fd14233e1b52652d0c0c940878d2e6f66a';
  const matches = await db.selectFrom('panda_gateway_mtls_credentials').select('widget_id')
    .where('state', '=', 'active').where('ca_fingerprint_sha256', '=', fingerprint).execute();
  if (matches.length !== 1) return;
  const widgetId = matches[0]!.widget_id;
  const connection = await readPandaWidgetConnection(db, widgetId);
  const { active, pending } = await readPandaGatewayMtlsCredentials(db, widgetId);
  if (!connection || connection.revision !== 4 || pending || active?.caFingerprintSha256 !== fingerprint ||
      new URL(connection.gatewayBaseUrl).origin !== 'https://panda-agent.salespanda.app') return;
  const crypto = createPandaConnectionCrypto(key);
  const gateway = createPandaGatewayClient();
  const { gatewayBaseUrl, clientId, revision } = connection;
  const clientSecret = crypto.decryptClientSecret(connection.encryptedClientSecret, widgetId, clientId);
  const credentials = { gatewayBaseUrl, clientId, clientSecret };
  const previous = pandaGatewayClientTlsIdentity(crypto, active, gatewayBaseUrl);
  await gateway.acquireAccessToken({ ...credentials, clientTls: previous });
  const id = randomUUID();
  const generated = await generatePandaMtlsCredential({ credentialId: id, widgetId });
  const ca = generated.bundle.caCertificatePem;
  const certificate = new X509Certificate(ca);
  const leaf = new X509Certificate(generated.bundle.certificateChainPem);
  if (certificate.publicKey.asymmetricKeyDetails?.namedCurve !== 'secp384r1' ||
      leaf.publicKey.asymmetricKeyDetails?.namedCurve !== 'secp384r1' || !leaf.verify(certificate.publicKey)) return;
  const result = await insertPendingPandaGatewayMtlsCredential(db, {
    id, widgetId, encryptedBundle: crypto.encryptMtlsCredential(generated.bundle, widgetId, id),
    caFingerprintSha256: generated.caFingerprintSha256, clientFingerprintSha256: generated.clientFingerprintSha256,
    notBefore: generated.notBefore, notAfter: generated.notAfter, expectedConnectionRevision: revision,
  });
  if (result !== 'created') return;
  // Bind the public replacement CA to the trusted client. No private keys leave the app.
  const proof = JSON.stringify({ ca, client: previous.certificateChainPem,
    signature: sign('sha384', Buffer.from(ca), previous.privateKeyPem).toString('base64') });
  for (let attempt = 0; attempt < 24; attempt++) {
    const state = await readPandaGatewayMtlsCredentials(db, widgetId);
    if (state.active?.id !== active.id || state.pending?.id !== id) return;
    await sql`select pg_notify('sp_mt_rotation_20261206', ${proof})`.execute(db);
    await sleep(12_000);
    const clientTls = pandaGatewayClientTlsIdentity(crypto, state.pending, gatewayBaseUrl);
    try {
      await gateway.acquireAccessToken({ ...credentials, clientTls });
    } catch {
      continue;
    }
    // Both clients must work during overlap, and an anonymous TLS client must be rejected.
    await gateway.acquireAccessToken({ ...credentials, clientTls: previous });
    try {
      await gateway.acquireAccessToken(credentials);
      return;
    } catch (error) {
      if (!(error instanceof PandaGatewayRequestError) || error.statusCode !== 400) return;
    }
    const tested = await recordPandaGatewayMtlsCredentialTest(db, {
      widgetId, credentialId: id, state: 'pending', status: 'success', errorCode: null, connectionRevision: revision,
    });
    if (!tested || await activatePendingPandaGatewayMtlsCredential(db, widgetId) !== 'activated') return;
    const next = await readPandaGatewayMtlsCredentials(db, widgetId);
    if (next.active?.id !== id) return;
    await gateway.acquireAccessToken({ ...credentials, clientTls: pandaGatewayClientTlsIdentity(crypto, next.active, gatewayBaseUrl) });
    await recordPandaConnectionTest(db, { widgetId, revision: revision + 1, status: 'success', errorCode: null });
    return;
  }
}
