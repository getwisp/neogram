import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/global.css';
import { App } from './App';
import { AppCrashScreen } from './components/AppCrashScreen';
import { ErrorBoundary } from './components/ErrorBoundary';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary fallback={AppCrashScreen}>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
