import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { requireOrgPermission } from "@/server/auth/org-gate";
import { TrafficService } from "@/server/features/traffic/services/TrafficService";
import { getPublicOrigin } from "@/server/mcp/public-origin";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  sitemapCoverageSchema,
  syncSitemapSchema,
  trafficConnectSchema,
  trafficProjectSchema,
  trafficViewSchema,
} from "@/types/schemas/traffic";

export const getTrafficSetup = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(trafficProjectSchema)
  .handler(async ({ context }) =>
    TrafficService.getSetup(context, getPublicOrigin(getRequest())),
  );

export const connectTrafficSite = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(trafficConnectSchema)
  .handler(async ({ data, context }) => {
    requireOrgPermission(context, { integration: ["manage"] });
    return TrafficService.connect(
      context,
      data.method,
      getPublicOrigin(getRequest()),
    );
  });

export const rotateTrafficToken = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(trafficProjectSchema)
  .handler(async ({ context }) => {
    requireOrgPermission(context, { integration: ["manage"] });
    return TrafficService.rotateToken(context, getPublicOrigin(getRequest()));
  });

export const disconnectTrafficSite = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(trafficProjectSchema)
  .handler(async ({ context }) => {
    requireOrgPermission(context, { integration: ["manage"] });
    return TrafficService.disconnect(context);
  });

export const getTrafficOverview = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(trafficViewSchema)
  .handler(async ({ data, context }) =>
    TrafficService.getOverview(context, data),
  );

export const getAiTraffic = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(trafficViewSchema)
  .handler(async ({ data, context }) =>
    TrafficService.getAiTraffic(context, data),
  );

export const getSeoCrawlerTraffic = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(trafficViewSchema)
  .handler(async ({ data, context }) =>
    TrafficService.getSeoCrawlers(context, data),
  );

export const getTrafficLogs = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(trafficViewSchema)
  .handler(async ({ data, context }) => TrafficService.getLogs(context, data));

/** @public Called by the sitemap coverage UI (next PR). */
export const syncTrafficSitemap = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(syncSitemapSchema)
  .handler(async ({ data, context }) => {
    requireOrgPermission(context, { integration: ["manage"] });
    return TrafficService.syncSitemap(context, data);
  });

/** @public */
export const getSitemapCoverage = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(sitemapCoverageSchema)
  .handler(async ({ data, context }) =>
    TrafficService.getSitemapCoverage(context, data),
  );

/** @public */
export const removeTrafficSitemap = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(trafficProjectSchema)
  .handler(async ({ context }) => {
    requireOrgPermission(context, { integration: ["manage"] });
    return TrafficService.removeSitemap(context);
  });
