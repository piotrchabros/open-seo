import { describe, expect, it } from "vitest";
import { type CalendarItem, fillCalendar } from "./calendarFill";

const item = (id: string, overrides: Partial<CalendarItem> = {}) => ({
  id,
  name: id,
  score: 10,
  dueDate: "2026-01-01",
  fixed: false,
  usesSlot: true,
  ...overrides,
});

const monthsOf = (dates: Map<string, string>) =>
  [...dates.values()].map((date) => date.slice(0, 7));

describe("fillCalendar", () => {
  it("fills a month up to capacity and moves the rest to the next one", () => {
    const items = ["a", "b", "c", "d", "e", "f"].map((id, i) =>
      item(id, { score: 10 - i }),
    );
    const dates = fillCalendar(items, 4, "2026-03-10");
    expect(monthsOf(dates).filter((m) => m === "2026-03")).toHaveLength(4);
    expect(dates.get("e")?.slice(0, 7)).toBe("2026-04");
    expect(dates.get("f")?.slice(0, 7)).toBe("2026-04");
    expect(dates.get("a")! >= "2026-03-10").toBe(true);
  });

  it("never moves a fixed item and counts it against its month", () => {
    const items = [
      item("fixed", { fixed: true, dueDate: "2026-03-20" }),
      item("a"),
      item("b"),
    ];
    const dates = fillCalendar(items, 2, "2026-03-10");
    expect(dates.has("fixed")).toBe(false);
    expect(dates.get("a")?.slice(0, 7)).toBe("2026-03");
    expect(dates.get("b")?.slice(0, 7)).toBe("2026-04");
  });

  it("gives the same dates for the same input, whatever the order", () => {
    const items = [item("b"), item("a"), item("c", { score: 50 })];
    const first = fillCalendar(items, 2, "2026-12-28");
    const second = fillCalendar(
      [items[2], items[1], items[0]],
      2,
      "2026-12-28",
    );
    expect([...second]).toEqual([...first]);
    expect(first.get("c")?.slice(0, 7)).toBe("2026-12");
    expect(first.get("b")?.slice(0, 7)).toBe("2027-01");
  });
});
