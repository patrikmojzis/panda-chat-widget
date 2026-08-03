/**
 * Driver interface for the widget lifecycle core.
 * The driver owns the exact-origin iframe handshake and shell-ready boundary.
 */

import type { PandaChatWidgetErrorCode } from './types.js';

export interface WidgetDriverCallbacks {
  onReady(): void;
  onError(code: Extract<PandaChatWidgetErrorCode, 'IFRAME_LOAD_FAILED' | 'HANDSHAKE_TIMEOUT' | 'ORIGIN_MISMATCH' | 'PROTOCOL_MISMATCH'>): void;
  onVisibilityIntent(open: boolean): void;
}

export interface WidgetDriver {
  mount(doc: Document, publicKey: string, baseUrl: string, showLauncher: boolean, callbacks: WidgetDriverCallbacks): void;
  setVisibility(open: boolean): void;
  destroy(): void;
}

export type WidgetDriverFactory = () => WidgetDriver;
