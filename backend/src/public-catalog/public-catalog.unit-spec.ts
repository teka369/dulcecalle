import { PrismaService } from "../prisma/prisma.service";
import { PublicCatalogService } from "./public-catalog.service";

describe("PublicCatalogService suspension boundary", () => {
  it("does not disclose a public catalog while its business is suspended", async () => {
    const productFindMany = jest.fn();
    const findUnique = jest.fn().mockResolvedValue({
      id: "suspended-business",
      name: "Tienda suspendida",
      displayName: null,
      logoUrl: null,
      mode: "fashion",
      themePalette: "neutral",
      timezone: "America/Bogota",
      publicCatalogEnabled: true,
      suspendedAt: new Date("2026-12-21T00:00:00.000Z"),
    });
    const prisma = {
      business: { findUnique },
      product: { findMany: productFindMany },
    } as unknown as PrismaService;

    const service = new PublicCatalogService(prisma);
    await expect(service.getPublicCatalog("public-token")).rejects.toMatchObject({
      code: "LINK_REVOKED",
    });
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({ suspendedAt: true }),
    }));
    expect(productFindMany).not.toHaveBeenCalled();
  });
});
