import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createPandaChatWidgetHandshake,
  createPandaChatWidgetShellReady,
  createPandaChatWidgetSignIn,
  createPandaChatWidgetSignOut,
  createPandaChatWidgetAuthResult,
  isPandaChatWidgetHandshake,
  isPandaChatWidgetProtocolMessage,
  isPandaChatWidgetShellReady,
} from '../dist/widget-protocol.js';

test('widget protocol creates and recognizes only exact versioned messages', () => {
  const handshake = createPandaChatWidgetHandshake();
  const shellReady = createPandaChatWidgetShellReady();

  assert.deepEqual(handshake, { type: 'panda-chat-widget:handshake', protocolVersion: 2 });
  assert.deepEqual(shellReady, { type: 'panda-chat-widget:shell-ready', protocolVersion: 2 });
  assert.deepEqual(createPandaChatWidgetSignIn('token'), { type: 'panda-chat-widget:sign-in', protocolVersion: 2, token: 'token' });
  assert.deepEqual(createPandaChatWidgetSignOut(), { type: 'panda-chat-widget:sign-out', protocolVersion: 2 });
  assert.deepEqual(createPandaChatWidgetAuthResult('authenticated'), { type: 'panda-chat-widget:auth-result', protocolVersion: 2, auth: 'authenticated' });
  assert.equal(isPandaChatWidgetHandshake(handshake), true);
  assert.equal(isPandaChatWidgetShellReady(shellReady), true);
  assert.equal(isPandaChatWidgetShellReady({ ...shellReady, protocolVersion: 1 }), false);
  assert.equal(isPandaChatWidgetProtocolMessage({ ...shellReady, protocolVersion: 1 }), true);
  assert.equal(isPandaChatWidgetProtocolMessage({ type: 'unrelated', protocolVersion: 1 }), false);
  assert.equal(isPandaChatWidgetProtocolMessage(null), false);
});
