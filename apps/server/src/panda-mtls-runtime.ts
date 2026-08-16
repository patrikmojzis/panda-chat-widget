import type { DatabaseExecutor } from './db.ts';
import type { PandaConnectionCrypto } from './panda-connection-crypto.ts';
import {
  PandaGatewayRequestError,
  type PandaGatewayClientTlsIdentity,
} from './panda-gateway-client.ts';
import {
  readPandaGatewayMtlsCredential,
  type PandaGatewayMtlsCredential,
} from './panda-mtls-credentials.ts';

export async function readActivePandaGatewayClientTls(
  database: DatabaseExecutor,
  crypto: PandaConnectionCrypto,
  input: { widgetId: string; gatewayBaseUrl: string; now?: Date },
): Promise<PandaGatewayClientTlsIdentity | undefined> {
  const credential = await readPandaGatewayMtlsCredential(database, input.widgetId, 'active');
  return credential
    ? pandaGatewayClientTlsIdentity(crypto, credential, input.gatewayBaseUrl, input.now)
    : undefined;
}

export function pandaGatewayClientTlsIdentity(
  crypto: PandaConnectionCrypto,
  credential: PandaGatewayMtlsCredential,
  gatewayBaseUrl: string,
  now = new Date(),
): PandaGatewayClientTlsIdentity {
  if (credential.notAfter.getTime() <= now.getTime()) {
    throw new PandaGatewayRequestError('gateway_mtls_expired');
  }
  if (credential.notBefore.getTime() > now.getTime()) {
    throw new PandaGatewayRequestError('gateway_mtls_not_yet_valid');
  }

  try {
    const bundle = crypto.decryptMtlsCredential(
      credential.encryptedBundle,
      credential.widgetId,
      credential.id,
    );
    return {
      origin: new URL(gatewayBaseUrl).origin,
      certificateChainPem: bundle.certificateChainPem,
      privateKeyPem: bundle.privateKeyPem,
    };
  } catch (error) {
    if (error instanceof PandaGatewayRequestError) throw error;
    throw new PandaGatewayRequestError('gateway_mtls_decrypt_failed');
  }
}
