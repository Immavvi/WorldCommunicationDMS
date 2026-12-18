import { afterEach, expect, test, vi } from "vitest";

import { ApiError, apiRequest } from "../src/api/client";
import { onSessionExpired, subscribeToasts, type Toast } from "../src/api/notify";

function respond(status: number, body: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
}
function collect() {
  const toasts: Toast[] = [];
  const stop = subscribeToasts((toast) => toasts.push(toast));
  return { toasts, stop };
}

afterEach(() => vi.unstubAllGlobals());

test("a refused save shows the server's reason in a red pop-up", async () => {
  respond(422, { error: { code: "loa_value_exceeded", message: "This invoice would bill more than the LOA's approved value." } });
  const { toasts, stop } = collect();
  await expect(apiRequest("/tax-invoices/railway", { method: "POST", body: "{}" })).rejects.toBeInstanceOf(ApiError);
  stop();
  expect(toasts).toHaveLength(1);
  expect(toasts[0].kind).toBe("error");
  expect(toasts[0].message).toContain("approved value");
});

test("a rejected token announces the end of the session instead of a pop-up", async () => {
  respond(401, { error: { code: "invalid_token", message: "Access token expired or invalid." } });
  const ended = vi.fn();
  const stopExpiry = onSessionExpired(ended);
  const { toasts, stop } = collect();
  await expect(apiRequest("/tax-invoices", { token: "old" })).rejects.toBeInstanceOf(ApiError);
  stop(); stopExpiry();
  expect(ended).toHaveBeenCalledTimes(1);
  expect(toasts).toHaveLength(0);
});

test("a wrong password at sign-in is not mistaken for an expired session", async () => {
  respond(401, { error: { code: "invalid_credentials", message: "Invalid email or password." } });
  const ended = vi.fn();
  const stopExpiry = onSessionExpired(ended);
  await expect(apiRequest("/auth/login", { method: "POST", body: "{}" })).rejects.toBeInstanceOf(ApiError);
  stopExpiry();
  expect(ended).not.toHaveBeenCalled();
});

test("a lost connection tells the user the server cannot be reached", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
  const { toasts, stop } = collect();
  await expect(apiRequest("/dashboard")).rejects.toBeInstanceOf(TypeError);
  stop();
  expect(toasts[0].message).toMatch(/Cannot reach the server/);
});

test("ordinary page-load errors such as 404 stay with the page", async () => {
  respond(404, { error: { code: "not_found", message: "Missing." } });
  const { toasts, stop } = collect();
  await expect(apiRequest("/tax-invoices/x")).rejects.toBeInstanceOf(ApiError);
  stop();
  expect(toasts).toHaveLength(0);
});
