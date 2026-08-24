import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createPandaChatWidgetHandshake,
  createPandaChatWidgetShellReady,
  createPandaChatWidgetSignIn,
  createPandaChatWidgetSignOut,
  createPandaChatWidgetAuthResult,
  createPandaChatWidgetCloseRequest,
  createPandaChatWidgetUiConfig,
  createPandaChatWidgetAttentionState,
  isPandaChatWidgetHandshake,
  isPandaChatWidgetProtocolMessage,
  isPandaChatWidgetShellReady,
  isPandaChatWidgetCloseRequest,
  isPandaChatWidgetUiConfig,
  isPandaChatWidgetAttentionState,
} from '../dist/widget-protocol.js';

test('widget protocol creates and recognizes only exact versioned messages', () => {
  const handshake = createPandaChatWidgetHandshake();
  const shellReady = createPandaChatWidgetShellReady();

  assert.deepEqual(handshake, { type: 'panda-chat-widget:handshake', protocolVersion: 2 });
  assert.deepEqual(shellReady, { type: 'panda-chat-widget:shell-ready', protocolVersion: 2 });
  assert.deepEqual(createPandaChatWidgetSignIn('token'), { type: 'panda-chat-widget:sign-in', protocolVersion: 2, token: 'token' });
  assert.deepEqual(createPandaChatWidgetSignOut(), { type: 'panda-chat-widget:sign-out', protocolVersion: 2 });
  assert.deepEqual(createPandaChatWidgetAuthResult('authenticated'), { type: 'panda-chat-widget:auth-result', protocolVersion: 2, auth: 'authenticated' });
  assert.deepEqual(createPandaChatWidgetCloseRequest(), { type: 'panda-chat-widget:close-request', protocolVersion: 2 });
  assert.deepEqual(createPandaChatWidgetUiConfig('sk', 'Otvoriť chat'), { type: 'panda-chat-widget:ui-config', protocolVersion: 2, locale: 'sk', launcherLabel: 'Otvoriť chat' });
  assert.deepEqual(createPandaChatWidgetAttentionState(true), { type: 'panda-chat-widget:attention-state', protocolVersion: 2, attentive: true });
  assert.equal(isPandaChatWidgetCloseRequest(createPandaChatWidgetCloseRequest()), true);
  assert.equal(isPandaChatWidgetUiConfig(createPandaChatWidgetUiConfig('cs', 'Chat')), true);
  assert.equal(isPandaChatWidgetUiConfig({ ...createPandaChatWidgetUiConfig('cs', 'Chat'), locale: 'de' }), false);
  assert.equal(isPandaChatWidgetAttentionState(createPandaChatWidgetAttentionState(false)), true);
  assert.equal(isPandaChatWidgetAttentionState({ ...createPandaChatWidgetAttentionState(true), attentive: 'yes' }), false);
  assert.equal(isPandaChatWidgetAttentionState({ ...createPandaChatWidgetAttentionState(true), extra: true }), false);
  assert.equal(isPandaChatWidgetHandshake(handshake), true);
  assert.equal(isPandaChatWidgetShellReady(shellReady), true);
  assert.equal(isPandaChatWidgetShellReady({ ...shellReady, protocolVersion: 1 }), false);
  assert.equal(isPandaChatWidgetProtocolMessage({ ...shellReady, protocolVersion: 1 }), true);
  assert.equal(isPandaChatWidgetProtocolMessage({ type: 'unrelated', protocolVersion: 1 }), false);
  assert.equal(isPandaChatWidgetProtocolMessage(null), false);
});
