import {
  crmAuditDocumentSchema,
  crmErrorBodySchema,
  type CrmAuditDelivery,
  type CrmAuditDocument,
} from "@/types/schemas/reportCrm";
import type { CrmConfig } from "@/server/features/reports/crmConfig";

type CrmPostOutcome =
  | { ok: true; document: CrmAuditDocument }
  | { ok: false; code: string; message: string };

const ATTEMPT_TIMEOUT_MS = 20_000;
const SERVER_ERROR_WAIT_MS = 2_000;
const MAX_RETRY_AFTER_S = 10;
const MAX_CRM_MESSAGE_LENGTH = 300;

type Attempt =
  | { kind: "response"; response: Response }
  | { kind: "unreachable" };

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function attempt(
  config: CrmConfig,
  body: CrmAuditDelivery,
): Promise<Attempt> {
  try {
    const response = await fetch(config.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
        "Idempotency-Key": body.deliveryId,
        "User-Agent": "OpenSEO-CRM/1",
      },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
    });
    return { kind: "response", response };
  } catch {
    // Network error or timeout. Never log the error: it can echo the request.
    return { kind: "unreachable" };
  }
}

/** How long to wait before the one retry, or null when the outcome is final. */
function retryDelayMs(result: Attempt): number | null {
  if (result.kind === "unreachable") return SERVER_ERROR_WAIT_MS;
  const { status, headers } = result.response;
  if (status >= 500) return SERVER_ERROR_WAIT_MS;
  if (status !== 429) return null;
  const seconds = Number(headers.get("Retry-After"));
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return seconds <= MAX_RETRY_AFTER_S ? seconds * 1000 : null;
}

function fail(code: string, message: string, status?: number): CrmPostOutcome {
  console.warn("CRM delivery failed", { status, code });
  return { ok: false, code, message };
}

async function readCrmError(response: Response) {
  try {
    const parsed = crmErrorBodySchema.safeParse(await response.json());
    if (!parsed.success) return null;
    return {
      code: parsed.data.error.code,
      message: parsed.data.error.message.slice(0, MAX_CRM_MESSAGE_LENGTH),
    };
  } catch {
    return null;
  }
}

async function toOutcome(result: Attempt): Promise<CrmPostOutcome> {
  if (result.kind === "unreachable") {
    return fail("unavailable", "The CRM didn't respond. Try again later.");
  }
  const { response } = result;
  const { status } = response;

  if (status === 200 || status === 201) {
    try {
      const parsed = crmAuditDocumentSchema.safeParse(await response.json());
      if (parsed.success) return { ok: true, document: parsed.data };
    } catch {
      // Falls through to the invalid_response failure.
    }
    return fail(
      "invalid_response",
      "The CRM sent a reply OpenSEO couldn't read.",
      status,
    );
  }
  if (status === 401) {
    return fail(
      "unauthorized",
      "The CRM integration isn't set up correctly: the CRM refused OpenSEO's token. Ask an admin to check CRM_OPENSEO_TOKEN.",
      status,
    );
  }
  if (status === 429) {
    return fail(
      "rate_limited",
      "The CRM is busy. Try again in a minute.",
      status,
    );
  }
  if (status >= 500) {
    return fail(
      "unavailable",
      "The CRM didn't respond. Try again later.",
      status,
    );
  }
  if (status === 404) {
    const error = await readCrmError(response);
    return fail(
      "entity_not_found",
      `${error?.message ?? "The CRM couldn't find that record."} Check the CRM link and try again.`,
      status,
    );
  }
  if ([400, 403, 413, 422].includes(status)) {
    const error = await readCrmError(response);
    return fail(
      error?.code ?? "rejected",
      error?.message ?? `The CRM refused the report (HTTP ${status}).`,
      status,
    );
  }
  return fail(
    "unexpected_status",
    `The CRM answered with HTTP ${status}.`,
    status,
  );
}

/**
 * POSTs one delivery to the CRM. Failures come back as data. One retry with
 * the same Idempotency-Key after a short 429 or a 5xx, network error or timeout.
 */
export async function postCrmAudit(
  config: CrmConfig,
  body: CrmAuditDelivery,
): Promise<CrmPostOutcome> {
  let result = await attempt(config, body);
  const delay = retryDelayMs(result);
  if (delay !== null) {
    await sleep(delay);
    result = await attempt(config, body);
  }
  return toOutcome(result);
}
