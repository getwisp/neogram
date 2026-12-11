import { RefreshCw, TriangleAlert } from 'lucide-react';

/** Full-screen fallback for an exception that escaped every smaller boundary */
export function AppCrashScreen(error: Error, retry: () => void) {
  return (
    <div className="app-crash-screen" role="alert">
      <div className="app-crash-card">
        <div className="app-crash-icon">
          <TriangleAlert size={28} />
        </div>
        <h1>Something went wrong</h1>
        <p>
          Neogram ran into an error while drawing this screen. Your chats and signed-in session
          are unaffected.
        </p>
        <pre className="app-crash-detail">{error.message || String(error)}</pre>
        <div className="app-crash-actions">
          <button type="button" className="pill-action-btn" onClick={retry}>
            Try again
          </button>
          <button
            type="button"
            className="pill-action-btn primary"
            onClick={() => window.location.reload()}
          >
            <RefreshCw size={15} /> Reload Neogram
          </button>
        </div>
      </div>
    </div>
  );
}
