import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary, AppDataProvider } from './contexts/AppDataContext';
import { GoogleSheetsProvider } from './contexts/GoogleSheetsContext';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <AppDataProvider>
      <App />
    </AppDataProvider>
  </ErrorBoundary>
);
