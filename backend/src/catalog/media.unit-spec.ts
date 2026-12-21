import { createHash } from "node:crypto";
import {
  MAX_IMAGES_PER_PRODUCT,
  MediaService,
  canonicalProductImageUrl,
  deliveryUrl,
  imagePublicId,
  parseImagePublicId,
  readCloudinaryConfig,
  signUploadParams,
} from "./media.service";

describe("media pure helpers", () => {
  it("signs exactly timestamp+public_id per Cloudinary docs", () => {
    const secret = "abcd";
    const params = { public_id: "sample_image", timestamp: 1315060510 };
    const expected = createHash("sha1")
      .update("public_id=sample_image&timestamp=1315060510" + secret)
      .digest("hex");
    expect(signUploadParams(params, secret)).toBe(expected);
  });

  it("signs timestamp-only payloads", () => {
    const secret = "abcd";
    const expected = createHash("sha1")
      .update("timestamp=1315060510" + secret)
      .digest("hex");
    expect(signUploadParams({ timestamp: 1315060510 }, secret)).toBe(expected);
  });

  it("sorts signed params alphabetically", () => {
    const a = signUploadParams(
      { timestamp: 1, public_id: "x", eager: "w_1" },
      "s",
    );
    const b = signUploadParams(
      { eager: "w_1", public_id: "x", timestamp: 1 },
      "s",
    );
    expect(a).toBe(b);
  });

  it("builds deterministic tenant-scoped public ids", () => {
    const biz = "11111111-1111-4111-8111-111111111111";
    const prod = "22222222-2222-4222-8222-222222222222";
    const req = "33333333-3333-4333-8333-333333333333";
    const publicId = imagePublicId(biz, prod, req);
    expect(publicId).toBe(`dulcecalle/${biz}/products/${prod}/${req}`);
    expect(parseImagePublicId(publicId)).toEqual({
      businessId: biz,
      productId: prod,
      requestId: req,
    });
  });

  it("rejects foreign or malformed public ids", () => {
    expect(parseImagePublicId("other/biz/products/x/y")).toBeNull();
    expect(parseImagePublicId("dulcecalle/not-a-uuid/products/x/y")).toBeNull();
    expect(parseImagePublicId("dulcecalle/a/b")).toBeNull();
    expect(parseImagePublicId("")).toBeNull();
  });

  it("builds delivery URLs with a single transformation", () => {
    expect(deliveryUrl("demo", "dulcecalle/x", "jpg", "w_160,h_160,c_fill")).toBe(
      "https://res.cloudinary.com/demo/image/upload/w_160,h_160,c_fill/dulcecalle/x.jpg",
    );
    expect(deliveryUrl("demo", "dulcecalle/x", null)).toBe(
      "https://res.cloudinary.com/demo/image/upload/dulcecalle/x",
    );
    expect(deliveryUrl("demo", "dulcecalle/x", "jpg")).toBe(
      "https://res.cloudinary.com/demo/image/upload/dulcecalle/x.jpg",
    );
  });

  it("requires all three server env vars, exposes nothing", () => {
    expect(
      readCloudinaryConfig({} as NodeJS.ProcessEnv),
    ).toBeNull();
    expect(
      readCloudinaryConfig({
        CLOUDINARY_CLOUD_NAME: "c",
        CLOUDINARY_API_KEY: "k",
      } as NodeJS.ProcessEnv),
    ).toBeNull();
    expect(
      readCloudinaryConfig({
        CLOUDINARY_CLOUD_NAME: "c",
        CLOUDINARY_API_KEY: "k",
        CLOUDINARY_API_SECRET: "s",
      } as NodeJS.ProcessEnv),
    ).toEqual({ cloudName: "c", apiKey: "k", apiSecret: "s" });
  });
});

const BIZ = "11111111-1111-4111-8111-111111111111";
const PROD = "22222222-2222-4222-8222-222222222222";
const REQ = "33333333-3333-4333-8333-333333333333";
const IMG = "44444444-4444-4333-8333-444444444444";

function ctx() {
  return { businessId: BIZ, userId: "u", role: "owner", timezone: "America/Bogota" } as never;
}

function env() {
  process.env.CLOUDINARY_CLOUD_NAME = "demo";
  process.env.CLOUDINARY_API_KEY = "key";
  process.env.CLOUDINARY_API_SECRET = "secret";
}

function destroyFetch(result: unknown, status = 200) {
  return (async () =>
    new Response(JSON.stringify(result), { status })) as typeof fetch;
}

describe("media removeImage lifecycle", () => {
  const OLD_ENV = { ...process.env };
  afterEach(() => {
    process.env = { ...OLD_ENV };
  });

  function serviceWith(
    product: unknown,
    image: unknown,
    fetchImpl: typeof fetch,
    txStubs: { deleted: string[]; promoted: string[] } = { deleted: [], promoted: [] },
  ) {
    const prisma = {
      product: { findFirst: async () => product },
      productImage: {
        findFirst: async () => image,
        delete: async () => ({}),
        update: async () => ({}),
      },
      $transaction: async (fn: (tx: never) => Promise<unknown>) => {
        const tx = {
          productImage: {
            delete: async (args: { where: { id: string } }) => {
              txStubs.deleted.push(args.where.id);
              return {};
            },
            findFirst: async () => null,
            update: async (args: { where: { id: string } }) => {
              txStubs.promoted.push(args.where.id);
              return {};
            },
          },
        };
        return fn(tx as never);
      },
    };
    return { service: new MediaService(prisma as never, fetchImpl), txStubs };
  }

  const imageRow = {
    id: IMG,
    productId: PROD,
    publicId: imagePublicId(BIZ, PROD, REQ),
    secureUrl: "https://res.cloudinary.com/demo/image/upload/v1/x.jpg",
    isPrimary: false,
  };

  it("deletes the row on Cloudinary ok", async () => {
    env();
    const { service, txStubs } = serviceWith(
      { id: PROD },
      imageRow,
      destroyFetch({ result: "ok" }),
    );
    const res = await service.removeImage(ctx(), PROD, IMG);
    expect(res).toEqual({ deleted: true, id: IMG });
    expect(txStubs.deleted).toEqual([IMG]);
  });

  it("converges when Cloudinary says not found (already gone)", async () => {
    env();
    const { service, txStubs } = serviceWith(
      { id: PROD },
      imageRow,
      destroyFetch({ result: "not found" }),
    );
    const res = await service.removeImage(ctx(), PROD, IMG);
    expect(res.deleted).toBe(true);
    expect(txStubs.deleted).toEqual([IMG]);
  });

  it("keeps the row when Cloudinary reports an error result", async () => {
    env();
    const { service, txStubs } = serviceWith(
      { id: PROD },
      imageRow,
      destroyFetch({ result: "error", error: { message: "boom" } }),
    );
    await expect(service.removeImage(ctx(), PROD, IMG)).rejects.toThrow(
      "No se pudo eliminar",
    );
    expect(txStubs.deleted).toEqual([]);
  });

  it("keeps the row on Cloudinary HTTP 500", async () => {
    env();
    const { service, txStubs } = serviceWith(
      { id: PROD },
      imageRow,
      destroyFetch({ error: "x" }, 500),
    );
    await expect(service.removeImage(ctx(), PROD, IMG)).rejects.toThrow(
      "No se pudo eliminar",
    );
    expect(txStubs.deleted).toEqual([]);
  });

  it("rejects cross-tenant deletes (product of another business)", async () => {
    env();
    const { service } = serviceWith(null, null, destroyFetch({ result: "ok" }));
    await expect(service.removeImage(ctx(), PROD, IMG)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("rejects images that do not belong to the product", async () => {
    env();
    const prisma = {
      product: { findFirst: async () => ({ id: PROD }) },
      productImage: { findFirst: async () => null },
      $transaction: async () => ({}),
    };
    const service = new MediaService(prisma as never, destroyFetch({ result: "ok" }));
    await expect(service.removeImage(ctx(), PROD, IMG)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("product photos: Cloudinary not configured is a clean 503 (same as the logo)", () => {
  const OLD_ENV = { ...process.env };
  afterEach(() => {
    process.env = { ...OLD_ENV };
  });
  function unconfigured() {
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_API_KEY;
    delete process.env.CLOUDINARY_API_SECRET;
  }
  const prisma = {
    product: { findFirst: async () => ({ id: PROD }) },
    productImage: { findFirst: async () => ({ id: IMG, publicId: "x", isPrimary: false }), findUnique: async () => null },
  };
  const svc = () => new MediaService(prisma as never, destroyFetch({ result: "ok" }));

  it("signUpload → 503 MEDIA_NOT_CONFIGURED (never 500 INTERNAL)", async () => {
    unconfigured();
    await expect(svc().signUpload(ctx(), PROD, REQ)).rejects.toMatchObject({ code: "MEDIA_NOT_CONFIGURED" });
  });
  it("registerImage and removeImage → 503 MEDIA_NOT_CONFIGURED", async () => {
    unconfigured();
    await expect(
      svc().registerImage(ctx(), PROD, { requestId: REQ, publicId: "x", secureUrl: "https://x" } as never),
    ).rejects.toMatchObject({ code: "MEDIA_NOT_CONFIGURED" });
    await expect(svc().removeImage(ctx(), PROD, IMG)).rejects.toMatchObject({ code: "MEDIA_NOT_CONFIGURED" });
  });
  it("the logo signature answers the very same code", () => {
    unconfigured();
    expect(() => svc().signLogoUpload(ctx(), REQ)).toThrow(expect.objectContaining({ code: "MEDIA_NOT_CONFIGURED" }));
  });
  it("a partially configured server (missing secret) is also unconfigured", async () => {
    unconfigured();
    process.env.CLOUDINARY_CLOUD_NAME = "demo";
    process.env.CLOUDINARY_API_KEY = "key";
    await expect(svc().signUpload(ctx(), PROD, REQ)).rejects.toMatchObject({ code: "MEDIA_NOT_CONFIGURED" });
  });
});

describe("product photos: registerImage validates the stored URL, format, size and count", () => {
  const OLD_ENV = { ...process.env };
  afterEach(() => {
    process.env = { ...OLD_ENV };
  });
  const publicId = imagePublicId(BIZ, PROD, REQ);
  const good = `https://res.cloudinary.com/demo/image/upload/v1700000000/${publicId}.jpg`;
  const OTHER_BIZ = "99999999-9999-4999-8999-999999999999";

  function service(count = 0) {
    const created: Array<Record<string, unknown>> = [];
    const prisma = {
      product: { findFirst: async () => ({ id: PROD }) },
      productImage: { findUnique: async () => null },
      $transaction: async (fn: (tx: never) => Promise<unknown>) =>
        fn({
          productImage: {
            count: async () => count,
            updateMany: async () => ({}),
            create: async (args: { data: Record<string, unknown> }) => {
              created.push(args.data);
              return { ...args.data, createdAt: new Date() };
            },
          },
        } as never),
    };
    return { svc: new MediaService(prisma as never, destroyFetch({ result: "ok" })), created };
  }
  const dto = (over: Record<string, unknown> = {}) =>
    ({ requestId: REQ, publicId, secureUrl: good, resourceType: "image", ...over }) as never;

  it("stores the canonical delivery URL", async () => {
    env();
    const { svc, created } = service();
    await svc.registerImage(ctx(), PROD, dto());
    expect(created[0]?.secureUrl).toBe(good);
  });

  it("rejects a URL that only mentions the public_id (query, other business asset, transformation, traversal, other cloud, http)", async () => {
    env();
    const { svc, created } = service();
    const bad = [
      `https://res.cloudinary.com/demo/image/upload/dulcecalle/${OTHER_BIZ}/products/${PROD}/x.jpg?${publicId}`,
      `https://res.cloudinary.com/demo/image/upload/dulcecalle/${OTHER_BIZ}/products/${PROD}/x.jpg#${publicId}`,
      `https://res.cloudinary.com/demo/image/upload/w_10/${publicId}.jpg`,
      `https://res.cloudinary.com/demo/image/upload/v1/../${publicId}.jpg`,
      `https://res.cloudinary.com/other/image/upload/v1/${publicId}.jpg`,
      `http://res.cloudinary.com/demo/image/upload/v1/${publicId}.jpg`,
      `https://res.cloudinary.com.evil.com/demo/image/upload/v1/${publicId}.jpg`,
      `https://res.cloudinary.com/demo/image/upload/v1/${publicId}.svg`,
    ];
    for (const secureUrl of bad) {
      await expect(svc.registerImage(ctx(), PROD, dto({ secureUrl }))).rejects.toMatchObject({ code: "VALIDATION" });
    }
    expect(created).toEqual([]);
  });

  it("canonicalProductImageUrl accepts with/without version and extension", () => {
    expect(canonicalProductImageUrl(`https://res.cloudinary.com/demo/image/upload/${publicId}`, "demo", publicId)).not.toBeNull();
    expect(canonicalProductImageUrl(good, "demo", publicId)).toBe(good);
    expect(canonicalProductImageUrl(good, "demo", imagePublicId(BIZ, PROD, IMG))).toBeNull();
  });

  it("rejects a public_id of another business or product (cross-tenant)", async () => {
    env();
    const { svc } = service();
    const foreign = imagePublicId(OTHER_BIZ, PROD, REQ);
    await expect(
      svc.registerImage(ctx(), PROD, dto({ publicId: foreign, secureUrl: `https://res.cloudinary.com/demo/image/upload/v1/${foreign}.jpg` })),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("rejects non JPG/PNG/WebP formats and photos over 5 MB", async () => {
    env();
    const { svc } = service();
    await expect(svc.registerImage(ctx(), PROD, dto({ format: "svg" }))).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(svc.registerImage(ctx(), PROD, dto({ bytes: 5 * 1024 * 1024 + 1 }))).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(svc.registerImage(ctx(), PROD, dto({ format: "webp", bytes: 1000 }))).resolves.toBeDefined();
  });

  it("a product accepts at most 8 photos (server mirror of the client limit)", async () => {
    env();
    expect(MAX_IMAGES_PER_PRODUCT).toBe(8);
    await expect(service(7).svc.registerImage(ctx(), PROD, dto())).resolves.toBeDefined();
    await expect(service(8).svc.registerImage(ctx(), PROD, dto())).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
