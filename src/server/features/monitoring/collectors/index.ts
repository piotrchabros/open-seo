import type { MonitorType } from "@/types/schemas/monitoring";
import { collectAnalytics } from "./analytics";
import { collectBacklinks } from "./backlinks";
import { collectIndexation } from "./indexation";
import { collectPerformance } from "./performance";
import { collectSearchConsole } from "./searchConsole";
import { collectSsl } from "./ssl";
import type { Collector } from "./types";

/** Collectors by monitor type. Monitors without one record a failed run. */
export const COLLECTORS: Partial<Record<MonitorType, Collector>> = {
  analytics: collectAnalytics,
  backlinks: collectBacklinks,
  indexation: collectIndexation,
  performance: collectPerformance,
  search_console: collectSearchConsole,
  ssl: collectSsl,
};
