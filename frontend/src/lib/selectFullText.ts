/** A drop-down cannot wrap its text. When the chosen option is wider than the box, show the
 *  full text, wrapped, in a small note right under it. Notes are kept in step with the page. */
const NOTE = "select-full-note";
let canvas: CanvasRenderingContext2D | null = null;

function isClipped(select: HTMLSelectElement, text: string) {
  const style = getComputedStyle(select);
  canvas ??= document.createElement("canvas").getContext("2d");
  if (!canvas || !text) return false;
  canvas.font = style.font;
  const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 22;
  return room > 0 && canvas.measureText(text).width > room;
}

function sync() {
  document.querySelectorAll<HTMLElement>(`.${NOTE}`).forEach((note) => {
    if (!(note.previousElementSibling instanceof HTMLSelectElement)) note.remove();
  });
  document.querySelectorAll("select").forEach((select) => {
    if (select.offsetParent === null) return;
    const text = (select.selectedOptions[0]?.textContent ?? "").trim();
    const next = select.nextElementSibling;
    const note = next instanceof HTMLElement && next.classList.contains(NOTE) ? next : null;
    if (!isClipped(select, text)) { note?.remove(); return; }
    if (note) { if (note.textContent !== text) note.textContent = text; return; }
    const created = document.createElement("small");
    created.className = NOTE;
    created.textContent = text;
    select.after(created);
  });
}

export function installSelectFullText() {
  let queued = 0;
  const schedule = () => { cancelAnimationFrame(queued); queued = requestAnimationFrame(sync); };
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true });
  document.addEventListener("change", schedule, true);
  window.addEventListener("resize", schedule);
  schedule();
  return () => {
    cancelAnimationFrame(queued); observer.disconnect();
    document.removeEventListener("change", schedule, true); window.removeEventListener("resize", schedule);
    document.querySelectorAll(`.${NOTE}`).forEach((n) => n.remove());
  };
}
