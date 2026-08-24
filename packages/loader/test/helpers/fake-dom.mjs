class FakeStyleDeclaration {
  constructor() {
    this.values = {};
  }

  setProperty(name, value) {
    this.values[name] = String(value);
  }

  removeProperty(name) {
    const previous = this.values[name] ?? '';
    delete this.values[name];
    return previous;
  }

  getPropertyValue(name) {
    return this.values[name] ?? '';
  }
}

export class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.id = '';
    this.className = '';
    this.hidden = false;
    this.textContent = '';
    this.attributes = {};
    this.style = new FakeStyleDeclaration();
    this.children = [];
    this.parentNode = null;
    this._listeners = {};
    this.contentWindow = tagName === 'iframe' ? new FakeWindow() : null;
    this._capturedPointers = new Set();
    this._bounds = { left: 0, top: 0, width: 480, height: 704 };
    this.focusOptions = null;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === 'id') this.id = String(value);
    if (name === 'class') this.className = String(value);
  }

  getAttribute(name) {
    return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) {
      this.children.splice(index, 1);
      child.parentNode = null;
    }
    return child;
  }

  addEventListener(type, handler) {
    (this._listeners[type] ??= []).push(handler);
  }

  removeEventListener(type, handler) {
    const listeners = this._listeners[type];
    if (!listeners) return;
    const index = listeners.indexOf(handler);
    if (index >= 0) listeners.splice(index, 1);
  }

  fire(type, event = {}) {
    for (const handler of [...(this._listeners[type] ?? [])]) handler(event);
  }

  click() { this.fire('click'); }
  focus(options) { this.focusOptions = options ?? {}; }
  fireLoad() { this.fire('load'); }
  fireError() { this.fire('error'); }

  setPointerCapture(pointerId) { this._capturedPointers.add(pointerId); }
  hasPointerCapture(pointerId) { return this._capturedPointers.has(pointerId); }
  releasePointerCapture(pointerId) { this._capturedPointers.delete(pointerId); }

  setBoundingClientRect(bounds) {
    this._bounds = { ...this._bounds, ...bounds };
  }

  getBoundingClientRect() {
    return { ...this._bounds };
  }

  getElementById(id) {
    if (this.id === id) return this;
    for (const child of this.children) {
      const found = child.getElementById(id);
      if (found) return found;
    }
    return null;
  }

  countListeners() {
    return Object.values(this._listeners).reduce((count, listeners) => count + listeners.length, 0)
      + this.children.reduce((count, child) => count + child.countListeners(), 0);
  }
}

export class FakeWindow {
  constructor() {
    this._listeners = {};
    this.messages = [];
    this.innerWidth = 1280;
    this.innerHeight = 800;
  }

  addEventListener(type, handler) {
    (this._listeners[type] ??= []).push(handler);
  }

  removeEventListener(type, handler) {
    const listeners = this._listeners[type];
    if (!listeners) return;
    const index = listeners.indexOf(handler);
    if (index >= 0) listeners.splice(index, 1);
  }

  postMessage(message, targetOrigin) {
    this.messages.push({ message, targetOrigin });
  }

  fireMessage(event) {
    for (const handler of [...(this._listeners.message ?? [])]) handler(event);
  }

  fire(type, event = {}) {
    for (const handler of [...(this._listeners[type] ?? [])]) handler(event);
  }

  countListeners() {
    return Object.values(this._listeners).reduce((count, listeners) => count + listeners.length, 0);
  }
}

export function createFakeDocument(origin = 'https://host.example', attributes = {}) {
  const head = new FakeElement('head');
  const body = new FakeElement('body');
  const defaultView = new FakeWindow();
  const document = {
    body,
    head,
    defaultView,
    location: { origin },
    currentScript: createScript(attributes),
    visibilityState: 'visible',
    focused: true,
    _listeners: {},
    createElement(tagName) { return new FakeElement(tagName); },
    getElementById(id) { return head.getElementById(id) ?? body.getElementById(id); },
    hasFocus() { return this.focused; },
    addEventListener(type, handler) { (this._listeners[type] ??= []).push(handler); },
    removeEventListener(type, handler) {
      const listeners = this._listeners[type];
      if (!listeners) return;
      const index = listeners.indexOf(handler);
      if (index >= 0) listeners.splice(index, 1);
    },
    fire(type, event = {}) {
      for (const handler of [...(this._listeners[type] ?? [])]) handler(event);
    },
    countListeners() {
      return Object.values(this._listeners).reduce((count, listeners) => count + listeners.length, 0);
    },
  };
  return document;
}

export function createScript(attributes = {}) {
  return {
    nonce: attributes.nonce ?? '',
    getAttribute(name) {
      return Object.hasOwn(attributes, name) ? attributes[name] : null;
    },
  };
}

export function findIframe(document) {
  const panel = document.getElementById('panda-chat-widget-panel');
  return panel?.children.find((child) => child.tagName === 'iframe') ?? null;
}
