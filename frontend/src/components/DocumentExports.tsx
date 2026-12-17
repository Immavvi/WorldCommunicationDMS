import { useState } from "react";

import { downloadDocument, viewDocument } from "../api/documents";
import { useAuth } from "../auth/AuthContext";

export function DocumentExports({ type, id }: { type: string; id: string }) {
  const { token } = useAuth();
  const [error, setError] = useState("");

  async function run(action: typeof viewDocument | typeof downloadDocument) {
    if (!token) return;
    setError("");
    try {
      await action(token, type, id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Document export failed.");
    }
  }

  return (
    <div className="doc-exports">
      <button type="button" className="button-primary" onClick={() => void run(viewDocument)}>View PDF</button>
      <button type="button" className="button-secondary" onClick={() => void run(downloadDocument)}>Download PDF</button>
      <span>Draft documents are marked DRAFT.</span>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
