import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { initTheme } from './lib/theme';
import { initPrefs } from './lib/prefs';
import { initLiveReload } from './lib/liveReload';

// The blocking script in index.html has already put data-theme and the
// book-grid classes on <html>; this hands the rest of both engines (presets,
// account sync, cross-tab) to the modules.
initTheme();
initPrefs();
initLiveReload();

createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <BrowserRouter>
            <App />
        </BrowserRouter>
    </React.StrictMode>,
);
