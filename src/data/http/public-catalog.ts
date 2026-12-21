import { apiBaseUrl } from "@/data/backend";

export type PublicCatalogImage = {
  url: string;
  position: number;
  isPrimary: boolean;
};

export type PublicCatalogVariant = {
  size: string | null;
  color: string | null;
  available: number;
};

export type PublicCatalogProduct = {
  id: string;
  name: string;
  category: string;
  description: string | null;
  price: number;
  available: number;
  images: PublicCatalogImage[];
  variants: PublicCatalogVariant[];
};

export type PublicCatalogPayload = {
  business: {
    name: string;
    logoUrl: string | null;
    themePalette: string;
    timezone: string;
  };
  generatedAt: string;
  timezone: string;
  products: PublicCatalogProduct[];
};

export type PublicCatalogFetchResult =
  | { kind: "ok"; data: PublicCatalogPayload }
  | { kind: "disabled" }
  | { kind: "not_found" }
  | { kind: "error" };

/**
 * Unauthenticated read of the public catalog. Never sends credentials,
 * Authorization, or X-Business-Id, and never touches localStorage/session.
 */
export async function fetchPublicCatalog(token: string): Promise<PublicCatalogFetchResult> {
  const base = apiBaseUrl();
  if (!base || !token.trim()) return { kind: "not_found" };
  try {
    const res = await fetch(`${base}/public/catalog/${encodeURIComponent(token.trim())}`, {
      method: "GET",
      credentials: "omit",
      headers: { Accept: "application/json" },
    });
    if (res.status === 410) return { kind: "disabled" };
    if (res.status === 404) return { kind: "not_found" };
    if (!res.ok) return { kind: "error" };
    const data = (await res.json()) as PublicCatalogPayload;
    return { kind: "ok", data };
  } catch {
    return { kind: "error" };
  }
}
