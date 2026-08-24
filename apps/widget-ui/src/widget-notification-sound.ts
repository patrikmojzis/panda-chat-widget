import type { WidgetConversationMessage } from './widget-chat';

export type WidgetAttentionState = 'unknown' | 'attentive' | 'unseen';

export type WidgetNotificationSoundInput = {
  attention: WidgetAttentionState;
  conversationId: string;
  alreadyKnown: boolean;
  message: WidgetConversationMessage;
};

type WidgetAudioElement = Pick<HTMLAudioElement, 'currentTime' | 'pause' | 'play' | 'preload'>;
type WidgetAudioFactory = (soundUrl: string) => WidgetAudioElement;

export type WidgetNotificationSoundPlayer = {
  play(): void;
  close(): void;
};

export type WidgetNotificationSoundSession = {
  seedHistory(conversationId: string, messages: readonly WidgetConversationMessage[]): void;
  handleMessage(message: WidgetConversationMessage): void;
  close(): void;
};

export function shouldPlayWidgetNotificationSound(input: WidgetNotificationSoundInput): boolean {
  const messageKind = input.message.kind ?? 'message';
  return input.attention === 'unseen'
    && !input.alreadyKnown
    && input.message.conversationId === input.conversationId
    && input.message.sender === 'agent'
    && (messageKind === 'message' || messageKind === 'progress');
}

export function createWidgetNotificationSoundPlayer(
  soundUrl: string,
  createAudio: WidgetAudioFactory = (url) => new Audio(url),
): WidgetNotificationSoundPlayer {
  let audio: WidgetAudioElement;

  try {
    audio = createAudio(soundUrl);
    audio.preload = 'auto';
  } catch {
    return { play() {}, close() {} };
  }

  return {
    play() {
      try {
        audio.currentTime = 0;
        void audio.play().catch(() => undefined);
      } catch {
        // Browser autoplay policy and media failures must never interrupt chat.
      }
    },
    close() {
      try {
        audio.pause();
      } catch {
        // The element is already disposable; cleanup remains best-effort.
      }
    },
  };
}

export function createWidgetNotificationSoundSession(
  player: WidgetNotificationSoundPlayer,
  readAttention: () => WidgetAttentionState,
): WidgetNotificationSoundSession {
  let closed = false;
  let conversationId: string | null = null;
  let knownMessageIds = new Set<string>();

  return {
    seedHistory(nextConversationId, messages) {
      if (closed) return;
      conversationId = nextConversationId;
      knownMessageIds = new Set(messages.map((message) => message.id));
    },
    handleMessage(message) {
      if (closed || !conversationId) return;
      const alreadyKnown = knownMessageIds.has(message.id);
      const shouldPlaySound = shouldPlayWidgetNotificationSound({
        attention: readAttention(),
        conversationId,
        alreadyKnown,
        message,
      });

      if (message.conversationId === conversationId && !alreadyKnown) {
        knownMessageIds.add(message.id);
      }

      if (shouldPlaySound) player.play();
    },
    close() {
      if (closed) return;
      closed = true;
      knownMessageIds.clear();
      player.close();
    },
  };
}
