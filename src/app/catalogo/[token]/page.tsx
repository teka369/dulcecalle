"use client";

import { useParams } from "next/navigation";
import { PublicCatalog } from "@/components/fashion/public/PublicCatalog";

export default function PublicCatalogPage() {
  const params = useParams<{ token?: string }>();
  const token = typeof params?.token === "string" ? params.token : "";
  return <PublicCatalog token={token} />;
}
