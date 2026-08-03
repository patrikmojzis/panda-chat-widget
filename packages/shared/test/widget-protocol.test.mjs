import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createPandaChatWidgetHandshake,
  createPandaChatWidgetShellReady,
  isPandaChatWidgetHandshake,
  isPandaChatWidgetProtocolMessage,
  isPandaChatWidgetShellReady,
} from '../dist/widget-protocol.js';

test('widget protocol creates and recognizes only exact versioned messages', () => {
  const handshake = createPandaChatWidgetHandshake();
  const shellReady = createPandaChatWidgetShellReady();

  assert.deepEqual(handshake, { type: 'panda-chat-widget:handshake', protocolVersion: 1 });
  assert.deepEqual(shellReady, { type: 'panda-chat-widget:shell-ready', protocolVersion: 1 });
  assert.equal(isPandaChatWidgetHandshake(handshake), true);
  assert.equal(isPandaChatWidgetShellReady(shellReady), true);
  assert.equal(isPandaChatWidgetShellReady({ ...shellReady, protocolVersion: 2 }), false);
  assert.equal(isPandaChatWidgetProtocolMessage({ ...shellReady, protocolVersion: 2 }), true);
  assert.equal(isPandaChatWidgetProtocolMessage({ type: 'unrelated', protocolVersion: 1 }), false);
  assert.equal(isPandaChatWidgetProtocolMessage(null), false);
});
