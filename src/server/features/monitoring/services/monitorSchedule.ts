import type { MonitorFrequency } from "@/types/schemas/monitoring";

/** Hour of the day, in the profile's time zone, when monitors are due. */
const RUN_HOUR = 3;

/** Minutes the zone is ahead of UTC at `at`. */
function zoneOffsetMinutes(at: Date, timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(at);
    const get = (type: string) =>
      Number(parts.find((p) => p.type === type)?.value ?? 0);
    const local = Date.UTC(
      get("year"),
      get("month") - 1,
      get("day"),
      get("hour"),
      get("minute"),
    );
    return Math.round((local - at.getTime()) / 60_000);
  } catch {
    return 0;
  }
}

/**
 * The next 03:00 in the profile's time zone that is at least one period
 * (a day or a week) after `from`, less 12 hours of slack. A late tick does not
 * push the schedule back by a whole period, and a run at another hour (the
 * first one after setup) is followed by the next morning's check, not the one
 * after.
 */
export function nextCheckAt(
  from: Date,
  frequency: MonitorFrequency,
  timeZone: string,
) {
  const days = frequency === "daily" ? 1 : 7;
  const earliest = from.getTime() + days * 86_400_000 - 12 * 3_600_000;
  const offset = zoneOffsetMinutes(new Date(earliest), timeZone) * 60_000;
  const local = new Date(earliest + offset);
  let candidate =
    Date.UTC(
      local.getUTCFullYear(),
      local.getUTCMonth(),
      local.getUTCDate(),
      RUN_HOUR,
    ) - offset;
  if (candidate < earliest) candidate += 86_400_000;
  return new Date(candidate).toISOString();
}
