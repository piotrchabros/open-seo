import { ContentPlanRepository } from "@/server/features/content-plan/repositories/ContentPlanRepository";
import { fillCalendar } from "@/server/features/content-plan/services/calendarFill";
import { toPlanItem } from "@/server/features/content-plan/services/planView";

/** Places the planned items again; moved and started items keep their date. */
export async function refillCalendar(projectId: string): Promise<void> {
  const [rows, capacity] = await Promise.all([
    ContentPlanRepository.listItems(projectId),
    ContentPlanRepository.getCapacity(projectId),
  ]);
  const items = rows.map(toPlanItem);
  const now = new Date().toISOString();
  const dates = fillCalendar(
    items.map(({ id, topic, score, dueDate, placedBy, status }) => ({
      id,
      name: topic,
      score,
      dueDate,
      fixed: placedBy === "user" || status !== "planned",
      usesSlot: status !== "dropped",
    })),
    capacity,
    now.slice(0, 10),
  );
  const changes = items.flatMap(({ id, dueDate }) => {
    const next = dates.get(id);
    return next && next !== dueDate ? [{ id, dueDate: next }] : [];
  });
  await ContentPlanRepository.saveDueDates(projectId, changes, now);
}
