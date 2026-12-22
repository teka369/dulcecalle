export const ADMIN_PUBLIC = new Set(["/login", "/register", "/offline", "/acceso-tienda"]);

/** Exact public paths, plus the registration follow-up screens. */
export function isPublicAdminPath(pathname: string): boolean {
  if (ADMIN_PUBLIC.has(pathname) || pathname === "/admin" || pathname.startsWith("/admin/")) return true;
  return pathname.startsWith("/register/") || pathname.startsWith("/catalogo/");
}

export function isCustomerPath(pathname: string): boolean {
  return pathname === "/cliente" || pathname.startsWith("/cliente/");
}

export type AuthGateDecision =
  | { kind: "allow" }
  | { kind: "redirect"; to: "/login" | "/cliente/login" };

/**
 * Local-only. Does not fetch. NetworkError is not a logout signal.
 * Admin and customer sessions stay on separate storage keys.
 */
export function decideAuthGate(input: {
  pathname: string;
  adminAuthenticated: boolean;
  adminBusinessId: string | null;
  customerAuthenticated: boolean;
}): AuthGateDecision {
  if (isCustomerPath(input.pathname)) {
    if (input.pathname === "/cliente/login") return { kind: "allow" };
    if (!input.customerAuthenticated) {
      return { kind: "redirect", to: "/cliente/login" };
    }
    return { kind: "allow" };
  }
  if (isPublicAdminPath(input.pathname)) return { kind: "allow" };
  if (!input.adminAuthenticated || !input.adminBusinessId) {
    return { kind: "redirect", to: "/login" };
  }
  return { kind: "allow" };
}
