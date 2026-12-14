import { type FormEvent, type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  getWidgetTranslations,
  resolveWidgetLocale,
  type ResolvedWidgetLocale,
  type WidgetTranslations,
} from '@panda-chat-widget/shared/widget-locale';
import {
  applyWidgetChatMessage,
  createWidgetChatMessagesState,
  createWidgetClientMessageId,
  createWidgetConversation,
  createWidgetVisitorSession,
  widgetTypingRemainingMs,
  listWidgetMessages,
  sendWidgetMessage,
  subscribeToWidgetMessages,
  type WidgetChatMessagesState,
  type WidgetConversationMessage,
} from './widget-chat';
import {
  loadWidgetBootstrap,
  type WidgetBootstrapLoadState,
  type WidgetBootstrapResponse,
} from './widget-bootstrap';
import { resolveWidgetComposerKeyAction } from './widget-composer';
import {
  WidgetComposer,
  WidgetEmptyConversation,
  WidgetHeader,
  WidgetMessageList,
  WidgetStateMessage,
} from './widget-chat-view';
import type { WidgetPublicKeyState } from './widget-public-key';
import { resolveWidgetTheme } from './widget-theme';
import { getOrCreateWidgetVisitorKey } from './widget-visitor-identity';
import type { WidgetShellHandshake } from './widget-shell-handshake';
import softPebbleSoundUrl from './assets/soft-pebble.wav?url';
import {
  createWidgetNotificationSoundPlayer,
  createWidgetNotificationSoundSession,
  type WidgetAttentionState,
  type WidgetNotificationSoundSession,
} from './widget-notification-sound';

type AppProps = {
  widgetPublicKey: WidgetPublicKeyState;
  bootstrapBaseHref: string;
  onShellReady?: () => void;
  shellHandshake: WidgetShellHandshake;
};

type WidgetChatState =
  | {
      status: 'loading';
    }
  | {
      status: 'ready';
      visitorSessionId: string;
      conversationId: string;
      messageState: WidgetChatMessagesState;
      sendStatus: 'idle' | 'sending' | 'error';
    }
  | {
      status: 'error';
    };

function publicKeyFromState(widgetPublicKey: WidgetPublicKeyState): string | null {
  return widgetPublicKey.status === 'configured' ? widgetPublicKey.publicKey : null;
}

function initialBootstrapState(publicKey: string | null): WidgetBootstrapLoadState {
  return publicKey ? { status: 'loading' } : { status: 'missing_key' };
}

export function App({ widgetPublicKey, bootstrapBaseHref, onShellReady, shellHandshake }: AppProps) {
  const publicKey = publicKeyFromState(widgetPublicKey);
  const shellAuth = useSyncExternalStore(
    shellHandshake.subscribe,
    shellHandshake.getSnapshot,
    shellHandshake.getSnapshot,
  );
  const [bootstrapState, setBootstrapState] = useState<WidgetBootstrapLoadState>(() =>
    initialBootstrapState(publicKey),
  );
  const resolvedLocale: ResolvedWidgetLocale = bootstrapState.status === 'loaded'
    ? resolveWidgetLocale(bootstrapState.bootstrap.config.locale, navigator.languages)
    : 'en';
  const translations = getWidgetTranslations(resolvedLocale);

  useLayoutEffect(() => {
    onShellReady?.();
  }, [onShellReady]);

  useEffect(() => {
    let isCurrent = true;

    if (!publicKey) {
      setBootstrapState({ status: 'missing_key' });
      return () => {
        isCurrent = false;
      };
    }

    if (!shellAuth.embedOrigin) {
      setBootstrapState({ status: 'loading' });
      return () => {
        isCurrent = false;
      };
    }

    setBootstrapState({ status: 'loading' });

    void loadWidgetBootstrap(publicKey, {
      baseHref: bootstrapBaseHref,
      embedOrigin: shellAuth.embedOrigin,
    }).then((nextState) => {
      if (isCurrent) {
        setBootstrapState(nextState);
      }
    });

    return () => {
      isCurrent = false;
    };
  }, [bootstrapBaseHref, publicKey, shellAuth.embedOrigin]);

  useEffect(() => {
    if (bootstrapState.status !== 'loaded') return;
    document.documentElement.lang = resolvedLocale;
    shellHandshake.publishUiConfig(resolvedLocale, bootstrapState.bootstrap.config.launcher.label);
  }, [bootstrapState, resolvedLocale, shellHandshake]);

  useEffect(() => {
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      shellHandshake.requestClose();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [shellHandshake]);

  return (
    <main className="widget-shell" aria-label={translations.shellLabel} data-state={bootstrapState.status}>
      <BootstrapPlaceholder
        state={bootstrapState}
        bootstrapBaseHref={bootstrapBaseHref}
        shellAuth={shellAuth}
        translations={translations}
      />
    </main>
  );
}

type BootstrapPlaceholderProps = {
  state: WidgetBootstrapLoadState;
  bootstrapBaseHref: string;
  shellAuth: ReturnType<WidgetShellHandshake['getSnapshot']>;
  translations: Readonly<WidgetTranslations>;
};

function BootstrapPlaceholder({ state, bootstrapBaseHref, shellAuth, translations }: BootstrapPlaceholderProps) {
  if (state.status === 'missing_key') {
    return <WidgetStateMessage tone="error" title={translations.missingKeyTitle} body={translations.missingKeyBody} role="alert" />;
  }

  if (state.status === 'loading') {
    return <WidgetStateMessage tone="loading" title={translations.loadingTitle} body={translations.loadingBody} />;
  }

  if (state.status === 'error') {
    return <WidgetStateMessage tone="error" title={translations.unavailableTitle} body={translations.unavailableBody} role="alert" />;
  }

  if (state.bootstrap.auth.policy === 'require-authenticated' && shellAuth.auth !== 'authenticated') {
    if (shellAuth.auth === 'signing-in' || shellAuth.auth === 'anonymous') {
      return <WidgetStateMessage tone="loading" title={translations.signingInTitle} body={translations.loadingBody} />;
    }
    return <WidgetStateMessage tone="error" title={translations.authenticationFailedTitle} body={translations.authenticationFailedBody} role="alert" />;
  }

  return <WelcomeState bootstrap={state.bootstrap} bootstrapBaseHref={bootstrapBaseHref} shellAuth={shellAuth} translations={translations} />;
}

type WelcomeStateProps = {
  bootstrap: WidgetBootstrapResponse;
  bootstrapBaseHref: string;
  shellAuth: ReturnType<WidgetShellHandshake['getSnapshot']>;
  translations: Readonly<WidgetTranslations>;
};

function WelcomeState({ bootstrap, bootstrapBaseHref, shellAuth, translations }: WelcomeStateProps) {
  const { assistant, theme: themeConfig, welcome } = bootstrap.config;
  const theme = resolveWidgetTheme(themeConfig);

  return (
    <section
      className={`widget-panel ${theme.className}`}
      aria-label={`${assistant.displayName} ${translations.chatLabel}`}
      data-color-mode={theme.colorMode}
      data-accent={theme.accent}
      data-radius={theme.radius}
    >
      <WidgetHeader assistantName={assistant.displayName} avatarUrl={assistant.avatarUrl} />
      <WidgetChat
        key={JSON.stringify([bootstrap.widget.publicKey, bootstrapBaseHref, shellAuth.sessionRevision])}
        publicKey={bootstrap.widget.publicKey}
        baseHref={bootstrapBaseHref}
        assistantName={assistant.displayName}
        welcomeTitle={welcome.title}
        welcomeSubtitle={welcome.subtitle}
        identityToken={shellAuth.identityToken}
        embedOrigin={shellAuth.embedOrigin}
        attention={shellAuth.attention}
        translations={translations}
      />
    </section>
  );
}

type WidgetChatProps = {
  publicKey: string;
  baseHref: string;
  assistantName: string;
  welcomeTitle: string;
  welcomeSubtitle: string;
  identityToken: string | null;
  embedOrigin: string | null;
  attention: WidgetAttentionState;
  translations: Readonly<WidgetTranslations>;
};

function useTypingIndicator(messages: WidgetConversationMessage[] | null) {
  const [isAgentReplyPending, setAgentReplyPending] = useState(false);

  useEffect(() => {
    const remaining = messages ? widgetTypingRemainingMs(messages) : 0;
    setAgentReplyPending(remaining > 0);
    if (!remaining) return;
    const timeout = window.setTimeout(() => setAgentReplyPending(false), remaining);
    return () => window.clearTimeout(timeout);
  }, [messages]);

  return isAgentReplyPending;
}

function WidgetChat({ publicKey, baseHref, assistantName, welcomeTitle, welcomeSubtitle, identityToken, embedOrigin, attention, translations }: WidgetChatProps) {
  const [chatState, setChatState] = useState<WidgetChatState>({ status: 'loading' });
  const [initializationAttempt, setInitializationAttempt] = useState(0);
  const [draftMessage, setDraftMessage] = useState('');
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [composerFocusSettleTick, setComposerFocusSettleTick] = useState(0);
  const draftMessageRef = useRef('');
  const interactionEpochRef = useRef(0);
  const pendingComposerFocusRef = useRef<{
    textarea: HTMLTextAreaElement;
    interactionEpoch: number;
    publicKey: string;
    visitorSessionId: string;
    conversationId: string;
  } | null>(null);
  const latestComposerScopeRef = useRef<{
    publicKey: string;
    visitorSessionId: string;
    conversationId: string;
  } | null>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const sendInFlightRef = useRef(false);
  const pendingSendAttemptRef = useRef<{
    publicKey: string;
    visitorSessionId: string;
    conversationId: string;
    normalizedBody: string;
    clientMessageId: string;
  } | null>(null);
  const messageScrollRef = useRef<HTMLDivElement | null>(null);
  const visitorKeyRef = useRef<{ publicKey: string; visitorKey: string } | null>(null);
  const retryPendingRef = useRef(false);
  const attentionRef = useRef<WidgetAttentionState>(attention);
  const notificationSoundSessionRef = useRef<WidgetNotificationSoundSession | null>(null);
  const followsLatestRef = useRef(true);
  const previousReadyConversationRef = useRef<{ conversationId: string; latestSeq: number } | null>(null);
  const messageCorrectionAnimationFrameRef = useRef<number | null>(null);
  const streamSeqRef = useRef(0);
  const readyVisitorSessionId = chatState.status === 'ready' ? chatState.visitorSessionId : null;
  const readyConversationId = chatState.status === 'ready' ? chatState.conversationId : null;
  const isAgentReplyPending = useTypingIndicator(chatState.status === 'ready' ? chatState.messageState.messages : null);
  const renderedMessageCount = chatState.status === 'ready' ? chatState.messageState.messages.length : 0;
  const latestRenderedSeq = chatState.status === 'ready' ? chatState.messageState.latestSeq : 0;
  latestComposerScopeRef.current = chatState.status === 'ready'
    ? { publicKey, visitorSessionId: chatState.visitorSessionId, conversationId: chatState.conversationId }
    : null;
  attentionRef.current = attention;

  useEffect(() => {
    const player = createWidgetNotificationSoundPlayer(softPebbleSoundUrl);
    const session = createWidgetNotificationSoundSession(player, () => attentionRef.current);
    notificationSoundSessionRef.current = session;

    return () => {
      if (notificationSoundSessionRef.current === session) notificationSoundSessionRef.current = null;
      session.close();
    };
  }, []);

  useEffect(() => {
    function markInteraction() {
      interactionEpochRef.current += 1;
    }

    function handleFocusIn(event: FocusEvent) {
      if (event.target !== document.body && event.target !== document.documentElement) {
        markInteraction();
      }
    }

    function handleWindowBlur(event: Event) {
      if (event.target === window) {
        markInteraction();
      }
    }

    window.addEventListener('pointerdown', markInteraction, true);
    window.addEventListener('keydown', markInteraction, true);
    window.addEventListener('focusin', handleFocusIn, true);
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      window.removeEventListener('pointerdown', markInteraction, true);
      window.removeEventListener('keydown', markInteraction, true);
      window.removeEventListener('focusin', handleFocusIn, true);
      window.removeEventListener('blur', handleWindowBlur);
      pendingComposerFocusRef.current = null;
    };
  }, []);

  useEffect(() => {
    // A verified account change remounts WidgetChat. A token refresh only
    // reconnects the stream once the conversation is initialized.
    if (readyConversationId !== null) return;
    let isCurrent = true;

    async function initializeChat() {
      try {
        let visitorKey = visitorKeyRef.current;

        if (!identityToken && visitorKey?.publicKey !== publicKey) {
          visitorKey = { publicKey, visitorKey: getOrCreateWidgetVisitorKey(publicKey) };
          visitorKeyRef.current = visitorKey;
        }

        const requestOptions = { baseHref, identityToken, embedOrigin };
        const visitorSessionResponse = await createWidgetVisitorSession(
          publicKey,
          identityToken ? null : visitorKey!.visitorKey,
          requestOptions,
        );

        if (!isCurrent) {
          return;
        }

        const conversationResponse = await createWidgetConversation(publicKey, visitorSessionResponse.visitorSession.id, {
          ...requestOptions,
        });

        if (!isCurrent) {
          return;
        }

        const messageListResponse = await listWidgetMessages(publicKey, {
          visitorSessionId: visitorSessionResponse.visitorSession.id,
          conversationId: conversationResponse.conversation.id,
        }, requestOptions);
        const messageState = createWidgetChatMessagesState(
          conversationResponse.conversation.id,
          messageListResponse.messages,
        );

        if (!isCurrent) {
          return;
        }

        notificationSoundSessionRef.current?.seedHistory(
          conversationResponse.conversation.id,
          messageState.messages,
        );
        streamSeqRef.current = messageState.latestSeq;
        setChatState({
          status: 'ready',
          visitorSessionId: visitorSessionResponse.visitorSession.id,
          conversationId: conversationResponse.conversation.id,
          messageState,
          sendStatus: 'idle',
        });

        retryPendingRef.current = false;
      } catch {
        if (isCurrent) {
          retryPendingRef.current = false;
          setChatState({ status: 'error' });
        }
      }
    }

    retryPendingRef.current = true;
    setChatState({ status: 'loading' });
    void initializeChat();

    return () => {
      isCurrent = false;
    };
  }, [baseHref, publicKey, identityToken, embedOrigin, initializationAttempt, readyConversationId]);

  useEffect(() => {
    if (readyVisitorSessionId === null || readyConversationId === null) return;
    let isCurrent = true;
    const subscription = subscribeToWidgetMessages(publicKey, {
      visitorSessionId: readyVisitorSessionId,
      conversationId: readyConversationId,
      afterSeq: streamSeqRef.current,
    }, {
      baseHref,
      identityToken,
      embedOrigin,
      onMessage: (message) => {
        if (!isCurrent) return;
        notificationSoundSessionRef.current?.handleMessage(message);
        // A send acknowledgement can arrive ahead of an earlier inbound event.
        // Resume from the last streamed message, not the last rendered one.
        streamSeqRef.current = Math.max(streamSeqRef.current, message.seq);
        setChatState((currentState) => mergeLiveMessage(currentState, message));
      },
    });

    return () => {
      isCurrent = false;
      subscription.close();
    };
  }, [baseHref, publicKey, identityToken, embedOrigin, readyVisitorSessionId, readyConversationId]);

  useLayoutEffect(() => {
    const previousReadyConversation = previousReadyConversationRef.current;

    if (!readyConversationId) {
      previousReadyConversationRef.current = null;
      return;
    }

    const isNewConversation = previousReadyConversation?.conversationId !== readyConversationId;
    const hasHigherLatestSeq = previousReadyConversation !== null
      && !isNewConversation
      && latestRenderedSeq > previousReadyConversation.latestSeq;

    if (!isNewConversation && !hasHigherLatestSeq) {
      return;
    }

    previousReadyConversationRef.current = {
      conversationId: readyConversationId,
      latestSeq: latestRenderedSeq,
    };

    if (isNewConversation) {
      followsLatestRef.current = true;
      setShowJumpToLatest(false);
    }

    if (renderedMessageCount === 0) {
      return;
    }

    if (!followsLatestRef.current) {
      setShowJumpToLatest(true);
      return;
    }

    const messageScrollElement = messageScrollRef.current;

    if (!messageScrollElement) {
      return;
    }

    messageScrollElement.scrollTop = messageScrollElement.scrollHeight;

    const animationFrameId = requestAnimationFrame(() => {
      if (messageCorrectionAnimationFrameRef.current !== animationFrameId) {
        return;
      }

      messageCorrectionAnimationFrameRef.current = null;

      if (!followsLatestRef.current || messageScrollRef.current !== messageScrollElement) {
        return;
      }

      messageScrollElement.scrollTop = messageScrollElement.scrollHeight;
    });
    messageCorrectionAnimationFrameRef.current = animationFrameId;

    return () => {
      if (messageCorrectionAnimationFrameRef.current === animationFrameId) {
        cancelAnimationFrame(animationFrameId);
        messageCorrectionAnimationFrameRef.current = null;
      }
    };
  }, [readyConversationId, latestRenderedSeq]);

  useLayoutEffect(() => {
    const request = pendingComposerFocusRef.current;

    if (!request) {
      return;
    }

    pendingComposerFocusRef.current = null;
    const latestScope = latestComposerScopeRef.current;

    if (
      interactionEpochRef.current !== request.interactionEpoch
      || latestScope?.publicKey !== request.publicKey
      || latestScope.visitorSessionId !== request.visitorSessionId
      || latestScope.conversationId !== request.conversationId
      || composerTextareaRef.current !== request.textarea
      || !request.textarea.isConnected
      || request.textarea.disabled
      || !document.hasFocus()
    ) {
      return;
    }

    const activeElement = document.activeElement;

    if (activeElement !== document.body && activeElement !== document.documentElement && activeElement !== null) {
      return;
    }

    request.textarea.focus({ preventScroll: true });
  }, [composerFocusSettleTick]);

  useLayoutEffect(() => {
    const textarea = composerTextareaRef.current;

    if (!textarea) {
      return;
    }

    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 144)}px`;
  }, [draftMessage]);

  async function submitDraftMessage() {
    if (sendInFlightRef.current || chatState.status !== 'ready') {
      return;
    }

    const draftSource = draftMessageRef.current;
    const normalizedBody = draftSource.trim();

    if (!normalizedBody) {
      return;
    }

    let attempt: typeof pendingSendAttemptRef.current = null;
    sendInFlightRef.current = true;

    try {
      const pendingAttempt = pendingSendAttemptRef.current;
      attempt = pendingAttempt?.publicKey === publicKey
        && pendingAttempt.visitorSessionId === chatState.visitorSessionId
        && pendingAttempt.conversationId === chatState.conversationId
        && pendingAttempt.normalizedBody === normalizedBody
        ? pendingAttempt
        : {
            publicKey,
            visitorSessionId: chatState.visitorSessionId,
            conversationId: chatState.conversationId,
            normalizedBody,
            clientMessageId: createWidgetClientMessageId(),
          };
      pendingSendAttemptRef.current = attempt;
      draftMessageRef.current = '';
      setDraftMessage('');
      setChatState((currentState) => markSendStatus(currentState, 'sending'));

      const response = await sendWidgetMessage(attempt.publicKey, {
        visitorSessionId: attempt.visitorSessionId,
        conversationId: attempt.conversationId,
        clientMessageId: attempt.clientMessageId,
        body: attempt.normalizedBody,
      }, { baseHref, identityToken, embedOrigin });

      if (pendingSendAttemptRef.current === attempt) {
        pendingSendAttemptRef.current = null;
      }

      setChatState((currentState) => mergeLiveMessage(markSendStatus(currentState, 'idle'), response.message));
    } catch {
      setChatState((currentState) => markSendStatus(currentState, 'error'));

      if (attempt === null && draftMessageRef.current === draftSource) {
        draftMessageRef.current = normalizedBody;
        setDraftMessage(normalizedBody);
      } else if (attempt !== null && pendingSendAttemptRef.current === attempt) {
        draftMessageRef.current = attempt.normalizedBody;
        setDraftMessage(attempt.normalizedBody);
      }
    } finally {
      sendInFlightRef.current = false;
    }
  }

  function handleMessageScroll() {
    const messageScrollElement = messageScrollRef.current;

    if (!messageScrollElement) {
      return;
    }

    const followsLatest = Math.max(
      0,
      messageScrollElement.scrollHeight - messageScrollElement.clientHeight - messageScrollElement.scrollTop,
    ) <= 48;
    followsLatestRef.current = followsLatest;

    if (followsLatest) {
      setShowJumpToLatest(false);
    }
  }

  function handleJumpToLatest() {
    followsLatestRef.current = true;
    setShowJumpToLatest(false);

    const messageScrollElement = messageScrollRef.current;

    if (messageScrollElement) {
      messageScrollElement.scrollTop = messageScrollElement.scrollHeight;
    }
  }

  function handleRetry() {
    if (retryPendingRef.current) {
      return;
    }

    retryPendingRef.current = true;
    setChatState({ status: 'loading' });
    setInitializationAttempt((currentAttempt) => currentAttempt + 1);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    pendingComposerFocusRef.current = null;
    void submitDraftMessage();
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    const keyAction = resolveWidgetComposerKeyAction(event, draftMessage);

    if (!keyAction.shouldPreventDefault) {
      return;
    }

    event.preventDefault();
    const latestScope = latestComposerScopeRef.current;

    if (
      !keyAction.shouldSubmit
      || sendInFlightRef.current
      || event.currentTarget !== document.activeElement
      || !document.hasFocus()
      || !latestScope
    ) {
      return;
    }

    const request = {
      textarea: event.currentTarget,
      interactionEpoch: interactionEpochRef.current,
      publicKey: latestScope.publicKey,
      visitorSessionId: latestScope.visitorSessionId,
      conversationId: latestScope.conversationId,
    };
    pendingComposerFocusRef.current = request;
    void submitDraftMessage().finally(() => {
      if (pendingComposerFocusRef.current === request) {
        setComposerFocusSettleTick((currentTick) => currentTick + 1);
      }
    });
  }

  if (chatState.status === 'loading') {
    return <WidgetStateMessage tone="loading" title={translations.startingTitle} body={translations.startingBody} />;
  }

  if (chatState.status === 'error') {
    return (
      <WidgetStateMessage
        tone="error"
        title={translations.startFailedTitle}
        body={translations.startFailedBody}
        role="alert"
        action={(
          <button className="widget-state__action" type="button" onClick={handleRetry}>
            {translations.retry}
          </button>
        )}
      />
    );
  }

  const isSending = chatState.sendStatus === 'sending';
  const canSend = !isSending && draftMessage.trim().length > 0;
  return (
    <div className="widget-chat" aria-label={`${assistantName} ${translations.conversationLabel}`}>
      <div className="widget-chat__message-region">
        <div
          className="widget-chat__messages"
          aria-live="polite"
          ref={messageScrollRef}
          onScroll={handleMessageScroll}
        >
          {chatState.messageState.messages.length === 0 ? (
            <WidgetEmptyConversation title={welcomeTitle} subtitle={welcomeSubtitle} />
          ) : (
            <WidgetMessageList
              assistantName={assistantName}
              messages={chatState.messageState.messages}
              showTyping={isAgentReplyPending}
              translations={translations}
            />
          )}
        </div>
        {showJumpToLatest ? (
          <button className="widget-chat__jump-to-latest" type="button" onClick={handleJumpToLatest}>
            {translations.jumpToLatest}
          </button>
        ) : null}
      </div>
      <WidgetComposer
        canSend={canSend}
        draftMessage={draftMessage}
        isSending={isSending}
        sendStatus={chatState.sendStatus}
        textareaRef={composerTextareaRef}
        translations={translations}
        onChange={(event) => {
          pendingSendAttemptRef.current = null;
          draftMessageRef.current = event.target.value;
          setDraftMessage(event.target.value);
        }}
        onKeyDown={handleComposerKeyDown}
        onSubmit={handleSubmit}
      />
    </div>
  );
}

function mergeLiveMessage(chatState: WidgetChatState, message: WidgetConversationMessage): WidgetChatState {
  if (chatState.status !== 'ready') {
    return chatState;
  }

  return {
    ...chatState,
    messageState: applyWidgetChatMessage(chatState.messageState, message),
  };
}

function markSendStatus(chatState: WidgetChatState, sendStatus: 'idle' | 'sending' | 'error'): WidgetChatState {
  if (chatState.status !== 'ready') {
    return chatState;
  }

  return {
    ...chatState,
    sendStatus,
  };
}
