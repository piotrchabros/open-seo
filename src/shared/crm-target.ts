export type CrmEntityType = "deal" | "lead" | "contact" | "account";
export type CrmTarget = {
  url: string;
  entityType: CrmEntityType;
  entityId: string;
};

const ENTITY_TYPES: Record<string, CrmEntityType> = {
  pipeline: "deal",
  leads: "lead",
  contacts: "contact",
  accounts: "account",
};

const PATH_PATTERN =
  /^\/(pipeline|leads|contacts|accounts)\/([0-9a-fA-F-]{36})\/?$/;

/**
 * Parses a pasted CRM link into the target sent to the CRM. Returns null unless
 * it is https on the CRM's own origin and points at one entity. Query and
 * fragment are accepted and dropped. The link is never fetched.
 */
export function parseCrmTargetUrl(
  input: string,
  crmOrigin: string,
): CrmTarget | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (
    url.protocol !== "https:" ||
    url.origin !== crmOrigin ||
    url.username ||
    url.password
  ) {
    return null;
  }
  const match = PATH_PATTERN.exec(url.pathname);
  if (!match) return null;
  const [, segment, entityId] = match;
  return {
    url: `${crmOrigin}/${segment}/${entityId}`,
    entityType: ENTITY_TYPES[segment],
    entityId,
  };
}
