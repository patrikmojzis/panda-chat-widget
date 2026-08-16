import assert from 'node:assert/strict';
import test from 'node:test';

import { createPandaConnectionCrypto } from './panda-connection-crypto.ts';
import { preparePandaWidgetConnectionWrite } from './panda-widget-connections.ts';

const NOW = new Date('2026-08-02T10:00:00.000Z');

test('new Panda widget connections require a secret and generate one reply token', () => {
  const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 6));
  const input = {
    widgetId: 'widget-1',
    gatewayBaseUrl: 'https://panda.example.com',
    eventType: 'chat.widget.message',
    clientId: 'client-1',
    now: NOW,
  };

  assert.deepEqual(preparePandaWidgetConnectionWrite(crypto, input, null), { error: 'client_secret_required' });
  const prepared = preparePandaWidgetConnectionWrite(crypto, { ...input, clientSecret: 'secret-1' }, null);
  assert.equal('error' in prepared, false);
  if ('error' in prepared) return;
  assert.match(prepared.generatedToken?.token ?? '', /^pcwr_/);
  assert.equal(prepared.values.reply_token_hash, prepared.generatedToken?.hash);
  assert.equal(prepared.values.revision, 1);
  assert.equal(
    crypto.decryptClientSecret(String(prepared.values.oauth_client_secret_encrypted), 'widget-1', 'client-1'),
    'secret-1',
  );
});

test('connection updates preserve secrets and tokens, while client ID changes require replacement', () => {
  const crypto = createPandaConnectionCrypto(Buffer.alloc(32, 6));
  const encrypted = crypto.encryptClientSecret('secret-1', 'widget-1', 'client-1');
  const existing = {
    gateway_base_url: 'https://panda.example.com',
    oauth_client_id: 'client-1',
    oauth_client_secret_encrypted: encrypted,
    reply_token_hash: 'existing-token-hash',
    revision: 4,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
  };
  const input = {
    widgetId: 'widget-1',
    gatewayBaseUrl: 'https://new.example.com',
    eventType: 'chat.widget.message.v2',
    clientId: 'client-1',
    now: NOW,
  };

  const preserved = preparePandaWidgetConnectionWrite(crypto, input, existing);
  assert.equal('error' in preserved, false);
  if ('error' in preserved) return;
  assert.equal(preserved.generatedToken, null);
  assert.equal(preserved.values.oauth_client_secret_encrypted, encrypted);
  assert.equal(preserved.values.reply_token_hash, 'existing-token-hash');
  assert.equal(preserved.values.revision, 5);

  assert.deepEqual(
    preparePandaWidgetConnectionWrite(crypto, { ...input, clientId: 'client-2' }, existing),
    { error: 'client_secret_required' },
  );
  const replaced = preparePandaWidgetConnectionWrite(
    crypto,
    { ...input, clientId: 'client-2', clientSecret: 'secret-2' },
    existing,
  );
  assert.equal('error' in replaced, false);
  if ('error' in replaced) return;
  assert.equal(
    crypto.decryptClientSecret(String(replaced.values.oauth_client_secret_encrypted), 'widget-1', 'client-2'),
    'secret-2',
  );
  assert.throws(() => crypto.decryptClientSecret(encrypted, 'widget-1', 'client-2'));
});
