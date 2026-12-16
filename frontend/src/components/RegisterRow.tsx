import type { ReactNode } from "react";
import { Link } from "react-router-dom";

const tone = (status: string) =>
  /CANCEL|REJECT|VOID|REVERS|OVERDUE/.test(status) ? "bad"
    : /APPROVED|ISSUED|CONFIRMED|COMPLETE|PAID|ACCEPTED|CLOSED|DELIVERED|AVAILABLE/.test(status) ? "good"
      : /SUBMIT|REVIEW|PARTIAL|PENDING|OPEN/.test(status) ? "warn" : "neutral";

export function StatusPill({ status }: { status: string }) {
  return <span className={`status-pill ${tone(status)}`}>{status.replaceAll("_", " ")}</span>;
}

export function RegisterRow({ to, title, meta = [], amount, status, badge, children }: {
  to?: string; title: ReactNode; meta?: Array<ReactNode>; amount?: string; status?: string; badge?: string; children?: ReactNode;
}) {
  return (
    <article className="register-row">
      <div className="register-main">
        {to ? <Link to={to}>{title}</Link> : <strong>{title}</strong>}
        {badge && <span className="register-badge">{badge}</span>}
        {meta.filter(Boolean).length > 0 && <span className="register-meta">{meta.filter(Boolean).map((item, index) => <span key={index}>{item}</span>)}</span>}
      </div>
      {amount && <span className="register-amount">{amount}</span>}
      {status && <StatusPill status={status} />}
      {children && <div className="register-actions">{children}</div>}
    </article>
  );
}
