import type { ReactNode } from "react";

export function FormField({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: ReactNode }) {
  return <label className={`form-field${wide ? " wide" : ""}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function FormSection({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <fieldset className="form-section"><legend>{title}</legend>{hint && <p className="form-section-hint">{hint}</p>}<div className="form-grid">{children}</div></fieldset>;
}
