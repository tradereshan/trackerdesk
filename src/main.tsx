import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary, AppDataProvider } from './contexts/AppDataContext';
import { clearStaleChunkReloadFlag, tryReloadForStaleChunk } from './utils/lazyWithRetry';
import './index.css';

clearStaleChunkReloadFlag();

window.addEventListener('vite:preloadError', (event) => {
  if (tryReloadForStaleChunk()) {
    event.preventDefault();
  }
});

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <AppDataProvider>
      <App />
    </AppDataProvider>
  </ErrorBoundary>
);
