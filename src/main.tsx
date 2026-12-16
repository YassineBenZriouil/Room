import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './ybz-tokens.css';
import './room-tokens.css';
import './styles.css';
import App from './App';
import { createController } from './app/controller';
import { followKeyboard } from './app/screen';
import { keepAppFiles } from './app/worker';
import { connect, warmUp } from './net';

const root = document.getElementById('root');
if (!root) throw new Error('#root is missing from index.html');

// Leaving the page also leaves the room. If the browser brings this page back from its
// back/forward cache, that room is gone, so start again.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});

const controller = createController(connect);
// A hot update must not leave the old controller's room open next to the new one.
import.meta.hot?.dispose(() => controller.dispose());

createRoot(root).render(
  <StrictMode>
    <App controller={controller} />
  </StrictMode>,
);

followKeyboard();
keepAppFiles();
if (document.readyState === 'complete') warmUp();
else window.addEventListener('load', warmUp, { once: true });
