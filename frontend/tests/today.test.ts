import { expect, it, vi } from "vitest";
import { todayLocal } from "../src/utils/today";

it("uses the local calendar day, not the UTC day", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 18, 0, 30)); // 00:30 local on 18 Dec
  expect(todayLocal()).toBe("2026-12-18");
  vi.useRealTimers();
});
