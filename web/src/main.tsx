import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './app.tsx';
import { ToastProvider } from './ui.tsx';
import { initTheme } from './theme.ts';
import './styles.css';
import './almanac.css';
import './ledger.css';
import './landing.css';
import './public.css';

// Read the desk choice before the first paint so a returning visitor never
// sees a flash of the old graphite theme.
initTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <App />
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>
);