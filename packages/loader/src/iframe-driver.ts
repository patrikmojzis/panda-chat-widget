/** Exact-origin iframe handshake and shell-ready driver. */

import {
  createPandaChatWidgetAttentionState,
  createPandaChatWidgetHandshake,
  createPandaChatWidgetSignIn,
  createPandaChatWidgetSignOut,
  isPandaChatWidgetAuthResult,
  isPandaChatWidgetCloseRequest,
  isPandaChatWidgetProtocolMessage,
  isPandaChatWidgetShellReady,
  isPandaChatWidgetUiConfig,
} from '@panda-chat-widget/shared/widget-protocol';
import { PANDA_SPARKLE_PATHS, PANDA_SPARKLE_VIEW_BOX } from '@panda-chat-widget/shared/widget-brand';
import { getWidgetTranslations, type ResolvedWidgetLocale } from '@panda-chat-widget/shared/widget-locale';

import type { WidgetDriver, WidgetDriverCallbacks } from './driver.js';

const STYLE_ELEMENT_ID = 'panda-chat-widget-loader-styles';
const LAUNCHER_CONTAINER_ID = 'panda-chat-widget-launcher';
const LAUNCHER_CONTAINER_CLASS = 'panda-chat-widget-launcher-container';
const LAUNCHER_BUTTON_CLASS = 'panda-chat-widget-launcher-button';
const PANEL_ID = 'panda-chat-widget-panel';
const PANEL_CLASS = 'panda-chat-widget-panel';
const PANEL_DRAG_HANDLE_CLASS = 'panda-chat-widget-panel-drag-handle';
const PANEL_CLOSE_BUTTON_CLASS = 'panda-chat-widget-panel-close';
const IFRAME_CLASS = 'panda-chat-widget-frame';
const WIDGET_IFRAME_PATH = 'widget.html';
const HANDSHAKE_TIMEOUT_MS = 10_000;
const DRAG_THRESHOLD_PX = 4;
const COMPACT_BREAKPOINT_PX = 640;
const SPARKLE_SVG = `<svg viewBox="${PANDA_SPARKLE_VIEW_BOX}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PANDA_SPARKLE_PATHS.map((path) => `<path d="${path}"></path>`).join('')}</svg>`;

type Point = { x: number; y: number };

type PanelDragState = {
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  width: number;
  height: number;
  dragging: boolean;
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function buildWidgetIframeUrl(publicKey: string, baseUrl: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
  const iframeUrl = new URL(WIDGET_IFRAME_PATH, base);
  iframeUrl.searchParams.set('publicKey', publicKey);

  return iframeUrl.toString();
}

const STYLE_CSS = `
#${LAUNCHER_CONTAINER_ID} {
  position: fixed;
  right: max(12px, env(safe-area-inset-right, 0px));
  bottom: max(12px, env(safe-area-inset-bottom, 0px));
  z-index: 2147483647;
  max-width: calc(100vw - 24px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px));
  max-height: calc(100dvh - 24px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 12px;
  font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
#${LAUNCHER_CONTAINER_ID} .${PANEL_CLASS} {
  box-sizing: border-box;
  position: relative;
  width: min(480px, calc(100vw - 24px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)));
  height: min(704px, calc(100dvh - 24px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)));
  min-height: min(360px, calc(100dvh - 24px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)));
  border: 1px solid rgba(17, 24, 39, 0.12);
  border-radius: 24px;
  background: #ffffff;
  color: #111827;
  box-shadow: 0 24px 64px rgba(17, 24, 39, 0.2), 0 4px 16px rgba(17, 24, 39, 0.08);
  overflow: hidden;
}
#${LAUNCHER_CONTAINER_ID} .${PANEL_CLASS}[hidden] {
  display: none;
}
#${LAUNCHER_CONTAINER_ID} .${IFRAME_CLASS} {
  border: 0;
  border-radius: inherit;
  display: block;
  height: 100%;
  width: 100%;
}
#${LAUNCHER_CONTAINER_ID} .${PANEL_DRAG_HANDLE_CLASS} {
  position: absolute;
  top: 0;
  right: 52px;
  left: 0;
  z-index: 1;
  height: 64px;
  cursor: grab;
  touch-action: none;
}
#${LAUNCHER_CONTAINER_ID}[data-dragging="true"] {
  user-select: none;
}
#${LAUNCHER_CONTAINER_ID}[data-dragging="true"] .${PANEL_DRAG_HANDLE_CLASS} {
  cursor: grabbing;
}
#${LAUNCHER_CONTAINER_ID} .${PANEL_CLOSE_BUTTON_CLASS} {
  appearance: none;
  box-sizing: border-box;
  position: absolute;
  top: 16px;
  right: 14px;
  z-index: 2;
  width: 32px;
  height: 32px;
  overflow: hidden;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #6b7280;
  cursor: pointer;
  font-size: 0;
  padding: 0;
  user-select: none;
  transition: color 140ms ease, background 140ms ease;
}
#${LAUNCHER_CONTAINER_ID} .${PANEL_CLOSE_BUTTON_CLASS}::before,
#${LAUNCHER_CONTAINER_ID} .${PANEL_CLOSE_BUTTON_CLASS}::after {
  position: absolute;
  top: 15px;
  left: 9px;
  width: 14px;
  height: 2px;
  border-radius: 999px;
  background: currentColor;
  content: "";
}
#${LAUNCHER_CONTAINER_ID} .${PANEL_CLOSE_BUTTON_CLASS}::before {
  transform: rotate(45deg);
}
#${LAUNCHER_CONTAINER_ID} .${PANEL_CLOSE_BUTTON_CLASS}::after {
  transform: rotate(-45deg);
}
#${LAUNCHER_CONTAINER_ID} .${PANEL_CLOSE_BUTTON_CLASS}:hover {
  color: #111827;
  background: #f3f4f6;
}
#${LAUNCHER_CONTAINER_ID} .${LAUNCHER_BUTTON_CLASS} {
  appearance: none;
  box-sizing: border-box;
  position: relative;
  width: 40px;
  height: 40px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.72);
  border-radius: 999px;
  background: #111827;
  color: #ffffff;
  box-shadow: 0 0 0 2px rgba(17, 24, 39, 0.18), 0 10px 28px rgba(17, 24, 39, 0.24);
  cursor: pointer;
  font-size: 0;
  padding: 0;
  user-select: none;
  transition: transform 140ms ease, box-shadow 140ms ease;
}
#${LAUNCHER_CONTAINER_ID} .${LAUNCHER_BUTTON_CLASS} svg {
  position: absolute;
  inset: 9px;
  width: 20px;
  height: 20px;
}
#${LAUNCHER_CONTAINER_ID} .${LAUNCHER_BUTTON_CLASS}:hover {
  box-shadow: 0 0 0 2px rgba(17, 24, 39, 0.18), 0 14px 34px rgba(17, 24, 39, 0.3);
  transform: translateY(-1px);
}
#${LAUNCHER_CONTAINER_ID} .${LAUNCHER_BUTTON_CLASS}:active {
  transform: scale(0.96);
}
#${LAUNCHER_CONTAINER_ID}[data-state="open"] .${LAUNCHER_BUTTON_CLASS} {
  display: none;
}
#${LAUNCHER_CONTAINER_ID} .${PANEL_CLOSE_BUTTON_CLASS}:focus-visible,
#${LAUNCHER_CONTAINER_ID} .${LAUNCHER_BUTTON_CLASS}:focus-visible {
  outline: 3px solid rgba(17, 24, 39, 0.24);
  outline-offset: 3px;
}
@media (max-width: ${COMPACT_BREAKPOINT_PX - 1}px) {
  #${LAUNCHER_CONTAINER_ID}[data-state="open"] {
    inset: 0;
    width: 100vw;
    height: 100dvh;
    max-width: none;
    max-height: none;
    gap: 0;
    transform: none !important;
  }
  #${LAUNCHER_CONTAINER_ID}[data-state="open"] .${PANEL_CLASS} {
    width: 100%;
    height: 100%;
    min-height: 0;
    border: 0;
    border-radius: 0;
    box-shadow: none;
  }
  #${LAUNCHER_CONTAINER_ID} .${PANEL_DRAG_HANDLE_CLASS} {
    display: none;
  }
  #${LAUNCHER_CONTAINER_ID} .${PANEL_CLOSE_BUTTON_CLASS} {
    top: max(16px, env(safe-area-inset-top, 0px));
    right: max(14px, env(safe-area-inset-right, 0px));
  }
}
`;

export interface IframeDriverClock {
  setTimeout(callback: () => void, delay: number): unknown;
  clearTimeout(handle: unknown): void;
}

const DEFAULT_CLOCK: IframeDriverClock = {
  setTimeout(callback, delay) {
    return globalThis.setTimeout(callback, delay);
  },
  clearTimeout(handle) {
    globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export function createIframeDriver(clock: IframeDriverClock = DEFAULT_CLOCK): WidgetDriver {
  // Track only SDK-created nodes so destroy removes only what we created
  let ownedStyleElement: HTMLElement | null = null;
  let ownedContainerElement: HTMLElement | null = null;
  let panelElement: HTMLElement | null = null;
  let dragHandleElement: HTMLElement | null = null;
  let iframeElement: HTMLIFrameElement | null = null;
  let launcherButton: HTMLElement | null = null;
  let closeButton: HTMLElement | null = null;
  let timeoutId: unknown | null = null;
  let hostDoc: Document | null = null;
  let settled = false;
  let isOpen = false;
  let launcherClickHandler: (() => void) | null = null;
  let closeClickHandler: (() => void) | null = null;
  let iframeLoadHandler: (() => void) | null = null;
  let iframeErrorHandler: (() => void) | null = null;
  let messageHandler: ((event: MessageEvent<unknown>) => void) | null = null;
  let keydownHandler: ((event: KeyboardEvent) => void) | null = null;
  let dragStartHandler: ((event: PointerEvent) => void) | null = null;
  let dragMoveHandler: ((event: PointerEvent) => void) | null = null;
  let dragEndHandler: ((event: PointerEvent) => void) | null = null;
  let resizeHandler: (() => void) | null = null;
  let visibilityChangeHandler: (() => void) | null = null;
  let focusHandler: (() => void) | null = null;
  let blurHandler: (() => void) | null = null;
  let hostWindow: Window | null = null;
  let iframeOrigin: string | null = null;
  let dragState: PanelDragState | null = null;
  let panelPosition: Point | null = null;
  let resolvedLocale: ResolvedWidgetLocale = 'en';
  let launcherClosedLabel = getWidgetTranslations('en').openChat;

  function applyUiConfiguration(locale: ResolvedWidgetLocale, launcherLabel?: string): void {
    resolvedLocale = locale;
    const translations = getWidgetTranslations(locale);
    launcherClosedLabel = launcherLabel?.trim() || translations.openChat;
    panelElement?.setAttribute('aria-label', translations.panelLabel);
    iframeElement?.setAttribute('title', translations.iframeTitle);
    closeButton?.setAttribute('aria-label', translations.closeChat);
    if (launcherButton) {
      launcherButton.setAttribute('aria-label', isOpen ? translations.hideChat : launcherClosedLabel);
    }
  }

  function finishDrag(pointerId = dragState?.pointerId): void {
    if (dragHandleElement && pointerId !== undefined && dragHandleElement.hasPointerCapture(pointerId)) {
      dragHandleElement.releasePointerCapture(pointerId);
    }

    dragState = null;
    ownedContainerElement?.setAttribute('data-dragging', 'false');
  }

  function stopTrackingResize(): void {
    if (hostWindow && resizeHandler) {
      hostWindow.removeEventListener('resize', resizeHandler);
    }

    resizeHandler = null;
  }

  function resetPanelPosition(): void {
    finishDrag();
    stopTrackingResize();
    panelPosition = null;
    ownedContainerElement?.style.removeProperty('left');
    ownedContainerElement?.style.removeProperty('top');
    ownedContainerElement?.style.removeProperty('right');
    ownedContainerElement?.style.removeProperty('bottom');
    ownedContainerElement?.style.removeProperty('transform');
  }

  function applyPanelPosition(position: Point): void {
    if (!ownedContainerElement) return;

    panelPosition = position;
    ownedContainerElement.style.setProperty('left', '0px');
    ownedContainerElement.style.setProperty('top', '0px');
    ownedContainerElement.style.setProperty('right', 'auto');
    ownedContainerElement.style.setProperty('bottom', 'auto');
    ownedContainerElement.style.setProperty(
      'transform',
      `translate3d(${Math.round(position.x)}px, ${Math.round(position.y)}px, 0)`,
    );
  }

  function applyVisibility(open: boolean): void {
    const wasOpen = isOpen;
    isOpen = open;

    if (!open) {
      resetPanelPosition();
    }

    if (panelElement) {
      panelElement.hidden = !open;
      panelElement.setAttribute('aria-hidden', String(!open));
    }

    if (ownedContainerElement) {
      ownedContainerElement.setAttribute('data-state', open ? 'open' : 'closed');
    }

    if (launcherButton) {
      launcherButton.setAttribute('aria-expanded', String(open));
      launcherButton.setAttribute('aria-label', open ? getWidgetTranslations(resolvedLocale).hideChat : launcherClosedLabel);
      if (wasOpen && !open) launcherButton.focus({ preventScroll: true });
    }

    publishAttentionState();
  }

  function publishAttentionState(): void {
    if (!settled || !iframeElement?.contentWindow || !iframeOrigin || !hostDoc) return;
    const attentive = isOpen
      && hostDoc.visibilityState === 'visible'
      && hostDoc.hasFocus();
    iframeElement.contentWindow.postMessage(createPandaChatWidgetAttentionState(attentive), iframeOrigin);
  }

  function startTrackingAttention(): void {
    if (!hostDoc || !hostWindow || visibilityChangeHandler || focusHandler || blurHandler) return;
    visibilityChangeHandler = publishAttentionState;
    focusHandler = publishAttentionState;
    blurHandler = publishAttentionState;
    hostDoc.addEventListener('visibilitychange', visibilityChangeHandler);
    hostWindow.addEventListener('focus', focusHandler);
    hostWindow.addEventListener('blur', blurHandler);
  }

  function stopTrackingAttention(): void {
    if (hostDoc && visibilityChangeHandler) {
      hostDoc.removeEventListener('visibilitychange', visibilityChangeHandler);
    }
    if (hostWindow && focusHandler) hostWindow.removeEventListener('focus', focusHandler);
    if (hostWindow && blurHandler) hostWindow.removeEventListener('blur', blurHandler);
    visibilityChangeHandler = null;
    focusHandler = null;
    blurHandler = null;
  }

  function cleanupReadiness(): void {
    if (timeoutId !== null) {
      clock.clearTimeout(timeoutId);
      timeoutId = null;
    }

    if (iframeElement && iframeLoadHandler) {
      iframeElement.removeEventListener('load', iframeLoadHandler);
    }

    if (iframeElement && iframeErrorHandler) {
      iframeElement.removeEventListener('error', iframeErrorHandler);
    }

    iframeLoadHandler = null;
    iframeErrorHandler = null;
  }

  function cleanup(): void {
    cleanupReadiness();
    stopTrackingAttention();

    if (hostWindow && messageHandler) {
      hostWindow.removeEventListener('message', messageHandler);
    }
    messageHandler = null;

    if (hostWindow && keydownHandler) {
      hostWindow.removeEventListener('keydown', keydownHandler);
    }
    keydownHandler = null;

    if (launcherButton && launcherClickHandler) {
      launcherButton.removeEventListener('click', launcherClickHandler);
    }

    if (closeButton && closeClickHandler) {
      closeButton.removeEventListener('click', closeClickHandler);
    }

    if (dragHandleElement && dragStartHandler) {
      dragHandleElement.removeEventListener('pointerdown', dragStartHandler);
    }

    if (dragHandleElement && dragMoveHandler) {
      dragHandleElement.removeEventListener('pointermove', dragMoveHandler);
    }

    if (dragHandleElement && dragEndHandler) {
      dragHandleElement.removeEventListener('pointerup', dragEndHandler);
      dragHandleElement.removeEventListener('pointercancel', dragEndHandler);
    }

    resetPanelPosition();

    launcherClickHandler = null;
    closeClickHandler = null;
    dragStartHandler = null;
    dragMoveHandler = null;
    dragEndHandler = null;
  }

  function removeOwnedDOM(): void {
    // Remove only SDK-created nodes, never host-owned elements
    if (ownedContainerElement && ownedContainerElement.parentNode) {
      ownedContainerElement.parentNode.removeChild(ownedContainerElement);
    }

    if (ownedStyleElement && ownedStyleElement.parentNode) {
      ownedStyleElement.parentNode.removeChild(ownedStyleElement);
    }

    ownedContainerElement = null;
    ownedStyleElement = null;
    panelElement = null;
    dragHandleElement = null;
    iframeElement = null;
    launcherButton = null;
    closeButton = null;
  }

  return {
    mount(
      doc: Document,
      publicKey: string,
      baseUrl: string,
      showLauncher: boolean,
      styleNonce: string | undefined,
      callbacks: WidgetDriverCallbacks,
    ): void {
      hostDoc = doc;
      hostWindow = doc.defaultView;
      settled = false;
      resolvedLocale = 'en';
      launcherClosedLabel = getWidgetTranslations('en').openChat;

      // Foreign ID collision: fail closed rather than hanging
      if (!doc.head || !doc.body || !hostWindow) {
        throw new Error('Document missing head or body');
      }

      if (doc.getElementById(LAUNCHER_CONTAINER_ID)) {
        throw new Error('Launcher container ID already exists in document');
      }

      // Create and track our own style element (don't reuse foreign ones)
      if (!doc.getElementById(STYLE_ELEMENT_ID)) {
        ownedStyleElement = doc.createElement('style');
        ownedStyleElement.id = STYLE_ELEMENT_ID;
        if (styleNonce) {
          ownedStyleElement.setAttribute('nonce', styleNonce);
        }
        ownedStyleElement.textContent = STYLE_CSS;
        doc.head.appendChild(ownedStyleElement);
      }

      ownedContainerElement = doc.createElement('div');
      ownedContainerElement.id = LAUNCHER_CONTAINER_ID;
      ownedContainerElement.className = LAUNCHER_CONTAINER_CLASS;

      panelElement = doc.createElement('div');
      panelElement.id = PANEL_ID;
      panelElement.className = PANEL_CLASS;
      panelElement.hidden = true;
      panelElement.setAttribute('role', 'dialog');
      panelElement.setAttribute('aria-label', getWidgetTranslations('en').panelLabel);

      dragHandleElement = doc.createElement('div');
      dragHandleElement.className = PANEL_DRAG_HANDLE_CLASS;
      dragHandleElement.setAttribute('aria-hidden', 'true');

      iframeElement = doc.createElement('iframe') as HTMLIFrameElement;
      iframeElement.className = IFRAME_CLASS;
      const iframeUrl = buildWidgetIframeUrl(publicKey, baseUrl);
      const expectedOrigin = new URL(iframeUrl).origin;
      iframeOrigin = expectedOrigin;
      iframeElement.setAttribute('src', iframeUrl);
      iframeElement.setAttribute('title', getWidgetTranslations('en').iframeTitle);
      iframeElement.setAttribute('allow', 'autoplay');

      closeButton = doc.createElement('button');
      closeButton.className = PANEL_CLOSE_BUTTON_CLASS;
      closeButton.textContent = getWidgetTranslations('en').closeChat;
      closeButton.setAttribute('type', 'button');
      closeButton.setAttribute('aria-label', getWidgetTranslations('en').closeChat);

      panelElement.appendChild(dragHandleElement);
      panelElement.appendChild(closeButton);
      panelElement.appendChild(iframeElement);
      ownedContainerElement.appendChild(panelElement);

      if (showLauncher) {
        launcherButton = doc.createElement('button');
        launcherButton.className = LAUNCHER_BUTTON_CLASS;
        launcherButton.innerHTML = SPARKLE_SVG;
        launcherButton.setAttribute('type', 'button');
        launcherButton.setAttribute('aria-label', launcherClosedLabel);
        launcherButton.setAttribute('aria-controls', PANEL_ID);
        ownedContainerElement.appendChild(launcherButton);

        launcherClickHandler = () => {
          callbacks.onVisibilityIntent(!isOpen);
        };

        launcherButton.addEventListener('click', launcherClickHandler);
      }

      closeClickHandler = () => {
        callbacks.onVisibilityIntent(false);
      };

      closeButton.addEventListener('click', closeClickHandler);

      keydownHandler = (event) => {
        if (!isOpen || event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
        callbacks.onVisibilityIntent(false);
      };
      hostWindow.addEventListener('keydown', keydownHandler);

      resizeHandler = null;
      dragStartHandler = (event) => {
        if (!panelElement || !hostWindow || hostWindow.innerWidth < COMPACT_BREAKPOINT_PX) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;

        const bounds = panelElement.getBoundingClientRect();
        dragState = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          originX: panelPosition?.x ?? bounds.left,
          originY: panelPosition?.y ?? bounds.top,
          width: bounds.width,
          height: bounds.height,
          dragging: false,
        };
        dragHandleElement?.setPointerCapture(event.pointerId);
        ownedContainerElement?.setAttribute('data-dragging', 'true');
        event.preventDefault();
      };

      dragMoveHandler = (event) => {
        const currentDrag = dragState;
        if (!currentDrag || currentDrag.pointerId !== event.pointerId || !hostWindow) return;

        const deltaX = event.clientX - currentDrag.startX;
        const deltaY = event.clientY - currentDrag.startY;
        if (!currentDrag.dragging && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD_PX) return;

        currentDrag.dragging = true;
        applyPanelPosition({
          x: clamp(currentDrag.originX + deltaX, 0, Math.max(0, hostWindow.innerWidth - currentDrag.width)),
          y: clamp(currentDrag.originY + deltaY, 0, Math.max(0, hostWindow.innerHeight - currentDrag.height)),
        });

        if (!resizeHandler) {
          resizeHandler = () => {
            if (!panelPosition || !panelElement || !hostWindow) return;
            const bounds = panelElement.getBoundingClientRect();
            applyPanelPosition({
              x: clamp(panelPosition.x, 0, Math.max(0, hostWindow.innerWidth - bounds.width)),
              y: clamp(panelPosition.y, 0, Math.max(0, hostWindow.innerHeight - bounds.height)),
            });
          };
          hostWindow.addEventListener('resize', resizeHandler);
        }

        event.preventDefault();
      };

      dragEndHandler = (event) => {
        if (dragState?.pointerId !== event.pointerId) return;
        finishDrag(event.pointerId);
        event.preventDefault();
      };

      dragHandleElement.addEventListener('pointerdown', dragStartHandler);
      dragHandleElement.addEventListener('pointermove', dragMoveHandler);
      dragHandleElement.addEventListener('pointerup', dragEndHandler);
      dragHandleElement.addEventListener('pointercancel', dragEndHandler);

      applyVisibility(false);

      messageHandler = (event) => {
        if (event.source !== iframeElement?.contentWindow) return;

        if (event.origin !== expectedOrigin) {
          if (!settled) settleWithError('ORIGIN_MISMATCH');
          return;
        }

        if (settled) {
          if (isPandaChatWidgetAuthResult(event.data)) {
            callbacks.onAuthState(event.data.auth, event.data.errorCode);
          } else if (isPandaChatWidgetCloseRequest(event.data)) {
            if (isOpen) callbacks.onVisibilityIntent(false);
          } else if (isPandaChatWidgetUiConfig(event.data)) {
            applyUiConfiguration(event.data.locale, event.data.launcherLabel);
          }
          return;
        }

        if (isPandaChatWidgetShellReady(event.data)) {
          settled = true;
          cleanupReadiness();
          startTrackingAttention();
          publishAttentionState();
          callbacks.onReady();
          return;
        }

        if (isPandaChatWidgetProtocolMessage(event.data)) {
          settleWithError('PROTOCOL_MISMATCH');
        }
      };

      const settleWithError = (code: Parameters<WidgetDriverCallbacks['onError']>[0]) => {
        if (settled) return;

        settled = true;
        cleanup();
        removeOwnedDOM();
        callbacks.onError(code);
      };

      iframeLoadHandler = () => {
        if (settled) return;

        iframeElement?.contentWindow?.postMessage(createPandaChatWidgetHandshake(), expectedOrigin);
      };

      iframeErrorHandler = () => {
        if (settled) return;

        settleWithError('IFRAME_LOAD_FAILED');
      };

      hostWindow.addEventListener('message', messageHandler);
      iframeElement.addEventListener('load', iframeLoadHandler);
      iframeElement.addEventListener('error', iframeErrorHandler);

      timeoutId = clock.setTimeout(() => {
        if (settled) return;

        timeoutId = null;
        settleWithError('HANDSHAKE_TIMEOUT');
      }, HANDSHAKE_TIMEOUT_MS);

      doc.body.appendChild(ownedContainerElement);
    },

    setVisibility(open: boolean): void {
      applyVisibility(open);
    },

    signIn(token: string): void {
      if (!iframeElement?.contentWindow || !iframeOrigin) throw new Error('Widget iframe is not ready');
      iframeElement.contentWindow.postMessage(createPandaChatWidgetSignIn(token), iframeOrigin);
    },

    signOut(): void {
      if (!iframeElement?.contentWindow || !iframeOrigin) throw new Error('Widget iframe is not ready');
      iframeElement.contentWindow.postMessage(createPandaChatWidgetSignOut(), iframeOrigin);
    },

    destroy(): void {
      cleanup();
      removeOwnedDOM();
      hostDoc = null;
      hostWindow = null;
      iframeOrigin = null;
    },
  };
}
