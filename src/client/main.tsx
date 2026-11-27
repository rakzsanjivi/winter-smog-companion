import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import { App } from './App.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { GuidanceProvider } from './context/GuidanceContext.js';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <ErrorBoundary>
        <GuidanceProvider>
          <App />
        </GuidanceProvider>
      </ErrorBoundary>
    </StrictMode>,
  );
}
