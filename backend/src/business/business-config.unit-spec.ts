import { logoPublicId, parseImagePublicId, parseLogoPublicId } from "../catalog/media.service";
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
