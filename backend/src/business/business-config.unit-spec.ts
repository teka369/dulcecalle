import { isLogoDeliveryUrl, logoPublicId, parseImagePublicId, parseLogoPublicId } from "../catalog/media.service";
import { isIanaTimezone } from "./business-config.service";
import { HealthController } from "../health/health.controller";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const RID = "33333333-3333-4333-8333-333333333333";

describe("B1 logo public_id", () => {
  it("lives in the business' technical Cloudinary folder under branding/logo", () => {
    expect(logoPublicId(BIZ, RID)).toBe(`dulcecalle/${BIZ}/branding/logo/${RID}`);
    expect(parseLogoPublicId(logoPublicId(BIZ, RID))).toEqual({ businessId: BIZ, requestId: RID });
  });

  it("never parses as a product image and vice versa", () => {
    expect(parseImagePublicId(logoPublicId(BIZ, RID))).toBeNull();
    expect(parseLogoPublicId(`dulcecalle/${BIZ}/products/${OTHER}/${RID}`)).toBeNull();
  });

  it("rejects malformed or traversal ids", () => {
    for (const bad of [
      "",
      `dulcecalle/${BIZ}/branding/logo/`,
      `dulcecalle/not-a-uuid/branding/logo/${RID}`,
      `../dulcecalle/${BIZ}/branding/logo/${RID}`,
      `dulcecalle/${BIZ}/branding/logo/${RID}/extra`,
      `other/${BIZ}/branding/logo/${RID}`,
    ]) {
      expect(parseLogoPublicId(bad)).toBeNull();
    }
  });
});

describe("B1 GET /v1/health/live", () => {
  it("answers without touching prisma", () => {
    const prisma = { $queryRaw: jest.fn(() => { throw new Error("db must not be used"); }) };
    const ctrl = new HealthController(prisma as never);
    expect(ctrl.live()).toEqual({ status: "ok" });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});

describe("OBS-2 isLogoDeliveryUrl (parsed, never substring)", () => {
  const CLOUD = "demo-cloud";
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-222222222222";
  const R = "33333333-3333-4333-8333-333333333333";
  const own = `dulcecalle/${A}/branding/logo/${R}`;
  const other = `dulcecalle/${B}/branding/logo/${R}`;
  const base = `https://res.cloudinary.com/${CLOUD}/image/upload`;
  const ok = (u: string, id = own) => isLogoDeliveryUrl(u, CLOUD, id);

  it("accepts the exact delivery URL (with/without version and extension)", () => {
    expect(ok(`${base}/v1699999999/${own}.png`)).toBe(true);
    expect(ok(`${base}/${own}`)).toBe(true);
    expect(ok(`${base}/v1/${own}.JPG`)).toBe(true);
    expect(ok(`${base}/v2/${own}.webp`)).toBe(true);
  });
  it("rejects the public_id placed in the query string or fragment", () => {
    expect(ok(`${base}/v1/x.png?${own}`)).toBe(false);
    expect(ok(`${base}/v1/${own}.png?a=1`)).toBe(false);
    expect(ok(`${base}/v1/${own}.png?`)).toBe(false);
    expect(ok(`${base}/v1/${own}.png#x`)).toBe(false);
    expect(ok(`${base}/v1/x.png#${own}`)).toBe(false);
  });
  it("rejects another business' asset (even with our id in the query)", () => {
    expect(ok(`${base}/v1/${other}.png`)).toBe(false);
    expect(ok(`${base}/v1/${other}.png?${own}`)).toBe(false);
    expect(ok(`${base}/v1/${other}/${own}.png`)).toBe(false);
    expect(ok(`${base}/v1/${own}/extra.png`)).toBe(false);
    expect(ok(`${base}/v1/prefix-${own}.png`)).toBe(false);
  });
  it("rejects host, protocol, credentials, port and cloud_name mismatches", () => {
    expect(ok(`https://evil.example/${CLOUD}/image/upload/v1/${own}.png`)).toBe(false);
    expect(ok(`https://res.cloudinary.com.evil.example/${CLOUD}/image/upload/v1/${own}.png`)).toBe(false);
    expect(ok(`https://evil.example/res.cloudinary.com/${CLOUD}/image/upload/v1/${own}.png`)).toBe(false);
    expect(ok(`https://user:pw@res.cloudinary.com/${CLOUD}/image/upload/v1/${own}.png`)).toBe(false);
    expect(ok(`https://res.cloudinary.com:8443/${CLOUD}/image/upload/v1/${own}.png`)).toBe(false);
    expect(ok(`http://res.cloudinary.com/${CLOUD}/image/upload/v1/${own}.png`)).toBe(false);
    expect(ok(`https://res.cloudinary.com/other-cloud/image/upload/v1/${own}.png`)).toBe(false);
    expect(ok(`https://res.cloudinary.com/${CLOUD}-x/image/upload/v1/${own}.png`)).toBe(false);
  });
  it("rejects transformations, other resource types, odd extensions and junk", () => {
    expect(ok(`${base}/w_100/v1/${own}.png`)).toBe(false);
    expect(ok(`https://res.cloudinary.com/${CLOUD}/raw/upload/v1/${own}.png`)).toBe(false);
    expect(ok(`${base}/v1/${own}.svg`)).toBe(false);
    expect(ok(`${base}/v1/${own}.png.exe`)).toBe(false);
    expect(ok(`${base}/v1/${own}.`)).toBe(false);
    expect(ok("not a url")).toBe(false);
    expect(ok("")).toBe(false);
  });
});

describe("OBS-3 timezone validation", () => {
  it("accepts IANA names and rejects offsets and junk", () => {
    for (const tz of ["America/Bogota", "America/Mexico_City", "America/Argentina/Buenos_Aires", "UTC"]) {
      expect(isIanaTimezone(tz)).toBe(true);
    }
    for (const tz of ["", "UTC+5", "Mars/Olympus", "bogota", "../etc", "America/Bogota; DROP"]) {
      expect(isIanaTimezone(tz)).toBe(false);
    }
  });
});
