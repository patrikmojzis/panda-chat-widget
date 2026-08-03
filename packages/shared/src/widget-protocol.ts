export const PANDA_CHAT_WIDGET_PROTOCOL_VERSION = 1 as const;

export const PANDA_CHAT_WIDGET_HANDSHAKE = 'panda-chat-widget:handshake' as const;
export const PANDA_CHAT_WIDGET_SHELL_READY = 'panda-chat-widget:shell-ready' as const;

export type PandaChatWidgetHandshake = {
  type: typeof PANDA_CHAT_WIDGET_HANDSHAKE;
  protocolVersion: typeof PANDA_CHAT_WIDGET_PROTOCOL_VERSION;
};

export type PandaChatWidgetShellReady = {
  type: typeof PANDA_CHAT_WIDGET_SHELL_READY;
  protocolVersion: typeof PANDA_CHAT_WIDGET_PROTOCOL_VERSION;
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

export function isPandaChatWidgetHandshake(value: unknown): value is PandaChatWidgetHandshake {
  return isProtocolMessage(value, PANDA_CHAT_WIDGET_HANDSHAKE);
}

export function isPandaChatWidgetShellReady(value: unknown): value is PandaChatWidgetShellReady {
  return isProtocolMessage(value, PANDA_CHAT_WIDGET_SHELL_READY);
}

export function isPandaChatWidgetProtocolMessage(value: unknown): value is { type: string; protocolVersion: unknown } {
  if (!isRecord(value)) {
    return false;
  }

  return value.type === PANDA_CHAT_WIDGET_HANDSHAKE || value.type === PANDA_CHAT_WIDGET_SHELL_READY;
}

function isProtocolMessage(value: unknown, type: string): boolean {
  if (!isRecord(value)) {
    return false;
  }

  return value.type === type && value.protocolVersion === PANDA_CHAT_WIDGET_PROTOCOL_VERSION;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
