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

// Small debugging and automation surface: `routereel.stage`, `routereel.player`, `routereel.store`.
Object.assign(window, { routereel: { runtime, player, store: useStore } });
