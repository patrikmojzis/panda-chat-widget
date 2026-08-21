import { useEffect, useMemo, useState } from 'react';
import { getWidgetTranslations, isWidgetLocale, resolveWidgetLocale, type WidgetLocale } from '@panda-chat-widget/shared/widget-locale';

import { WidgetComposer, WidgetEmptyConversation, WidgetHeader } from './widget-chat-view';
import { resolveWidgetTheme } from './widget-theme';

export const DESIGN_PREVIEW_MESSAGE = 'panda-chat-widget:design-preview' as const;
export const DESIGN_PREVIEW_READY_MESSAGE = 'panda-chat-widget:design-preview-ready' as const;

export type DesignPreviewConfig = {
  assistant: { displayName: string; avatarUrl: string | null };
  launcher: { label: string; icon: 'message' };
  welcome: { title: string; subtitle: string };
  theme: { colorMode: 'light' | 'dark' | 'system'; accent: 'blue'; radius: 'md' };
  locale: WidgetLocale;
};

const DEFAULT_PREVIEW_CONFIG: DesignPreviewConfig = {
  assistant: { displayName: 'Panda', avatarUrl: null },
  launcher: { label: 'Open chat', icon: 'message' },
  welcome: { title: 'How can I help?', subtitle: 'Ask me anything or describe what you need help with.' },
  theme: { colorMode: 'system', accent: 'blue', radius: 'md' },
  locale: 'en',
};

export function DesignPreview({ parentOrigin }: { parentOrigin: string | null }) {
  const [config, setConfig] = useState(DEFAULT_PREVIEW_CONFIG);
  const resolvedLocale = resolveWidgetLocale(config.locale, navigator.languages);
  const translations = getWidgetTranslations(resolvedLocale);
  const theme = resolveWidgetTheme(config.theme);
  const textareaRef = useMemo(() => ({ current: null }), []);

  useEffect(() => {
    document.documentElement.lang = resolvedLocale;
  }, [resolvedLocale]);

  useEffect(() => {
    if (!parentOrigin || window.parent === window) return;

    const handleMessage = (event: MessageEvent<unknown>) => {
      if (event.source !== window.parent || event.origin !== parentOrigin || !isDesignPreviewMessage(event.data)) return;
      setConfig(event.data.config);
    };
    window.addEventListener('message', handleMessage);
    window.parent.postMessage({ type: DESIGN_PREVIEW_READY_MESSAGE }, parentOrigin);
    return () => window.removeEventListener('message', handleMessage);
  }, [parentOrigin]);

  return (
    <main className="widget-shell" aria-label={translations.shellLabel} data-design-preview="true">
      <section
        className={`widget-panel ${theme.className}`}
        aria-label={`${config.assistant.displayName} ${translations.chatLabel}`}
        data-color-mode={theme.colorMode}
        data-accent={theme.accent}
        data-radius={theme.radius}
      >
        <WidgetHeader assistantName={config.assistant.displayName} avatarUrl={config.assistant.avatarUrl} />
        <div className="widget-chat" aria-label={`${config.assistant.displayName} ${translations.conversationLabel}`}>
          <div className="widget-chat__message-region">
            <div className="widget-chat__messages">
              <WidgetEmptyConversation title={config.welcome.title} subtitle={config.welcome.subtitle} />
            </div>
          </div>
          <WidgetComposer
            canSend={false}
            draftMessage=""
            isSending={false}
            sendStatus="idle"
            textareaRef={textareaRef}
            translations={translations}
            onChange={() => undefined}
            onKeyDown={() => undefined}
            onSubmit={(event) => event.preventDefault()}
          />
        </div>
      </section>
    </main>
  );
}

function isDesignPreviewMessage(value: unknown): value is { type: typeof DESIGN_PREVIEW_MESSAGE; config: DesignPreviewConfig } {
  if (!isRecord(value) || value.type !== DESIGN_PREVIEW_MESSAGE || !isRecord(value.config)) return false;
  const config = value.config;
  return isRecord(config.assistant)
    && typeof config.assistant.displayName === 'string'
    && (typeof config.assistant.avatarUrl === 'string' || config.assistant.avatarUrl === null)
    && isRecord(config.launcher)
    && typeof config.launcher.label === 'string'
    && config.launcher.icon === 'message'
    && isRecord(config.welcome)
    && typeof config.welcome.title === 'string'
    && typeof config.welcome.subtitle === 'string'
    && isRecord(config.theme)
    && (config.theme.colorMode === 'light' || config.theme.colorMode === 'dark' || config.theme.colorMode === 'system')
    && config.theme.accent === 'blue'
    && config.theme.radius === 'md'
    && isWidgetLocale(config.locale);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
