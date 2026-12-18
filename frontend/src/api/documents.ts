import { ApiError } from "./client";

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";

async function fetchPdf(token: string, type: string, id: string) {
  const response = await fetch(`${apiBaseUrl}/documents/${type}/${id}/pdf`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new ApiError("Document export could not be generated.", response.status);
  }
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? `${type}-${id.slice(0, 8)}.pdf`;
  const blob = new Blob([await response.blob()], { type: "application/pdf" });
  return { filename, url: URL.createObjectURL(blob) };
}

/** Opens the PDF in the browser's own viewer in a new tab, without saving it. */
export async function viewDocument(token: string, type: string, id: string) {
  // Open the tab straight away (inside the click) so the browser does not block the pop-up.
  const tab = window.open("", "_blank");
  try {
    const { url } = await fetchPdf(token, type, id);
    if (tab) tab.location.href = url;
    else window.location.href = url;
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    tab?.close();
    throw error;
  }
}

export async function downloadDocument(token: string, type: string, id: string) {
  const { filename, url } = await fetchPdf(token, type, id);
  const anchor = window.document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
