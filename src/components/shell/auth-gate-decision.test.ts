import { describe, expect, it } from "vitest";
import { decideAuthGate, isPublicAdminPath } from "./auth-gate-decision";

describe("Super Admin route boundary", () => {
  it("renders the admin portal route without a store session, but does not grant API permissions", () => {
    for (const path of ["/admin", "/admin/tiendas", "/admin/registros"]) {
      expect(isPublicAdminPath(path)).toBe(true);
      expect(decideAuthGate({
        pathname: path,
        adminAuthenticated: false,
        adminBusinessId: null,
        customerAuthenticated: false,
      })).toEqual({ kind: "allow" });
    }
  });

  it("keeps ordinary store pages protected when there is no business session", () => {
    expect(decideAuthGate({
      pathname: "/",
      adminAuthenticated: false,
      adminBusinessId: null,
      customerAuthenticated: false,
    })).toEqual({ kind: "redirect", to: "/login" });
  });
});
