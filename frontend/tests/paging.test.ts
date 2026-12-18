import { afterEach, expect, test, vi } from "vitest";

import { listMasterData } from "../src/api/masterData";
import { listUsers } from "../src/api/users";

const records = (count: number, start = 0) =>
  Array.from({ length: count }, (_, index) => ({ id: String(start + index), resource: "parties", data: {}, is_active: true, created_at: "", updated_at: "" }));

afterEach(() => vi.unstubAllGlobals());

test("master-data lists read every page, not just the first 50", async () => {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push(url);
    const offset = Number(new URL(url, "http://x").searchParams.get("offset") ?? 0);
    const items = offset === 0 ? records(100) : records(37, 100);
    return new Response(JSON.stringify({ items, total: 137, offset, limit: 100 }), { status: 200 });
  }));
  const result = await listMasterData("t", "parties");
  expect(result.items).toHaveLength(137);
  expect(calls).toHaveLength(2);
});

test("the user list keeps reading until a short page", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const offset = Number(new URL(url, "http://x").searchParams.get("offset") ?? 0);
    const items = offset === 0 ? records(100) : records(5, 100);
    return new Response(JSON.stringify({ items, offset, limit: 100 }), { status: 200 });
  }));
  expect((await listUsers("t")).items).toHaveLength(105);
});
