import '@fontsource-variable/inter';
import 'maplibre-gl/dist/maplibre-gl.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { player } from './lib/player';
import { runtime } from './lib/runtime';
import { useStore } from './lib/store';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Small debugging and automation surface: `everykm.runtime`, `everykm.player`, `everykm.store`.
// It keeps the app's first name, as the saved-map keys do, so the check scripts and saved maps still work.
Object.assign(window, { everykm: { runtime, player, store: useStore } });
