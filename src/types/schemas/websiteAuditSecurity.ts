// Result of the passive security checks in a website audit. Plain types: the
// probe builds them from its own requests, so there is no trust boundary here.

export const PLUGIN_STATUSES = [
  "current",
  "outdated",
  "closed",
  "not_in_directory",
  "unknown",
] as const;
export type PluginStatus = (typeof PLUGIN_STATUSES)[number];

export type WebsiteSecurity = {
  host: string;
  https: { served: boolean; httpRedirectsToHttps: boolean | null };
  /** From Certificate Transparency logs, not the served certificate. */
  certificate: { notAfter: string; daysLeft: number } | null;
  certificateError: string | null;
  /** Null when WordPress was not detected. */
  wordpress: {
    versionOnSite: string | null;
    versionExposed: boolean;
    latestVersion: string | null;
    /** At most 20. */
    plugins: {
      slug: string;
      version: string | null;
      latestVersion: string | null;
      status: PluginStatus;
    }[];
    outdatedPlugins: number;
    closedPlugins: number;
    xmlrpcEnabled: boolean | null;
    debugLogExposed: boolean | null;
  } | null;
};
