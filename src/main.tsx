import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { SCRIPT_RUN_MARK } from './app/readyMark';
import { createAppCommands } from './app/commands';
import { createFormatCommands } from './app/formatCommands';
import { cancelStrayDrops } from './components/dropGuard';
import { refuseOtherPages } from './components/navigationGuard';
import { registerBuiltins } from './extensions/builtin';
import { sealRegistries } from './extensions/registries';
import { registerCommands } from './modules/commands/registry';
import { preventPageZoom } from './modules/mesh/pageZoom';
import { applyThemeSetting } from './modules/settings/uiStore';
import './index.css';

// Measured by the E2E test of the start (Phase 22): the modules are evaluated.
performance.mark(SCRIPT_RUN_MARK);

// The built-in extensions, then nothing more: after `sealRegistries()` no
// code can register anything (ADR 0027, decisions 2 and 3).
registerBuiltins();
sealRegistries();
// The commands are made from the registries (the exporters), so after them.
registerCommands([...createAppCommands(), ...createFormatCommands()]);

// A pinch never zooms the whole page (ADR 0029).
preventPageZoom(window);

// A dropped link or file never replaces the app with its page.
cancelStrayDrops(window);
refuseOtherPages(window);

// Apply the colour tokens before the first render to avoid a flash; the
// saved theme follows as soon as the settings are loaded.
applyThemeSetting('system', []);

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element #root is missing');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
