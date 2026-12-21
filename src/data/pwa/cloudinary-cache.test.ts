import { describe, expect, it } from "vitest";
import { discardOpaqueCachedResponse, isCloudinaryImageUrl, needsReadableResponse } from "./cloudinary-cache";

describe("Cloudinary SW cache: opaque entries never reach CORS (canvas) consumers", () => {
  const run = (cachedResponse?: Response) => discardOpaqueCachedResponse.cachedResponseWillBeUsed({ cachedResponse });

  it("drops an opaque cached response (stored by a plain <img>) so the share card refetches it", async () => {
    const opaque = { type: "opaque", status: 0 } as unknown as Response;
    expect(await run(opaque)).toBeNull();
  });
  it("keeps readable cached responses and cache misses", async () => {
    const ok = new Response("x", { status: 200 });
    expect(await run(ok)).toBe(ok);
    expect(await run(undefined)).toBeUndefined();
  });
  it("only cors-mode requests need a readable response; <img> (no-cors) keeps the old behaviour", () => {
    expect(needsReadableResponse({ mode: "cors" })).toBe(true);
    expect(needsReadableResponse({ mode: "no-cors" })).toBe(false);
    expect(needsReadableResponse({ mode: "navigate" })).toBe(false);
  });
  it("matches only res.cloudinary.com", () => {
    expect(isCloudinaryImageUrl(new URL("https://res.cloudinary.com/demo/image/upload/x.jpg"))).toBe(true);
    expect(isCloudinaryImageUrl(new URL("https://api.cloudinary.com/v1_1/demo/image/upload"))).toBe(false);
    expect(isCloudinaryImageUrl(new URL("https://res.cloudinary.com.evil.com/x.jpg"))).toBe(false);
  });
});
