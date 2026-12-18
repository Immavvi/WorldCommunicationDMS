import { useEffect, useState } from "react";

import { subscribeToasts, type Toast } from "../api/notify";

const VISIBLE_MS = 4500;

/** Renders the "Saved / Drafted" pop-ups raised by the API client. Mount once at the app root. */
export function ToastHost() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  useEffect(() => subscribeToasts((toast) => {
    setToasts((current) => [...current.slice(-3), toast]);
    window.setTimeout(() => setToasts((current) => current.filter((item) => item.id !== toast.id)), VISIBLE_MS);
  }), []);
  if (toasts.length === 0) return null;
  return (
    <div className="toast-host" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className="toast">
          <span className="toast-tick" aria-hidden="true">✓</span>
          <strong>{toast.message}</strong>
          <button type="button" aria-label="Dismiss" onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))}>×</button>
        </div>
      ))}
    </div>
  );
}
