export const PANDA_CHAT_WIDGET_PROTOCOL_VERSION = 2 as const;

export const PANDA_CHAT_WIDGET_HANDSHAKE = 'panda-chat-widget:handshake' as const;
export const PANDA_CHAT_WIDGET_SHELL_READY = 'panda-chat-widget:shell-ready' as const;
export const PANDA_CHAT_WIDGET_SIGN_IN = 'panda-chat-widget:sign-in' as const;
export const PANDA_CHAT_WIDGET_SIGN_OUT = 'panda-chat-widget:sign-out' as const;
export const PANDA_CHAT_WIDGET_AUTH_RESULT = 'panda-chat-widget:auth-result' as const;
export const PANDA_CHAT_WIDGET_CLOSE_REQUEST = 'panda-chat-widget:close-request' as const;
export const PANDA_CHAT_WIDGET_UI_CONFIG = 'panda-chat-widget:ui-config' as const;
export const PANDA_CHAT_WIDGET_ATTENTION_STATE = 'panda-chat-widget:attention-state' as const;

import { isResolvedWidgetLocale, type ResolvedWidgetLocale } from './widget-locale.js';

export type PandaChatWidgetProtocolAuth = 'anonymous' | 'authenticated' | 'expired' | 'error';

export type PandaChatWidgetHandshake = {
  type: typeof PANDA_CHAT_WIDGET_HANDSHAKE;
  protocolVersion: typeof PANDA_CHAT_WIDGET_PROTOCOL_VERSION;
};

export type PandaChatWidgetShellReady = {
  type: typeof PANDA_CHAT_WIDGET_SHELL_READY;
  protocolVersion: typeof PANDA_CHAT_WIDGET_PROTOCOL_VERSION;
};

export type PandaChatWidgetSignIn = {
  type: typeof PANDA_CHAT_WIDGET_SIGN_IN;
  protocolVersion: typeof PANDA_CHAT_WIDGET_PROTOCOL_VERSION;
  token: string;
};

export type PandaChatWidgetSignOut = {
  type: typeof PANDA_CHAT_WIDGET_SIGN_OUT;
  protocolVersion: typeof PANDA_CHAT_WIDGET_PROTOCOL_VERSION;
};

export type PandaChatWidgetAuthResult = {
  type: typeof PANDA_CHAT_WIDGET_AUTH_RESULT;
  protocolVersion: typeof PANDA_CHAT_WIDGET_PROTOCOL_VERSION;
  auth: PandaChatWidgetProtocolAuth;
  errorCode?: 'AUTH_REJECTED' | 'AUTH_EXPIRED';
};

export type PandaChatWidgetCloseRequest = {
  type: typeof PANDA_CHAT_WIDGET_CLOSE_REQUEST;
  protocolVersion: typeof PANDA_CHAT_WIDGET_PROTOCOL_VERSION;
};

export type PandaChatWidgetUiConfig = {
  type: typeof PANDA_CHAT_WIDGET_UI_CONFIG;
  protocolVersion: typeof PANDA_CHAT_WIDGET_PROTOCOL_VERSION;
  locale: ResolvedWidgetLocale;
  launcherLabel: string;
};

export type PandaChatWidgetAttentionState = {
  type: typeof PANDA_CHAT_WIDGET_ATTENTION_STATE;
  protocolVersion: typeof PANDA_CHAT_WIDGET_PROTOCOL_VERSION;
  attentive: boolean;
};

export function createPandaChatWidgetHandshake(): PandaChatWidgetHandshake {
  return {
    type: PANDA_CHAT_WIDGET_HANDSHAKE,
    protocolVersion: PANDA_CHAT_WIDGET_PROTOCOL_VERSION,
  };
}

export function createPandaChatWidgetShellReady(): PandaChatWidgetShellReady {
  return {
    type: PANDA_CHAT_WIDGET_SHELL_READY,
    protocolVersion: PANDA_CHAT_WIDGET_PROTOCOL_VERSION,
  };
}

export function createPandaChatWidgetSignIn(token: string): PandaChatWidgetSignIn {
  return { type: PANDA_CHAT_WIDGET_SIGN_IN, protocolVersion: PANDA_CHAT_WIDGET_PROTOCOL_VERSION, token };
}

export function createPandaChatWidgetSignOut(): PandaChatWidgetSignOut {
  return { type: PANDA_CHAT_WIDGET_SIGN_OUT, protocolVersion: PANDA_CHAT_WIDGET_PROTOCOL_VERSION };
}

export function createPandaChatWidgetAuthResult(
  auth: PandaChatWidgetProtocolAuth,
  errorCode?: PandaChatWidgetAuthResult['errorCode'],
): PandaChatWidgetAuthResult {
  return {
    type: PANDA_CHAT_WIDGET_AUTH_RESULT,
    protocolVersion: PANDA_CHAT_WIDGET_PROTOCOL_VERSION,
    auth,
    ...(errorCode ? { errorCode } : {}),
  };
}

export function createPandaChatWidgetCloseRequest(): PandaChatWidgetCloseRequest {
  return { type: PANDA_CHAT_WIDGET_CLOSE_REQUEST, protocolVersion: PANDA_CHAT_WIDGET_PROTOCOL_VERSION };
}

export function createPandaChatWidgetUiConfig(
  locale: ResolvedWidgetLocale,
  launcherLabel: string,
): PandaChatWidgetUiConfig {
  return {
    type: PANDA_CHAT_WIDGET_UI_CONFIG,
    protocolVersion: PANDA_CHAT_WIDGET_PROTOCOL_VERSION,
    locale,
    launcherLabel,
  };
}

export function createPandaChatWidgetAttentionState(attentive: boolean): PandaChatWidgetAttentionState {
  return {
    type: PANDA_CHAT_WIDGET_ATTENTION_STATE,
    protocolVersion: PANDA_CHAT_WIDGET_PROTOCOL_VERSION,
    attentive,
  };
}

export function isPandaChatWidgetHandshake(value: unknown): value is PandaChatWidgetHandshake {
  return isProtocolMessage(value, PANDA_CHAT_WIDGET_HANDSHAKE);
}

export function isPandaChatWidgetShellReady(value: unknown): value is PandaChatWidgetShellReady {
  return isProtocolMessage(value, PANDA_CHAT_WIDGET_SHELL_READY);
}

export function isPandaChatWidgetSignIn(value: unknown): value is PandaChatWidgetSignIn {
  return isProtocolMessage(value, PANDA_CHAT_WIDGET_SIGN_IN) && typeof value.token === 'string' && value.token.length > 0;
}

export function isPandaChatWidgetSignOut(value: unknown): value is PandaChatWidgetSignOut {
  return isProtocolMessage(value, PANDA_CHAT_WIDGET_SIGN_OUT);
}

export function isPandaChatWidgetAuthResult(value: unknown): value is PandaChatWidgetAuthResult {
  if (!isProtocolMessage(value, PANDA_CHAT_WIDGET_AUTH_RESULT)) return false;
  if (value.auth !== 'anonymous' && value.auth !== 'authenticated' && value.auth !== 'expired' && value.auth !== 'error') {
    return false;
  }
  return value.errorCode === undefined || value.errorCode === 'AUTH_REJECTED' || value.errorCode === 'AUTH_EXPIRED';
}

export function isPandaChatWidgetCloseRequest(value: unknown): value is PandaChatWidgetCloseRequest {
  return isProtocolMessage(value, PANDA_CHAT_WIDGET_CLOSE_REQUEST);
}

export function isPandaChatWidgetUiConfig(value: unknown): value is PandaChatWidgetUiConfig {
  return isProtocolMessage(value, PANDA_CHAT_WIDGET_UI_CONFIG)
    && isResolvedWidgetLocale(value.locale)
    && typeof value.launcherLabel === 'string'
    && value.launcherLabel.trim().length > 0
    && value.launcherLabel.length <= 100;
}

export function isPandaChatWidgetAttentionState(value: unknown): value is PandaChatWidgetAttentionState {
  return isProtocolMessage(value, PANDA_CHAT_WIDGET_ATTENTION_STATE)
    && hasOnlyKeys(value, ['type', 'protocolVersion', 'attentive'])
    && typeof value.attentive === 'boolean';
}

export function isPandaChatWidgetProtocolMessage(value: unknown): value is { type: string; protocolVersion: unknown } {
  if (!isRecord(value)) {
    return false;
  }

  return value.type === PANDA_CHAT_WIDGET_HANDSHAKE ||
    value.type === PANDA_CHAT_WIDGET_SHELL_READY ||
    value.type === PANDA_CHAT_WIDGET_SIGN_IN ||
    value.type === PANDA_CHAT_WIDGET_SIGN_OUT ||
    value.type === PANDA_CHAT_WIDGET_AUTH_RESULT ||
    value.type === PANDA_CHAT_WIDGET_CLOSE_REQUEST ||
    value.type === PANDA_CHAT_WIDGET_UI_CONFIG ||
    value.type === PANDA_CHAT_WIDGET_ATTENTION_STATE;
}

function isProtocolMessage(
  value: unknown,
  type: string,
): value is Record<string, unknown> & { type: string; protocolVersion: unknown } {
  if (!isRecord(value)) {
    return false;
  }

  return value.type === type && value.protocolVersion === PANDA_CHAT_WIDGET_PROTOCOL_VERSION;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const allowedKeys = new Set(keys);
  return Object.keys(value).every((key) => allowedKeys.has(key));
}
