export type CalendarItem = {
  id: string;
  name: string;
  score: number;
  /** YYYY-MM-DD */
  dueDate: string;
  /** Keeps its date. */
  fixed: boolean;
  /** False for dropped items. */
  usesSlot: boolean;
};

const compareItems = (a: CalendarItem, b: CalendarItem) =>
  b.score - a.score ||
  (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** New due dates (YYYY-MM-DD) of the items that are not fixed, by id. Pure. */
export function fillCalendar(
  items: CalendarItem[],
  perMonth: number,
  today: string,
): Map<string, string> {
  const result = new Map<string, string>();
  const used = new Map<string, number>();
  for (const item of items) {
    if (!item.fixed || !item.usesSlot) continue;
    const month = item.dueDate.slice(0, 7);
    used.set(month, (used.get(month) ?? 0) + 1);
  }
  const rest = items.filter((item) => !item.fixed).sort(compareItems);
  if (perMonth <= 0) return result;

  let year = Number(today.slice(0, 4));
  let monthIndex = Number(today.slice(5, 7)) - 1;
  let next = 0;
  let first = true;
  while (next < rest.length) {
    const key = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
    const take = Math.min(
      Math.max(0, perMonth - (used.get(key) ?? 0)),
      rest.length - next,
    );
    if (take > 0) {
      const daysInMonth = new Date(
        Date.UTC(year, monthIndex + 1, 0),
      ).getUTCDate();
      const startDay = first ? Number(today.slice(8, 10)) : 1;
      const daysLeft = daysInMonth - startDay + 1;
      for (let i = 0; i < take; i++) {
        const day = startDay + Math.floor(((i + 0.5) * daysLeft) / take);
        result.set(rest[next + i].id, `${key}-${String(day).padStart(2, "0")}`);
      }
      next += take;
    }
    first = false;
    monthIndex++;
    if (monthIndex === 12) {
      monthIndex = 0;
      year++;
    }
  }
  return result;
}
