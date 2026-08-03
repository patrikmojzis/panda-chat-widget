import assert from 'node:assert/strict';
import test from 'node:test';
import { createFakeClock } from './helpers/fake-clock.mjs';
import { createFakeDocument, findIframe } from './helpers/fake-dom.mjs';

const { createIframeDriver } = await import('../../../.cache/loader-test-core/core-harness.js');

function mountDriver() {
  const clock = createFakeClock();
  const document = createFakeDocument();
  const events = [];
  const driver = createIframeDriver(clock);
  driver.mount(document, 'public-key', 'https://widget.example', true, {
    onReady() { events.push('ready'); },
    onError() { events.push('error'); },
    onVisibilityIntent(open) { events.push(`visibility:${open}`); },
  });
  return { clock, document, driver, events, iframe: findIframe(document) };
}

function pointerEvent(overrides) {
  return {
    button: 0,
    clientX: 0,
    clientY: 0,
    defaultPrevented: false,
    pointerId: 1,
    pointerType: 'mouse',
    preventDefault() { this.defaultPrevented = true; },
    ...overrides,
  };
}

test('iframe timeout fails at exactly 10,000ms and cleans every resource', () => {
  const { clock, document, events } = mountDriver();
  assert.equal(clock.pendingCount, 1);
  clock.advance(9_999);
  assert.deepEqual(events, []);
  assert.ok(document.getElementById('panda-chat-widget-launcher'));
  clock.advance(1);
  assert.deepEqual(events, ['error']);
  assert.equal(clock.pendingCount, 0);
  assert.equal(document.getElementById('panda-chat-widget-launcher'), null);
  assert.equal(document.getElementById('panda-chat-widget-loader-styles'), null);
  assert.equal(document.body.countListeners() + document.head.countListeners(), 0);
  assert.equal(document.defaultView.countListeners(), 0);
});

test('iframe load starts an exact-origin handshake and shell-ready settles initialization', () => {
  const { clock, document, driver, events, iframe } = mountDriver();
  iframe.fireLoad();
  assert.deepEqual(events, []);
  assert.deepEqual(iframe.contentWindow.messages, [{
    message: { type: 'panda-chat-widget:handshake', protocolVersion: 1 },
    targetOrigin: 'https://widget.example',
  }]);

  document.defaultView.fireMessage({
    source: iframe.contentWindow,
    origin: 'https://widget.example',
    data: { type: 'panda-chat-widget:shell-ready', protocolVersion: 1 },
  });
  assert.deepEqual(events, ['ready']);
  assert.equal(clock.pendingCount, 0);
  assert.equal(document.defaultView.countListeners(), 0);
  iframe.fireError();
  clock.advance(10_000);
  assert.deepEqual(events, ['ready']);
  driver.destroy();
  assert.equal(clock.pendingCount, 0);
});

test('iframe error and destroy cancel timeout without residual listeners', () => {
  const failed = mountDriver();
  failed.iframe.fireError();
  assert.deepEqual(failed.events, ['error']);
  assert.equal(failed.clock.pendingCount, 0);
  assert.equal(failed.document.body.countListeners() + failed.document.head.countListeners(), 0);
  assert.equal(failed.document.defaultView.countListeners(), 0);

  const destroyed = mountDriver();
  destroyed.driver.destroy();
  assert.deepEqual(destroyed.events, []);
  assert.equal(destroyed.clock.pendingCount, 0);
  assert.equal(destroyed.document.body.countListeners() + destroyed.document.head.countListeners(), 0);
  assert.equal(destroyed.document.defaultView.countListeners(), 0);
});

test('handshake ignores unrelated windows and fails closed for iframe origin or protocol mismatch', () => {
  const unrelated = mountDriver();
  unrelated.iframe.fireLoad();
  unrelated.document.defaultView.fireMessage({
    source: {},
    origin: 'https://widget.example',
    data: { type: 'panda-chat-widget:shell-ready', protocolVersion: 1 },
  });
  assert.deepEqual(unrelated.events, []);
  unrelated.driver.destroy();

  const wrongOrigin = mountDriver();
  wrongOrigin.iframe.fireLoad();
  wrongOrigin.document.defaultView.fireMessage({
    source: wrongOrigin.iframe.contentWindow,
    origin: 'https://attacker.example',
    data: { type: 'panda-chat-widget:shell-ready', protocolVersion: 1 },
  });
  assert.deepEqual(wrongOrigin.events, ['error']);
  assert.equal(wrongOrigin.document.getElementById('panda-chat-widget-launcher'), null);

  const wrongProtocol = mountDriver();
  wrongProtocol.iframe.fireLoad();
  wrongProtocol.document.defaultView.fireMessage({
    source: wrongProtocol.iframe.contentWindow,
    origin: 'https://widget.example',
    data: { type: 'panda-chat-widget:shell-ready', protocolVersion: 2 },
  });
  assert.deepEqual(wrongProtocol.events, ['error']);
  assert.equal(wrongProtocol.document.getElementById('panda-chat-widget-launcher'), null);
});

test('desktop drag handle clamps the panel and closing restores the bottom-right origin', () => {
  const mounted = mountDriver();
  const container = mounted.document.getElementById('panda-chat-widget-launcher');
  const panel = mounted.document.getElementById('panda-chat-widget-panel');
  const dragHandle = panel.children.find((child) => child.className === 'panda-chat-widget-panel-drag-handle');
  panel.setBoundingClientRect({ left: 788, top: 84, width: 480, height: 704 });
  mounted.driver.setVisibility(true);

  const start = pointerEvent({ clientX: 1000, clientY: 100 });
  dragHandle.fire('pointerdown', start);
  assert.equal(start.defaultPrevented, true);
  assert.equal(container.getAttribute('data-dragging'), 'true');

  const move = pointerEvent({ clientX: 600, clientY: 150 });
  dragHandle.fire('pointermove', move);
  assert.equal(move.defaultPrevented, true);
  assert.equal(container.style.getPropertyValue('transform'), 'translate3d(388px, 96px, 0)');

  dragHandle.fire('pointerup', pointerEvent({ clientX: 600, clientY: 150 }));
  assert.equal(container.getAttribute('data-dragging'), 'false');

  mounted.document.defaultView.innerWidth = 700;
  mounted.document.defaultView.innerHeight = 720;
  mounted.document.defaultView.fire('resize');
  assert.equal(container.style.getPropertyValue('transform'), 'translate3d(220px, 16px, 0)');

  mounted.driver.setVisibility(false);
  assert.equal(container.style.getPropertyValue('transform'), '');
  assert.equal(container.style.getPropertyValue('left'), '');
  assert.equal(mounted.document.defaultView.countListeners(), 1);

  mounted.driver.destroy();
  assert.equal(mounted.document.defaultView.countListeners(), 0);
});
