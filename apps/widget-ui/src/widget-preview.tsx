import { type FormEvent, type KeyboardEvent, StrictMode, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getWidgetTranslations } from '@panda-chat-widget/shared/widget-locale';
import type { WidgetConversationMessage } from './widget-chat';
import {
  WidgetComposer,
  WidgetEmptyConversation,
  WidgetHeader,
  WidgetMessageList,
} from './widget-chat-view';
import { resolveWidgetComposerKeyAction } from './widget-composer';
import './styles.css';

const previewMessages: WidgetConversationMessage[] = [
  {
    id: 'preview-1',
    conversationId: 'preview',
    seq: 1,
    sender: 'visitor',
    kind: 'message',
    replyToMessageId: null,
    clientMessageId: 'preview-client-1',
    body: 'Can you help me choose the right product for a small clinic?',
    createdAt: '2026-07-23T12:00:00.000Z',
  },
  {
    id: 'preview-2',
    conversationId: 'preview',
    seq: 2,
    sender: 'agent',
    kind: 'message',
    replyToMessageId: 'preview-1',
    clientMessageId: null,
    body: 'Of course. Here are the **three things** I need:\n\n1. Number of users\n2. Common procedures\n3. Your preferred workflow\n\nYou can also [review the product guide](https://example.com).',
    createdAt: '2026-07-23T12:00:01.000Z',
  },
];
const previewTranslations = getWidgetTranslations('en');

function WidgetPreview() {
  const previewParams = new URLSearchParams(window.location.search);
  const startsEmpty = previewParams.has('empty');
  const showsTyping = previewParams.has('typing');
  const colorMode = previewParams.has('dark') ? 'dark' : 'light';
  const [messages, setMessages] = useState<WidgetConversationMessage[]>(startsEmpty ? [] : previewMessages);
  const [draft, setDraft] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  function submitPreview(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const body = draft.trim();
    if (!body) return;

    setMessages((current) => [
      ...current,
      {
        id: `preview-${current.length + 1}`,
        conversationId: 'preview',
        seq: current.length + 1,
        sender: 'visitor',
        kind: 'message',
        replyToMessageId: null,
        clientMessageId: `preview-client-${current.length + 1}`,
        body,
        createdAt: new Date().toISOString(),
      },
    ]);
    setDraft('');
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    const action = resolveWidgetComposerKeyAction(event, draft);
    if (!action.shouldPreventDefault) return;
    event.preventDefault();
    if (action.shouldSubmit) submitPreview();
  }

  return (
    <main className="widget-shell" aria-label="Panda chat widget visual preview">
      <section
        className={`widget-panel widget-panel--mode-${colorMode} widget-panel--accent-blue widget-panel--radius-md`}
        data-color-mode={colorMode}
        data-accent="blue"
        data-radius="md"
      >
        <WidgetHeader assistantName="Panda Assistant" avatarUrl={null} />
        <div className="widget-chat" aria-label="Panda Assistant conversation">
          <div className="widget-chat__message-region">
            <div className="widget-chat__messages" aria-live="polite">
              {messages.length === 0 ? (
                <WidgetEmptyConversation
                  title="How can I help?"
                  subtitle="Ask me anything or describe what you need help with."
                />
              ) : (
                <WidgetMessageList
                  assistantName="Panda Assistant"
                  messages={messages}
                  showTyping={showsTyping}
                  translations={previewTranslations}
                />
              )}
            </div>
          </div>
          <WidgetComposer
            canSend={draft.trim().length > 0}
            draftMessage={draft}
            isSending={false}
            sendStatus="idle"
            textareaRef={textareaRef}
            translations={previewTranslations}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            onSubmit={submitPreview}
          />
        </div>
      </section>
    </main>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Widget preview root not found');

createRoot(rootElement).render(
  <StrictMode>
    <WidgetPreview />
  </StrictMode>,
);
