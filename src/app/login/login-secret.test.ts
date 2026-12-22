import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("/login hidden Super Admin logo shortcut", () => {
  it("opens the Super Admin portal after seven deliberate taps", () => {
    const page = readFileSync("src/app/login/page.tsx", "utf8");
    expect(page).toContain("onLogoTap");
    expect(page).toContain("now - at <= 3000");
    expect(page).toContain("taps.length === 7");
    expect(page).toContain('router.push("/admin")');
    expect(page).toContain("StoreLoginForm");
  });
});
