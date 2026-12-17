import { describe, expect, it } from "vitest";

import { fitText } from "../src/components/fitText";

describe("fitText", () => {
  it("keeps short text and collapses whitespace", () => {
    expect(fitText("  Supply  of   cable ", 255)).toBe("Supply of cable");
    expect(fitText(null, 255)).toBe("");
  });
  it("cuts long LOA work descriptions to the field limit at a word boundary", () => {
    const long = "Execution of work in connection with formation of a training centre ".repeat(20);
    const fitted = fitText(long, 255);
    expect(fitted.length).toBeLessThanOrEqual(255);
    expect(long.replace(/\s+/g, " ").startsWith(fitted)).toBe(true);
    expect(fitted.endsWith(" ")).toBe(false);
  });
});
