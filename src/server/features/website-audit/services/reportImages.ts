/**
 * The pictures a website audit report shows: each contrast error cropped out
 * of the page screenshot Lighthouse took, and thumbnails of heavy images and
 * images without alt text. They are made once per crawl through the Images
 * binding (the resizing runs outside the worker's memory) and kept in R2 under
 * the crawl's prefix, so deleting the audit deletes them.
 *
 * A report refers to one as `images/<name>`; saving the report embeds the
 * pictures it uses and sending it to the CRM carries them along. Without the
 * binding the audit has no pictures and the report says nothing about them.
 */
import { env } from "cloudflare:workers";
import { normalizeAndValidateStartUrl } from "@/server/lib/audit/url-policy";
import { publicFetch } from "@/server/lib/public-fetch";
import type { ScreenshotRect } from "./lighthouseDetails";

const REPORT_IMAGE_TYPE = "image/webp";

export type ReportImageJob =
  | { name: string; crop: { screenshotKey: string; rect: ScreenshotRect } }
  | { name: string; src: string };

export type ReportImage = {
  name: string;
  contentType: string;
  bytes: Uint8Array<ArrayBuffer>;
};

// Sized so the pictures of a whole report stay near 200 KB: a saved report is
// capped at 500 KB of HTML and a CRM delivery at 512 KB of JSON.
const THUMBNAIL_PX = 120;
const THUMBNAIL_QUALITY = 55;
const CROP_MAX_WIDTH = 420;
const CROP_MAX_HEIGHT = 140;
const CROP_MIN_WIDTH = 240;
const CROP_PADDING = 12;
const CROP_QUALITY = 60;
const MAX_IMAGE_BYTES = 40_000;
const MAX_SOURCE_BYTES = 15_000_000;
const SOURCE_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
const CONCURRENCY = 4;

function imagesBinding(): ImagesBinding | null {
  // Optional: deployments without the binding (Every App, Docker) get
  // reports without pictures.
  const images: ImagesBinding | undefined = env.IMAGES;
  return images ?? null;
}

export function reportImagesPrefix(projectId: string, siteAuditId: string) {
  return `site-audit/${projectId}/${siteAuditId}/report-images/`;
}

async function readAll(stream: ReadableStream<Uint8Array>) {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function cropBox(rect: ScreenshotRect, width: number, height: number) {
  // Some context around the element, and a minimum width so a one-word link
  // still shows what surrounds it.
  const boxWidth = Math.min(
    width,
    Math.max(rect.width + 2 * CROP_PADDING, CROP_MIN_WIDTH),
  );
  const center = rect.left + rect.width / 2;
  const left = Math.max(
    0,
    Math.min(Math.round(center - boxWidth / 2), width - boxWidth),
  );
  const top = Math.max(0, Math.round(rect.top - CROP_PADDING));
  const boxHeight = Math.min(
    height - top,
    Math.round(rect.height + 2 * CROP_PADDING),
    CROP_MAX_HEIGHT,
  );
  if (boxHeight <= 0) return null;
  return { left, top, width: Math.round(boxWidth), height: boxHeight };
}

async function cropElement(
  images: ImagesBinding,
  job: { screenshotKey: string; rect: ScreenshotRect },
) {
  const shot = await env.R2.get(job.screenshotKey);
  if (!shot) return null;
  const width = Number(shot.customMetadata?.width);
  const height = Number(shot.customMetadata?.height);
  const box = width && height ? cropBox(job.rect, width, height) : null;
  if (!box) {
    await shot.body.cancel();
    return null;
  }
  const result = await images
    .input(new Blob([await shot.arrayBuffer()]).stream())
    .transform({ trim: box })
    .transform({ width: CROP_MAX_WIDTH, fit: "scale-down" })
    .output({ format: REPORT_IMAGE_TYPE, quality: CROP_QUALITY });
  return readAll(result.image());
}

/** Fetches a picture from the audited site, re-validating every redirect. */
async function fetchSource(src: string): Promise<Response | null> {
  let url = src;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      url = await normalizeAndValidateStartUrl(url);
    } catch {
      return null;
    }
    const response = await publicFetch(url, {
      headers: { Accept: "image/*" },
      redirect: "manual",
      signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS),
    });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      url = new URL(location, url).toString();
      continue;
    }
    return response;
  }
  return null;
}

async function thumbnail(images: ImagesBinding, src: string) {
  const response = await fetchSource(src);
  if (!response) return null;
  const type = response.headers.get("content-type") ?? "";
  const size = Number(response.headers.get("content-length") ?? 0);
  if (
    !response.ok ||
    !response.body ||
    !type.startsWith("image/") ||
    type.includes("svg") ||
    size > MAX_SOURCE_BYTES
  ) {
    await response.body?.cancel();
    return null;
  }
  const result = await images
    .input(response.body)
    .transform({ width: THUMBNAIL_PX, height: THUMBNAIL_PX, fit: "scale-down" })
    .output({ format: REPORT_IMAGE_TYPE, quality: THUMBNAIL_QUALITY });
  return readAll(result.image());
}

async function makeImage(images: ImagesBinding, job: ReportImageJob) {
  try {
    const bytes =
      "crop" in job
        ? await cropElement(images, job.crop)
        : await thumbnail(images, job.src);
    return bytes && bytes.length <= MAX_IMAGE_BYTES ? bytes : null;
  } catch (error) {
    // One picture that cannot be made leaves its row without one.
    console.warn(`[report-images] ${job.name}: ${String(error)}`);
    return null;
  }
}

/**
 * Makes the pictures that do not exist yet and returns the names that exist.
 * Names are stable for a crawl, so a second read reuses the first one's work.
 */
export async function ensureReportImages(
  prefix: string,
  jobs: ReportImageJob[],
): Promise<Set<string>> {
  if (jobs.length === 0) return new Set();
  const listed = await env.R2.list({ prefix });
  const ready = new Set(
    listed.objects.map((object) => object.key.slice(prefix.length)),
  );
  const images = imagesBinding();
  const missing = jobs.filter((job) => !ready.has(job.name));
  if (images && missing.length > 0) {
    for (let start = 0; start < missing.length; start += CONCURRENCY) {
      await Promise.all(
        missing.slice(start, start + CONCURRENCY).map(async (job) => {
          const bytes = await makeImage(images, job);
          if (!bytes) return;
          await env.R2.put(`${prefix}${job.name}`, bytes, {
            httpMetadata: { contentType: REPORT_IMAGE_TYPE },
          });
          ready.add(job.name);
        }),
      );
    }
  }
  return new Set(jobs.map((job) => job.name).filter((name) => ready.has(name)));
}

/** The named pictures that exist under the prefix, in the order asked. */
export async function readReportImages(
  prefix: string,
  names: string[],
): Promise<ReportImage[]> {
  const read = await Promise.all(
    names.map(async (name) => {
      const object = await env.R2.get(`${prefix}${name}`);
      if (!object) return null;
      return {
        name,
        contentType: object.httpMetadata?.contentType ?? REPORT_IMAGE_TYPE,
        bytes: new Uint8Array(await object.arrayBuffer()),
      };
    }),
  );
  return read.filter((image): image is ReportImage => image !== null);
}
