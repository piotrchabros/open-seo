import { AREAS, type Area } from "@/types/schemas/monitoring";

// SEO Health Score: each covered area starts at 100 and loses points for its
// open incidents (muted ones included); the total is the weighted mean of the
// covered areas. A critical incident on the home page or a money page caps the
// total at 59.

const AREA_WEIGHTS: Record<Area, number> = {
  technical: 25,
  rankings: 20,
  traffic: 20,
  backlinks: 15,
  performance: 10,
  ai_visibility: 10,
};

const HEALTH_CAP = 59;

const HEALTH_BANDS = [
  { min: 80, label: "very good" },
  { min: 60, label: "good" },
  { min: 50, label: "needs attention" },
  { min: 0, label: "poor" },
] as const;

type HealthBand = (typeof HEALTH_BANDS)[number]["label"];

export function healthBand(score: number): HealthBand {
  return (HEALTH_BANDS.find((b) => score >= b.min) ?? HEALTH_BANDS[3]).label;
}

export type AreaCounts = { critical: number; warning: number };

type HealthResult = {
  score: number | null;
  areas: Partial<Record<Area, number>>;
  capIncidentId: string | null;
};

function areaScore(counts: AreaCounts) {
  return Math.max(0, 100 - 35 * counts.critical - 10 * counts.warning);
}

export function computeHealth(
  openIncidentsByArea: Partial<Record<Area, AreaCounts>>,
  coveredAreas: readonly Area[],
  capIncidentId: string | null = null,
): HealthResult {
  const areas: Partial<Record<Area, number>> = {};
  let weighted = 0;
  let weights = 0;
  for (const area of AREAS) {
    if (!coveredAreas.includes(area)) continue;
    const score = areaScore(
      openIncidentsByArea[area] ?? { critical: 0, warning: 0 },
    );
    areas[area] = score;
    weighted += score * AREA_WEIGHTS[area];
    weights += AREA_WEIGHTS[area];
  }
  if (weights === 0) return { score: null, areas, capIncidentId: null };
  const raw = Math.round(weighted / weights);
  return {
    score: capIncidentId ? Math.min(raw, HEALTH_CAP) : raw,
    areas,
    capIncidentId: capIncidentId && raw > HEALTH_CAP ? capIncidentId : null,
  };
}
