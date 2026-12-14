import {
  createPandaChatWidgetAuthResult,
  createPandaChatWidgetCloseRequest,
  createPandaChatWidgetShellReady,
  createPandaChatWidgetUiConfig,
  isPandaChatWidgetAttentionState,
  isPandaChatWidgetHandshake,
  isPandaChatWidgetProtocolMessage,
  isPandaChatWidgetSignIn,
  isPandaChatWidgetSignOut,
} from '@panda-chat-widget/shared/widget-protocol';
import type { ResolvedWidgetLocale } from '@panda-chat-widget/shared/widget-locale';

export type WidgetShellAuthSnapshot = {
  auth: 'anonymous' | 'signing-in' | 'authenticated' | 'expired' | 'error';
  identityToken: string | null;
  sessionRevision: number;
  embedOrigin: string | null;
  attention: 'unknown' | 'attentive' | 'unseen';
};

type VerifiedIdentity = { issuer: string; subject: string };

export type WidgetShellHandshake = {
  markShellReady(): void;
  getSnapshot(): WidgetShellAuthSnapshot;
  subscribe(listener: () => void): () => void;
  requestClose(): void;
  publishUiConfig(locale: ResolvedWidgetLocale, launcherLabel: string): void;
  close(): void;
};

export function installWidgetShellHandshake(
  targetWindow: Window,
  publicKey: string | null,
  baseHref: string,
): WidgetShellHandshake {
  let shellReady = false;
  let closed = false;
  let pendingProtocolEvent: MessageEvent<unknown> | null = null;
  let authGeneration = 0;
  let identity: VerifiedIdentity | null = null;
  let snapshot: WidgetShellAuthSnapshot = Object.freeze({
    auth: 'anonymous',
    identityToken: null,
    sessionRevision: 0,
    embedOrigin: null,
    attention: 'unknown',
  });
  const listeners = new Set<() => void>();

  const publish = (next: WidgetShellAuthSnapshot) => {
    snapshot = Object.freeze(next);
    for (const listener of listeners) listener();
  };

  const clearIdentity = (auth: Exclude<WidgetShellAuthSnapshot['auth'], 'authenticated'>, embedOrigin: string) => {
    identity = null;
    publish({ ...snapshot, auth, identityToken: null, embedOrigin, sessionRevision: snapshot.sessionRevision + 1 });
  };

  const post = (event: MessageEvent<unknown>, value: unknown) => {
    event.source?.postMessage(value, { targetOrigin: event.origin });
  };

  const postToParent = (value: unknown) => {
    if (!snapshot.embedOrigin) return;
    targetWindow.parent.postMessage(value, { targetOrigin: snapshot.embedOrigin });
  };

  const respond = (event: MessageEvent<unknown>) => {
    if (isPandaChatWidgetHandshake(event.data)) {
      if (snapshot.embedOrigin !== event.origin) {
        authGeneration += 1;
        clearIdentity('anonymous', event.origin);
      }
      post(event, createPandaChatWidgetShellReady());
      return;
    }

    if (isPandaChatWidgetSignOut(event.data)) {
      authGeneration += 1;
      clearIdentity('anonymous', event.origin);
      post(event, createPandaChatWidgetAuthResult('anonymous'));
      return;
    }

    if (isPandaChatWidgetSignIn(event.data)) {
      const token = event.data.token;
      const generation = authGeneration + 1;
      authGeneration = generation;
      // Keep the existing session while verifying a replacement from the same host.
      // Only a server-verified issuer and subject can inherit its conversation.
      if (!identity || snapshot.embedOrigin !== event.origin) clearIdentity('signing-in', event.origin);
      void verifyIdentity(publicKey, token, baseHref, event.origin).then((result) => {
        if (closed || generation !== authGeneration) return;
        if (typeof result === 'object') {
          const sameIdentity = identity?.issuer === result.issuer && identity.subject === result.subject;
          identity = result;
          publish({
            ...snapshot,
            auth: 'authenticated',
            identityToken: token,
            sessionRevision: sameIdentity ? snapshot.sessionRevision : snapshot.sessionRevision + 1,
          });
          post(event, createPandaChatWidgetAuthResult('authenticated'));
        } else if (result === 'expired') {
          clearIdentity('expired', event.origin);
          post(event, createPandaChatWidgetAuthResult('expired', 'AUTH_EXPIRED'));
        } else {
          clearIdentity('error', event.origin);
          post(event, createPandaChatWidgetAuthResult('error', 'AUTH_REJECTED'));
        }
      });
      return;
    }

    if (isPandaChatWidgetAttentionState(event.data)) {
      if (!snapshot.embedOrigin || snapshot.embedOrigin !== event.origin) return;
      publish({
        ...snapshot,
        attention: event.data.attentive ? 'attentive' : 'unseen',
      });
      return;
    }

    if (isPandaChatWidgetProtocolMessage(event.data)) post(event, event.data);
  };

  const handleMessage = (event: MessageEvent<unknown>) => {
    if (closed || event.source !== targetWindow.parent) return;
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
    getSnapshot() {
      return snapshot;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    requestClose() {
      if (!closed) postToParent(createPandaChatWidgetCloseRequest());
    },
    publishUiConfig(locale, launcherLabel) {
      if (!closed) postToParent(createPandaChatWidgetUiConfig(locale, launcherLabel));
    },
    close() {
      if (closed) return;
      closed = true;
      authGeneration += 1;
      pendingProtocolEvent = null;
      listeners.clear();
      targetWindow.removeEventListener('message', handleMessage);
    },
  };
}

async function verifyIdentity(
  publicKey: string | null,
  token: string,
  baseHref: string,
  embedOrigin: string,
): Promise<VerifiedIdentity | 'expired' | 'rejected'> {
  if (!publicKey) return 'rejected';
  try {
    const response = await fetch(new URL(`/api/widgets/${encodeURIComponent(publicKey)}/auth/verify`, baseHref), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Panda-Embed-Origin': embedOrigin,
      },
      credentials: 'same-origin',
    });
    if (response.ok) {
      const { actor } = await response.json();
      if (
        actor?.kind !== 'authenticated-user'
        || typeof actor.issuer !== 'string' || !actor.issuer.trim()
        || typeof actor.subject !== 'string' || !actor.subject.trim()
      ) return 'rejected';
      return { issuer: actor.issuer, subject: actor.subject };
    }
    if (response.status === 401) {
      const body = await response.json().catch(() => null) as { error?: unknown } | null;
      if (body?.error === 'token_expired') return 'expired';
    }
    return 'rejected';
  } catch {
    return 'rejected';
  }
}
