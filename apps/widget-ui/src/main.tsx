import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { readWidgetPublicKey } from './widget-public-key';
import { installWidgetShellHandshake } from './widget-shell-handshake';
import { DesignPreview } from './design-preview';
import './styles.css';

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Widget UI root element not found');
}

const searchParams = new URLSearchParams(window.location.search);
if (searchParams.get('designPreview') === '1') {
  const requestedParentOrigin = searchParams.get('parentOrigin');
  const parentOrigin = readExactOrigin(requestedParentOrigin) ?? readExactOrigin(document.referrer);
  createRoot(rootElement).render(<StrictMode><DesignPreview parentOrigin={parentOrigin} /></StrictMode>);
} else {
  const widgetPublicKey = readWidgetPublicKey(window.location.search);
  const bootstrapBaseHref = window.location.href;
  const shellHandshake = installWidgetShellHandshake(
    window,
    widgetPublicKey.status === 'configured' ? widgetPublicKey.publicKey : null,
    bootstrapBaseHref,
  );

  createRoot(rootElement).render(
    <StrictMode>
      <App
        widgetPublicKey={widgetPublicKey}
        bootstrapBaseHref={bootstrapBaseHref}
        onShellReady={shellHandshake.markShellReady}
        shellHandshake={shellHandshake}
      />
    </StrictMode>,
  );
}

function readExactOrigin(value: string | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}
