export const WIDGET_LOCALES = ['auto', 'en', 'sk', 'cs'] as const;
export const RESOLVED_WIDGET_LOCALES = ['en', 'sk', 'cs'] as const;

export type WidgetLocale = (typeof WIDGET_LOCALES)[number];
export type ResolvedWidgetLocale = (typeof RESOLVED_WIDGET_LOCALES)[number];

export type WidgetTranslations = {
  shellLabel: string;
  chatLabel: string;
  conversationLabel: string;
  missingKeyTitle: string;
  missingKeyBody: string;
  loadingTitle: string;
  loadingBody: string;
  unavailableTitle: string;
  unavailableBody: string;
  signingInTitle: string;
  authenticationFailedTitle: string;
  authenticationFailedBody: string;
  startingTitle: string;
  startingBody: string;
  startFailedTitle: string;
  startFailedBody: string;
  retry: string;
  you: string;
  isTyping: string;
  messageLabel: string;
  composerPlaceholder: string;
  composerHint: string;
  sending: string;
  sendFailed: string;
  sendingMessage: string;
  sendMessage: string;
  jumpToLatest: string;
  openChat: string;
  hideChat: string;
  closeChat: string;
  panelLabel: string;
  iframeTitle: string;
};

export const WIDGET_TRANSLATIONS: Readonly<Record<ResolvedWidgetLocale, Readonly<WidgetTranslations>>> = {
  en: {
    shellLabel: 'Panda chat widget',
    chatLabel: 'chat',
    conversationLabel: 'conversation',
    missingKeyTitle: 'Chat is not ready',
    missingKeyBody: 'Please try again later.',
    loadingTitle: 'Loading chat…',
    loadingBody: 'This should only take a moment.',
    unavailableTitle: 'Chat is unavailable',
    unavailableBody: 'Please try again later.',
    signingInTitle: 'Signing you in…',
    authenticationFailedTitle: 'Chat authentication failed',
    authenticationFailedBody: 'Refresh the page and try again.',
    startingTitle: 'Starting chat…',
    startingBody: 'Connecting you now.',
    startFailedTitle: 'Chat couldn’t start',
    startFailedBody: 'Try again now, or come back later.',
    retry: 'Try again',
    you: 'You',
    isTyping: 'is typing',
    messageLabel: 'Message',
    composerPlaceholder: 'Ask, search, or chat…',
    composerHint: 'Press Enter to send. Shift+Enter for a new line.',
    sending: 'Sending…',
    sendFailed: 'Couldn’t send. Try again.',
    sendingMessage: 'Sending message',
    sendMessage: 'Send message',
    jumpToLatest: 'Jump to latest',
    openChat: 'Open chat',
    hideChat: 'Hide chat',
    closeChat: 'Close chat',
    panelLabel: 'Chat widget',
    iframeTitle: 'Panda chat widget',
  },
  sk: {
    shellLabel: 'Chat Panda',
    chatLabel: 'chat',
    conversationLabel: 'konverzácia',
    missingKeyTitle: 'Chat nie je pripravený',
    missingKeyBody: 'Skúste to znova neskôr.',
    loadingTitle: 'Načítava sa chat…',
    loadingBody: 'Potrvá to len chvíľu.',
    unavailableTitle: 'Chat nie je dostupný',
    unavailableBody: 'Skúste to znova neskôr.',
    signingInTitle: 'Prihlasujeme vás…',
    authenticationFailedTitle: 'Overenie chatu zlyhalo',
    authenticationFailedBody: 'Obnovte stránku a skúste to znova.',
    startingTitle: 'Spúšťa sa chat…',
    startingBody: 'Pripájame vás.',
    startFailedTitle: 'Chat sa nepodarilo spustiť',
    startFailedBody: 'Skúste to znova teraz alebo neskôr.',
    retry: 'Skúsiť znova',
    you: 'Vy',
    isTyping: 'píše',
    messageLabel: 'Správa',
    composerPlaceholder: 'Opýtajte sa alebo napíšte správu…',
    composerHint: 'Enter odošle správu. Shift+Enter vloží nový riadok.',
    sending: 'Odosiela sa…',
    sendFailed: 'Správu sa nepodarilo odoslať. Skúste znova.',
    sendingMessage: 'Odosiela sa správa',
    sendMessage: 'Odoslať správu',
    jumpToLatest: 'Prejsť na najnovšie',
    openChat: 'Otvoriť chat',
    hideChat: 'Skryť chat',
    closeChat: 'Zavrieť chat',
    panelLabel: 'Chat',
    iframeTitle: 'Chat Panda',
  },
  cs: {
    shellLabel: 'Chat Panda',
    chatLabel: 'chat',
    conversationLabel: 'konverzace',
    missingKeyTitle: 'Chat není připraven',
    missingKeyBody: 'Zkuste to znovu později.',
    loadingTitle: 'Načítá se chat…',
    loadingBody: 'Bude to trvat jen chvíli.',
    unavailableTitle: 'Chat není dostupný',
    unavailableBody: 'Zkuste to znovu později.',
    signingInTitle: 'Přihlašujeme vás…',
    authenticationFailedTitle: 'Ověření chatu selhalo',
    authenticationFailedBody: 'Obnovte stránku a zkuste to znovu.',
    startingTitle: 'Spouští se chat…',
    startingBody: 'Připojujeme vás.',
    startFailedTitle: 'Chat se nepodařilo spustit',
    startFailedBody: 'Zkuste to znovu nyní nebo později.',
    retry: 'Zkusit znovu',
    you: 'Vy',
    isTyping: 'píše',
    messageLabel: 'Zpráva',
    composerPlaceholder: 'Zeptejte se nebo napište zprávu…',
    composerHint: 'Enter odešle zprávu. Shift+Enter vloží nový řádek.',
    sending: 'Odesílá se…',
    sendFailed: 'Zprávu se nepodařilo odeslat. Zkuste znovu.',
    sendingMessage: 'Odesílá se zpráva',
    sendMessage: 'Odeslat zprávu',
    jumpToLatest: 'Přejít na nejnovější',
    openChat: 'Otevřít chat',
    hideChat: 'Skrýt chat',
    closeChat: 'Zavřít chat',
    panelLabel: 'Chat',
    iframeTitle: 'Chat Panda',
  },
};

export function isWidgetLocale(value: unknown): value is WidgetLocale {
  return typeof value === 'string' && WIDGET_LOCALES.includes(value as WidgetLocale);
}

export function isResolvedWidgetLocale(value: unknown): value is ResolvedWidgetLocale {
  return typeof value === 'string' && RESOLVED_WIDGET_LOCALES.includes(value as ResolvedWidgetLocale);
}

export function resolveWidgetLocale(
  locale: WidgetLocale,
  navigatorLanguages: readonly string[] = [],
): ResolvedWidgetLocale {
  if (locale !== 'auto') return locale;

  for (const language of navigatorLanguages) {
    const prefix = language.trim().toLowerCase().split(/[-_]/, 1)[0];
    if (prefix === 'en' || prefix === 'sk' || prefix === 'cs') return prefix;
  }

  return 'en';
}

export function getWidgetTranslations(locale: ResolvedWidgetLocale): Readonly<WidgetTranslations> {
  return WIDGET_TRANSLATIONS[locale];
}
