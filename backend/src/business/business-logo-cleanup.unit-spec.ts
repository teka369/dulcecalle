import { Logger } from "@nestjs/common";
import { MediaService } from "../catalog/media.service";
import { BusinessConfigService } from "./business-config.service";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const R1 = "33333333-3333-4333-8333-333333333333";
const R2 = "44444444-4444-4444-8444-444444444444";
const OLD = `dulcecalle/${BIZ}/branding/logo/${R1}`;
const NEW = `dulcecalle/${BIZ}/branding/logo/${R2}`;
const ENV = ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"] as const;

function okFetch() {
  return jest.fn(async () => new Response(JSON.stringify({ result: "ok" }), { status: 200 }));
}

describe("B1.1 destroyReplacedLogo (best-effort)", () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of ENV) saved[k] = process.env[k];
    process.env.CLOUDINARY_CLOUD_NAME = "c";
    process.env.CLOUDINARY_API_KEY = "k";
    process.env.CLOUDINARY_API_SECRET = "s";
    jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    for (const k of ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    jest.restoreAllMocks();
  });

  it("deletes an old logo inside the business logo folder", async () => {
    const f = okFetch();
    const svc = new MediaService({} as never, f as never);
    await expect(svc.destroyReplacedLogo(BIZ, OLD)).resolves.toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, { body: URLSearchParams }];
    expect(url).toBe("https://api.cloudinary.com/v1_1/c/image/destroy");
    expect(init.body.get("public_id")).toBe(OLD);
  });

  it("skips ids outside the folder (other business, product image, traversal, null)", async () => {
    const f = okFetch();
    const svc = new MediaService({} as never, f as never);
    for (const id of [
      `dulcecalle/${OTHER}/branding/logo/${R1}`,
      `dulcecalle/${BIZ}/products/${R1}/${R2}`,
      `../dulcecalle/${BIZ}/branding/logo/${R1}`,
      "",
      null,
      undefined,
    ]) {
      await expect(svc.destroyReplacedLogo(BIZ, id)).resolves.toBe(false);
    }
    expect(f).not.toHaveBeenCalled();
  });

  it("never throws when Cloudinary fails (transport error, 500, bad body)", async () => {
    for (const f of [
      jest.fn(async () => { throw new Error("boom"); }),
      jest.fn(async () => new Response("x", { status: 500 })),
      jest.fn(async () => new Response("not json", { status: 200 })),
    ]) {
      const svc = new MediaService({} as never, f as never);
      await expect(svc.destroyReplacedLogo(BIZ, OLD)).resolves.toBe(false);
      expect(f).toHaveBeenCalled();
    }
  });

  it("is skipped when Cloudinary is not configured", async () => {
    for (const k of ENV) delete process.env[k];
    const f = okFetch();
    const svc = new MediaService({} as never, f as never);
    await expect(svc.destroyReplacedLogo(BIZ, OLD)).resolves.toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("B1.1 BusinessConfigService runs cleanup only after the update commits", () => {
  const ctx = { userId: "u", businessId: BIZ, role: "owner" as const, timezone: "America/Bogota" };
  const row = (logoPublicId: string | null) => ({
    id: BIZ, name: "T", displayName: null, mode: "candy", timezone: "America/Bogota",
    logoUrl: logoPublicId ? "https://res.cloudinary.com/c/image/upload/" + logoPublicId : null,
    logoPublicId, contactPhone: null, docPrefix: "DC", modesConfig: {}, configuredAt: new Date(), createdAt: new Date(),
  });

  function build(before: string | null, updateImpl?: () => Promise<unknown>) {
    const order: string[] = [];
    const prisma = {
      business: {
        findUnique: jest.fn(async () => row(before)),
        update: jest.fn(async (args: { data: { logoPublicId?: string | null } }) => {
          order.push("update");
          if (updateImpl) return updateImpl();
          return row(args.data.logoPublicId ?? null);
        }),
      },
    };
    const media = {
      assertBusinessLogo: jest.fn((_c: unknown, i: { publicId: string; secureUrl: string }) => i),
      destroyReplacedLogo: jest.fn(async () => { order.push("destroy"); return true; }),
    };
    const svc = new BusinessConfigService(prisma as never, media as never);
    return { svc, media, order, prisma };
  }
  const dto = { requestId: R2, publicId: NEW, secureUrl: "https://res.cloudinary.com/c/image/upload/" + NEW };

  it("replace: update first, then destroys the OLD id", async () => {
    const { svc, media, order } = build(OLD);
    const res = await svc.setLogo(ctx, dto);
    expect(res.logoPublicId).toBe(NEW);
    expect(order).toEqual(["update", "destroy"]);
    expect(media.destroyReplacedLogo).toHaveBeenCalledWith(BIZ, OLD);
  });

  it("first logo or same id: nothing to delete", async () => {
    const a = build(null);
    await a.svc.setLogo(ctx, dto);
    expect(a.media.destroyReplacedLogo).not.toHaveBeenCalled();
    const b = build(NEW);
    await b.svc.setLogo(ctx, dto);
    expect(b.media.destroyReplacedLogo).not.toHaveBeenCalled();
  });

  it("remove: update first, then destroys the removed id", async () => {
    const { svc, media, order } = build(OLD);
    await svc.clearLogo(ctx);
    expect(order).toEqual(["update", "destroy"]);
    expect(media.destroyReplacedLogo).toHaveBeenCalledWith(BIZ, OLD);
  });

  it("a failed update never deletes the old asset", async () => {
    const { svc, media } = build(OLD, async () => { throw new Error("db down"); });
    await expect(svc.setLogo(ctx, dto)).rejects.toThrow("db down");
    await expect(svc.clearLogo(ctx)).rejects.toThrow("db down");
    expect(media.destroyReplacedLogo).not.toHaveBeenCalled();
  });
});
