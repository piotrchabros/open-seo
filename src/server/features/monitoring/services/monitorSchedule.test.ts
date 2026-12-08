import { describe, expect, it } from "vitest";
import { nextCheckAt } from "./monitorSchedule";

describe("nextCheckAt", () => {
  it("keeps due runs on the 03:00 rhythm", () => {
    const due = new Date("2026-12-08T03:04:00Z");
    expect(nextCheckAt(due, "daily", "UTC")).toBe("2026-12-09T03:00:00.000Z");
    expect(nextCheckAt(due, "weekly", "UTC")).toBe("2026-12-15T03:00:00.000Z");
  });

  it("checks the next morning after a run at another hour", () => {
    const setup = new Date("2026-12-08T11:05:00Z");
    expect(nextCheckAt(setup, "daily", "UTC")).toBe("2026-12-09T03:00:00.000Z");
    expect(nextCheckAt(setup, "weekly", "UTC")).toBe(
      "2026-12-15T03:00:00.000Z",
    );
  });
});
