/**
 * Service worker rules for Cloudinary images (used by src/app/sw.ts, kept out of it to be unit tested).
 *
 * Plain <img> tags (no crossOrigin) are fetched in no-cors mode and Cloudinary answers with an
 * OPAQUE response (status 0). If the cache-first handler served that opaque entry to a later
 * crossOrigin="anonymous" request (the 1080×1350 share card draws the business logo on a canvas),
 * the browser rejects it as a CORS failure and the logo silently disappears from the JPEG.
 * So a CORS request never accepts an opaque cached entry: it goes to the network and its readable
 * 200 response replaces the opaque one (readable responses also serve no-cors <img> tags).
 */

export const CLOUDINARY_CACHE_NAME = "cloudinary-images";

export function isCloudinaryImageUrl(url: URL): boolean {
  return url.hostname === "res.cloudinary.com";
}

/** True for requests that need a CORS-readable response (canvas, fetch), false for plain <img>. */
export function needsReadableResponse(request: Pick<Request, "mode">): boolean {
  return request.mode === "cors";
}

/** Serwist/Workbox plugin: drop opaque cached responses so the strategy refetches them. */
export const discardOpaqueCachedResponse = {
  cachedResponseWillBeUsed: async ({ cachedResponse }: { cachedResponse?: Response }) =>
    cachedResponse && cachedResponse.type === "opaque" ? null : cachedResponse,
};
