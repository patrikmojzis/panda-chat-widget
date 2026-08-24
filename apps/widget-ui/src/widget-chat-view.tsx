import {
  useEffect,
  useState,
  type ChangeEventHandler,
  type FormEventHandler,
  type KeyboardEventHandler,
  type ReactNode,
  type RefObject,
} from 'react';
import Markdown, { type Components } from 'react-markdown';
import { PANDA_SPARKLE_PATHS, PANDA_SPARKLE_VIEW_BOX } from '@panda-chat-widget/shared/widget-brand';
import type { WidgetTranslations } from '@panda-chat-widget/shared/widget-locale';
import type { WidgetConversationMessage } from './widget-chat';

const markdownComponents: Components = {
  a({ node: _node, ...props }) {
    return <a {...props} target="_blank" rel="noreferrer noopener" />;
  },
};

type WidgetStateMessageProps = {
  tone: 'loading' | 'empty' | 'error';
  title: string;
  body: string;
  role?: 'status' | 'alert';
  action?: ReactNode;
};

const TYPING_BLOOM_FRAMES = ['·', '•', '✦', '✶', '✹', '✺', '✹', '✶', '✦', '•'] as const;
const TYPING_BLOOM_INTERVAL_MS = 120;
const TYPING_BLOOM_REDUCED_MOTION_FRAME_INDEX = 2;

export function WidgetStateMessage({ tone, title, body, role = 'status', action }: WidgetStateMessageProps) {
  return (
    <section className={`widget-state widget-state--${tone}`}>
      <div key={role} className="widget-state__content" role={role} aria-live={role === 'alert' ? 'assertive' : 'polite'}>
        <span className="widget-state__icon" aria-hidden="true">
          <SparklesIcon />
        </span>
        <h2>{title}</h2>
        <p>{body}</p>
      </div>
      {action}
    </section>
  );
}

export function WidgetHeader({ assistantName, avatarUrl }: { assistantName: string; avatarUrl: string | null }) {
  return (
    <header className="widget-header">
      <span className="widget-header__avatar" aria-hidden="true">
        {avatarUrl ? <img src={avatarUrl} alt="" /> : <SparklesIcon />}
      </span>
      <div className="widget-header__copy">
        <strong>{assistantName}</strong>
      </div>
    </header>
  );
}

export function WidgetEmptyConversation({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="widget-chat__empty">
      <span className="widget-chat__empty-icon" aria-hidden="true">
        <SparklesIcon />
      </span>
      <div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
    </div>
  );
}

export function WidgetMessageList({
  assistantName,
  messages,
  showTyping = false,
  translations,
}: {
  assistantName: string;
  messages: WidgetConversationMessage[];
  showTyping?: boolean;
  translations: Readonly<WidgetTranslations>;
}) {
  return (
    <ol className="widget-chat__message-list">
      {messages.map((message) => (
        <li
          key={message.id}
          className="widget-chat__message"
          data-sender={message.sender}
          data-kind={message.kind ?? 'message'}
        >
          <span className="sr-only">{message.sender === 'visitor' ? translations.you : assistantName}: </span>
          <div className="widget-chat__message-content">
            <Markdown components={markdownComponents} skipHtml>{message.body}</Markdown>
          </div>
        </li>
      ))}
      {showTyping ? (
        <li className="widget-chat__typing-item">
          <WidgetTypingIndicator assistantName={assistantName} translations={translations} />
        </li>
      ) : null}
    </ol>
  );
}

export function WidgetTypingIndicator({
  assistantName,
  translations,
}: {
  assistantName: string;
  translations: Readonly<WidgetTranslations>;
}) {
  const [frameIndex, setFrameIndex] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      ? TYPING_BLOOM_REDUCED_MOTION_FRAME_INDEX
      : 0
  ));

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const intervalId = window.setInterval(() => {
      setFrameIndex((currentFrame) => (currentFrame + 1) % TYPING_BLOOM_FRAMES.length);
    }, TYPING_BLOOM_INTERVAL_MS);

    return () => window.clearInterval(intervalId);
  }, []);

  return (
    <div className="widget-chat__typing" role="status" aria-label={`${assistantName} ${translations.isTyping}`}>
      <span className="sr-only">{assistantName} {translations.isTyping}…</span>
      <span className="widget-chat__typing-bloom" aria-hidden="true">{TYPING_BLOOM_FRAMES[frameIndex]}</span>
    </div>
  );
}

type WidgetComposerProps = {
  canSend: boolean;
  draftMessage: string;
  isSending: boolean;
  sendStatus: 'idle' | 'sending' | 'error';
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  translations: Readonly<WidgetTranslations>;
  onChange: ChangeEventHandler<HTMLTextAreaElement>;
  onKeyDown: KeyboardEventHandler<HTMLTextAreaElement>;
  onSubmit: FormEventHandler<HTMLFormElement>;
};

export function WidgetComposer({
  canSend,
  draftMessage,
  isSending,
  onChange,
  onKeyDown,
  onSubmit,
  sendStatus,
  textareaRef,
  translations,
}: WidgetComposerProps) {
  const visibleStatus = sendStatus === 'sending'
    ? translations.sending
    : sendStatus === 'error'
      ? translations.sendFailed
      : '';

  return (
    <form className="widget-chat__composer" onSubmit={onSubmit} data-send-status={sendStatus} aria-busy={isSending}>
      <div className="widget-chat__composer-control">
        <label className="sr-only" htmlFor="widget-chat-message-input">{translations.messageLabel}</label>
        <textarea
          ref={textareaRef}
          id="widget-chat-message-input"
          rows={1}
          value={draftMessage}
          onChange={onChange}
          onKeyDown={onKeyDown}
          placeholder={translations.composerPlaceholder}
          autoComplete="off"
          enterKeyHint="send"
          aria-describedby="widget-chat-composer-hint widget-chat-composer-status"
          disabled={isSending}
        />
        <div className="widget-chat__composer-footer">
          <p id="widget-chat-composer-status" className="widget-chat__composer-status" role={sendStatus === 'error' ? 'alert' : 'status'}>
            {visibleStatus}
          </p>
          <button type="submit" disabled={!canSend} aria-label={isSending ? translations.sendingMessage : translations.sendMessage}>
            {isSending ? <SpinnerIcon /> : <ArrowUpIcon />}
          </button>
        </div>
      </div>
      <span id="widget-chat-composer-hint" className="sr-only">{translations.composerHint}</span>
    </form>
  );
}

export function SparklesIcon() {
  return (
    <svg viewBox={PANDA_SPARKLE_VIEW_BOX} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PANDA_SPARKLE_PATHS.map((path) => <path key={path} d={path} />)}
    </svg>
  );
}

function ArrowUpIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 12 7-7 7 7" />
      <path d="M12 19V5" />
    </svg>
  );
}

function SpinnerIcon() {
  return (
    <svg className="widget-chat__spinner" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-6.2-8.6" />
    </svg>
  );
}
