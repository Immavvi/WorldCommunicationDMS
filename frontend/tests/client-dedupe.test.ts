import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "../src/api/client";

describe("apiRequest double-submit protection", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends an identical write only once while it is in flight", async () => {
    let resolve!: (value: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((r) => { resolve = r; }));
    vi.stubGlobal("fetch", fetchMock);
    const body = JSON.stringify({ name: "x" });
    const first = apiRequest("/material-receipts", { method: "POST", body });
    const second = apiRequest("/material-receipts", { method: "POST", body });
    resolve(new Response(JSON.stringify({ id: "1" }), { status: 201 }));
    await Promise.all([first, second]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("still allows the same write again afterwards", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "1" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const body = JSON.stringify({ name: "x" });
    await apiRequest("/material-receipts", { method: "POST", body });
    await apiRequest("/material-receipts", { method: "POST", body });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
