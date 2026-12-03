import { describe, expect, it } from "vitest";
import { analysisToOffer } from "./analysisToOffer";

const finished = {
  id: "finished",
  status: "completed" as const,
  createdAt: "2026-03-02T10:00:00.000Z",
  completedAt: "2026-03-02T10:05:00.000Z",
};

describe("analysisToOffer", () => {
  it("skips newer runs without a result", () => {
    const history = [
      { ...finished, id: "running", status: "running" as const },
      { ...finished, id: "interrupted", status: "interrupted" as const },
      finished,
      { ...finished, id: "older" },
    ];
    expect(
      analysisToOffer(history, [{ updatedAt: "2026-03-02T10:04:00.000Z" }])?.id,
    ).toBe("finished");
  });

  it("offers nothing once a chat is newer", () => {
    // SQLite's format sorts before the ISO one as text.
    expect(
      analysisToOffer([finished], [{ updatedAt: "2026-03-02 10:06:00" }]),
    ).toBeUndefined();
  });
});
