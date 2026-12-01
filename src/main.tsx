import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { hasStoredSession } from './lib/supabase';
import { prefetchPage } from './lib/prefetch';
import './index.css';

// Start the first page's code and data now, alongside the app's own start-up
// and the sign-in check, rather than after them. Only with a saved sign-in, so
// a signed-out visit never caches empty answers. "/" opens Transactions.
if (hasStoredSession()) {
  prefetchPage(window.location.pathname === '/' ? '/transactions' : window.location.pathname);
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
