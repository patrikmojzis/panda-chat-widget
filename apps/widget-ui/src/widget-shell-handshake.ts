import {
  createPandaChatWidgetShellReady,
  isPandaChatWidgetHandshake,
  isPandaChatWidgetProtocolMessage,
} from '@panda-chat-widget/shared/widget-protocol';

export type WidgetShellHandshake = {
  markShellReady(): void;
  close(): void;
};

export function installWidgetShellHandshake(targetWindow: Window): WidgetShellHandshake {
  let shellReady = false;
  let closed = false;
  let pendingProtocolEvent: MessageEvent<unknown> | null = null;

  const respond = (event: MessageEvent<unknown>) => {
    if (!isPandaChatWidgetHandshake(event.data)) {
      if (isPandaChatWidgetProtocolMessage(event.data)) {
        event.source?.postMessage(event.data, { targetOrigin: event.origin });
      }
      return;
    }

    event.source?.postMessage(createPandaChatWidgetShellReady(), { targetOrigin: event.origin });
  };

  const handleMessage = (event: MessageEvent<unknown>) => {
    if (closed || event.source !== targetWindow.parent) {
      return;
    }

    if (!shellReady) {
      if (isPandaChatWidgetProtocolMessage(event.data)) pendingProtocolEvent = event;
      return;
    }

    respond(event);
  };

  targetWindow.addEventListener('message', handleMessage);

  return {
    markShellReady() {
      shellReady = true;
      if (pendingProtocolEvent) {
        respond(pendingProtocolEvent);
        pendingProtocolEvent = null;
      }
    },
    close() {
      if (closed) return;
      closed = true;
      pendingProtocolEvent = null;
      targetWindow.removeEventListener('message', handleMessage);
    },
  };
}
