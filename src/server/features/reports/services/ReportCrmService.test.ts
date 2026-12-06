import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  projects,
  reportCrmDeliveries,
  reports,
  user,
  websiteAudits,
} from "@/db/schema";
import type { CrmAuditDelivery } from "@/types/schemas/reportCrm";
import { ReportCrmService } from "./ReportCrmService";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    AUTH_MODE: "local_noauth",
    CRM_AUDIT_ENDPOINT:
      "https://crm.example.com/api/integrations/openseo/audits",
    CRM_OPENSEO_TOKEN: "secret-token",
  },
  waitUntil: () => {},
}));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/server/lib/posthog", () => ({ captureServerEvent: vi.fn() }));

const ENDPOINT = "https://crm.example.com/api/integrations/openseo/audits";
const DEAL_ID = "f4dfeedc-0ef4-4d26-832d-f871d9f90b5b";
const DEAL_URL = `https://crm.example.com/pipeline/${DEAL_ID}`;
const MARKDOWN =
  "---\nopenseo_report: website-audit\nschema_version: 1\npages_crawled: 100\n---\n\n# Audit\n";
const NOW = "2026-12-05T13:10:00.000Z";

const crmDocument = {
  status: "created",
  crmDocumentId: "doc-1",
  crmUrl: `${DEAL_URL}?tab=documents`,
  version: 1,
  pdf: { status: "pending", url: null },
};

const fetchMock = vi.fn<typeof fetch>();

const deliveryBody = (init: RequestInit | undefined) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the body this service just serialized
  JSON.parse(
    typeof init?.body === "string" ? init.body : "",
  ) as CrmAuditDelivery;

const send = (overrides: { projectId?: string; crmUrl?: string } = {}) =>
  ReportCrmService.sendReportToCrm({
    projectId: "project",
    projectDomain: "fallback.example",
    projectLanguageCode: "en",
    reportId: "report",
    crmUrl: `${DEAL_URL}/?x=1#y`,
    via: "report_page",
    userId: "user",
    userEmail: "jan@example.com",
    organizationId: "organization",
    baseUrl: "https://seo.example.com",
    ...overrides,
  });

const respond = (status: number, body: unknown, headers?: HeadersInit) =>
  new Response(JSON.stringify(body), { status, headers });

describe("ReportCrmService", () => {
  beforeAll(async () => {
    await testDb.seedProject();
    await testDb.db.insert(projects).values({
      id: "other",
      organizationId: "organization",
      name: "Other",
    });
    await testDb.db.insert(user).values({
      id: "user",
      name: "Jan Kowalski",
      email: "jan@example.com",
      emailVerified: true,
    });
    await testDb.db.insert(reports).values({
      id: "report",
      projectId: "project",
      title: "Audit: gelmatic.pl",
      summary: "s",
      html: "<p>x</p>",
      markdown: MARKDOWN,
      createdBy: "SAM",
      createdByUserId: "user",
      sizeBytes: 8,
      createdAt: NOW,
      updatedAt: NOW,
    });
    await testDb.db.insert(websiteAudits).values({
      id: "audit",
      projectId: "project",
      url: "https://gelmatic.pl/",
      host: "gelmatic.pl",
      locationCode: 2616,
      languageCode: "pl",
      maxPages: 100,
      reportId: "report",
      createdAt: NOW,
    });
  });

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValue(respond(201, crmDocument));
  });

  it("posts the contract request and records the delivery", async () => {
    const result = await send();

    expect(result).toMatchObject({
      ok: true,
      status: "created",
      delivery: { version: 1, entityType: "deal", pdfStatus: "pending" },
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(ENDPOINT);
    const body = deliveryBody(init);
    expect(init?.headers).toEqual({
      Authorization: "Bearer secret-token",
      "Content-Type": "application/json",
      "Idempotency-Key": body.deliveryId,
      "User-Agent": "OpenSEO-CRM/1",
    });
    expect(body).toMatchObject({
      schemaVersion: "1",
      source: {
        app: "openseo",
        instanceUrl: "https://seo.example.com",
        via: "report_page",
        sentBy: { email: "jan@example.com", name: "Jan Kowalski" },
      },
      target: { url: DEAL_URL, entityType: "deal", entityId: DEAL_ID },
      site: { host: "gelmatic.pl", url: "https://gelmatic.pl/" },
      report: {
        id: "report",
        title: "Audit: gelmatic.pl",
        kind: "website-audit",
        language: "en",
        reportUrl: "https://seo.example.com/p/project/reports/report",
        markdown: MARKDOWN,
        meta: {
          openseo_report: "website-audit",
          schema_version: 1,
          pages_crawled: 100,
        },
      },
    });
    expect(body.deliveryId).toMatch(/^[0-9a-f-]{36}$/);

    await expect(
      ReportCrmService.getReportCrmStatus("project", "report"),
    ).resolves.toMatchObject({
      enabled: true,
      crmOrigin: "https://crm.example.com",
      lastDelivery: { id: body.deliveryId, crmUrl: crmDocument.crmUrl },
    });
  });

  it("retries a 503 with the same Idempotency-Key", async () => {
    vi.useFakeTimers();
    try {
      fetchMock
        .mockResolvedValueOnce(respond(503, {}))
        .mockResolvedValueOnce(respond(201, crmDocument));

      const pending = send();
      await vi.runAllTimersAsync();

      await expect(pending).resolves.toMatchObject({ ok: true });
      const keys = fetchMock.mock.calls.map(([, init]) =>
        new Headers(init?.headers).get("Idempotency-Key"),
      );
      expect(keys).toHaveLength(2);
      expect(keys[0]).toBe(keys[1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [
      404,
      { error: { code: "entity_not_found", message: "Deal does not exist." } },
      "entity_not_found",
      "Deal does not exist. Check the CRM link and try again.",
    ],
    [
      401,
      { error: { code: "unauthorized", message: "Bad token." } },
      "unauthorized",
      "The CRM integration isn't set up correctly: the CRM refused OpenSEO's token. Ask an admin to check CRM_OPENSEO_TOKEN.",
    ],
    [
      422,
      { error: { code: "invalid_target", message: "Link doesn't match." } },
      "invalid_target",
      "Link doesn't match.",
    ],
  ])(
    "maps a %i to a failure and stores nothing",
    async (status, body, code, message) => {
      const before = (await testDb.db.select().from(reportCrmDeliveries))
        .length;
      fetchMock.mockResolvedValue(respond(status, body));

      await expect(send()).resolves.toEqual({
        ok: false,
        error: { code, message },
      });
      expect(await testDb.db.select().from(reportCrmDeliveries)).toHaveLength(
        before,
      );
    },
  );

  it("does not send another project's report", async () => {
    await expect(send({ projectId: "other" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(
      ReportCrmService.getReportCrmStatus("other", "report"),
    ).resolves.toMatchObject({ lastDelivery: null });
  });
});
