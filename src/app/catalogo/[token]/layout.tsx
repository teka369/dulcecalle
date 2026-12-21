import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Catálogo",
  description: "Catálogo de productos disponibles",
  robots: { index: false, follow: false },
  icons: {
    icon: [{ url: "/brand/catalogo-neutro.svg", type: "image/svg+xml" }],
  },
};

export default function PublicCatalogLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
