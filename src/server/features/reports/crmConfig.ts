import { getOptionalEnvValue } from "@/server/lib/runtime-env";

export type CrmConfig = { endpoint: string; token: string; origin: string };

/** CRM delivery settings; null (feature off) unless both vars are set and the endpoint is https. */
export async function getCrmConfig(): Promise<CrmConfig | null> {
  const [endpoint, token] = await Promise.all([
    getOptionalEnvValue("CRM_AUDIT_ENDPOINT"),
    getOptionalEnvValue("CRM_OPENSEO_TOKEN"),
  ]);
  if (!endpoint || !token) return null;
  const url = URL.canParse(endpoint) ? new URL(endpoint) : null;
  if (url?.protocol !== "https:") {
    console.warn(
      "CRM_AUDIT_ENDPOINT is not a valid https URL; CRM delivery is off",
    );
    return null;
  }
  return { endpoint: url.toString(), token, origin: url.origin };
}
