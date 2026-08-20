import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { readWidgetPublicKey } from './widget-public-key';
import { installWidgetShellHandshake } from './widget-shell-handshake';
import './styles.css';

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Widget UI root element not found');
}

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
