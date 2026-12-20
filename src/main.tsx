import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import './index.css';
import App from './App.tsx';
import { CreditsProvider } from './context/CreditsContext.tsx';

// When running inside the Android/iOS native app, route relative /api/* requests to the configured backend server
if (Capacitor.isNativePlatform()) {
  const env = (import.meta as unknown as { env?: Record<string, string> }).env;
  const apiBase = (
    env?.VITE_API_BASE_URL ||
    'https://my-webapp-c8fd0bc3-dyaeabahh9a4hzcq.westus3-01.azurewebsites.net'
  ).replace(/\/+$/, '');
  const origFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      return origFetch(`${apiBase}${input}`, {
        credentials: 'include',
        ...init,
      });
    }
    return origFetch(input, init);
  };
} else if (
  'serviceWorker' in navigator &&
  (import.meta as unknown as { env?: { PROD?: boolean } }).env?.PROD
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CreditsProvider>
      <App />
    </CreditsProvider>
  </StrictMode>
);
