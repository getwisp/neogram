import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/global.css';
import { AppCrashScreen } from './components/AppCrashScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { prepareMatrixSession } from './services/sessionStorage';

// The store reads the signed-in session while it is created, which happens when App is imported. In
// the Android and iOS apps that session comes from the Keychain, which takes a moment, so App is only
// imported once it has been read.
void prepareMatrixSession()
  .then(() => import('./App'))
  .then(({ App }) => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <ErrorBoundary fallback={AppCrashScreen}>
          <App />
        </ErrorBoundary>
      </StrictMode>
    );
  });
