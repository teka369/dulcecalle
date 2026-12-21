import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { contentSecurityPolicy, securityHeaders } from "./security-headers";

describe("security headers", () => {
  it("CSP: frame-ancestors none, SW allowed, API + Cloudinary, self-hosted fonts only, no unsafe-eval in prod", () => {
    const csp = contentSecurityPolicy({ NODE_ENV: "production", NEXT_PUBLIC_API_URL: "https://api-preview.example.com/v1" });
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toMatch(/connect-src [^;]*https:\/\/dulcecalle-teka369\.onrender\.com/);
    expect(csp).toMatch(/connect-src [^;]*https:\/\/api-preview\.example\.com/);
    expect(csp).toMatch(/connect-src [^;]*https:\/\/api\.cloudinary\.com/);
    expect(csp).toMatch(/connect-src [^;]*https:\/\/res\.cloudinary\.com/);
    expect(csp).toMatch(/img-src [^;]*https:\/\/res\.cloudinary\.com/);
    expect(csp).toMatch(/font-src 'self' data:(;|$)/);
    expect(csp).toMatch(/style-src 'self' 'unsafe-inline'(;|$)/);
    expect(csp).not.toContain("fontshare");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
  });
  it("BUG-57-1: without a Turnstile site key, Cloudflare is not allowed anywhere and there is no frame-src", () => {
    for (const key of [undefined, "", "   "]) {
      const csp = contentSecurityPolicy({ NODE_ENV: "production", NEXT_PUBLIC_TURNSTILE_SITE_KEY: key });
      expect(csp).not.toContain("challenges.cloudflare.com");
      expect(csp).not.toContain("frame-src");
    }
  });
  it("BUG-57-1: with a Turnstile site key, script-src and frame-src allow challenges.cloudflare.com (and nothing else changes)", () => {
    const csp = contentSecurityPolicy({ NODE_ENV: "production", NEXT_PUBLIC_TURNSTILE_SITE_KEY: "0x4AAAAAAAtest" });
    expect(csp).toMatch(/script-src 'self' 'unsafe-inline' https:\/\/challenges\.cloudflare\.com(;|$)/);
    expect(csp).toMatch(/frame-src 'self' https:\/\/challenges\.cloudflare\.com(;|$)/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp.match(/challenges\.cloudflare\.com/g)).toHaveLength(2);
  });
  it("X-Frame-Options DENY and next.config wires the headers for every path", () => {
    expect(securityHeaders({ NODE_ENV: "production" })).toContainEqual({ key: "X-Frame-Options", value: "DENY" });
    const cfg = readFileSync("next.config.ts", "utf8");
    expect(cfg).toContain("securityHeaders(");
    expect(cfg).toMatch(/source: "\/:path\*"/);
  });
});
