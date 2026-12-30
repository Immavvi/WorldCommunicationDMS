import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import "./styles/index.css";
import "./styles/theme.css";

// Cursor-following glow on cards: the CSS reads --mx/--my.
document.addEventListener("pointermove", (event) => {
  const card = (event.target as HTMLElement | null)?.closest<HTMLElement>(".metric-card, .panel, .wcdms-card, .po-card, .rm-card, .fin-tile, .report-category");
  if (!card) return;
  const box = card.getBoundingClientRect();
  card.style.setProperty("--mx", `${event.clientX - box.left}px`);
  card.style.setProperty("--my", `${event.clientY - box.top}px`);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
