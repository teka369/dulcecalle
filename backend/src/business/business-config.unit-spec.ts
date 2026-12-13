import { canonicalLogoDeliveryUrl, isLogoDeliveryUrl, logoPublicId, parseImagePublicId, parseLogoPublicId } from "../catalog/media.service";
import { ERROR_CODES, HTTP_FOR_CODE } from "../shared/errors";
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

describe("BUG-3 canonicalLogoDeliveryUrl (raw path checked, canonical URL stored)", () => {
  const CLOUD = "demo-cloud";
  const A = "11111111-1111-4111-8111-111111111111";
  const R = "33333333-3333-4333-8333-333333333333";
  const own = `dulcecalle/${A}/branding/logo/${R}`;
  const base = `https://res.cloudinary.com/${CLOUD}/image/upload`;
  const canon = (u: string) => canonicalLogoDeliveryUrl(u, CLOUD, own);

  it("returns the URL unchanged when it is already canonical", () => {
    expect(canon(`${base}/v1699999999/${own}.png`)).toBe(`${base}/v1699999999/${own}.png`);
    expect(canon(`${base}/${own}`)).toBe(`${base}/${own}`);
  });
  it("rejects ../ even when it would normalize to our own asset", () => {
    expect(new URL(`${base}/v1/x/../${own}.png`).href).toBe(`${base}/v1/${own}.png`);
    expect(canon(`${base}/v1/x/../${own}.png`)).toBeNull();
    expect(canon(`${base}/x/../v1/${own}.png`)).toBeNull();
  });
  it("rejects %2e in any case and mixed forms", () => {
    expect(canon(`${base}/v1/x/%2e%2e/${own}.png`)).toBeNull();
    expect(canon(`${base}/v1/x/%2E%2E/${own}.png`)).toBeNull();
    expect(canon(`${base}/v1/x/.%2e/${own}.png`)).toBeNull();
    expect(canon(`${base}/v1/%2e/${own}.png`)).toBeNull();
  });
  it("rejects backslashes and any input whose parsed href differs", () => {
    expect(canon(`${base}/v1/x\\..\\${own}.png`)).toBeNull();
    expect(canon(`${base}\\v1\\${own}.png`)).toBeNull();
    expect(canon(`${base}/v1/./${own}.png`)).toBeNull();
    expect(canon(`https://RES.cloudinary.com/${CLOUD}/image/upload/v1/${own}.png`)).toBeNull();
    expect(canon(`https://res.cloudinary.com:443/${CLOUD}/image/upload/v1/${own}.png`)).toBeNull();
    expect(isLogoDeliveryUrl(`${base}/v1/x/../${own}.png`, CLOUD, own)).toBe(false);
  });
});

describe("OBS-3 timezone is read-only after creation", () => {
  it("has its own 400 code", () => {
    expect(ERROR_CODES.TIMEZONE_READ_ONLY).toBe("TIMEZONE_READ_ONLY");
    expect(HTTP_FOR_CODE.TIMEZONE_READ_ONLY).toBe(400);
  });
});
