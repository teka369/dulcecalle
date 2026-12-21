import { expect, test } from "@playwright/test";
import { C0, CSESS, P1, installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/** B3 QA answers: transferencias recibidas in the caja summary (1), Transferencia offered for gastos/compras/abonos (2), mode-only /apartados and /ingresos (5). */
test("caja summary: «Efectivo esperado (solo efectivo)» and informational «Transferencias recibidas» that leaves the expected cash alone", async ({ context, page }) => {
  const fake = await installFakeApi(context);
  await warmUp(page);
  const today = new Date().toLocaleDateString("en-CA");
  fake.cash.sessions.set("open", { id: CSESS, localDate: today, openedAt: new Date().toISOString(), openingFloat: 10_000, closedAt: null, countedEfectivo: null, difference: null });
  const move = (id: string, method: string, amount: number, direction = "in") => ({ id, amount, direction, method, kind: "sale", refType: "sale", refId: null, note: null, occurredOn: today, createdAt: new Date().toISOString() });
  fake.cash.moves.set("00000000-0000-4000-8000-000000000801", move("00000000-0000-4000-8000-000000000801", "Efectivo", 3000));
  fake.cash.moves.set("00000000-0000-4000-8000-000000000802", move("00000000-0000-4000-8000-000000000802", "Nequi", 2000));
  fake.cash.moves.set("00000000-0000-4000-8000-000000000803", move("00000000-0000-4000-8000-000000000803", "Transferencia", 5000));
  fake.cash.moves.set("00000000-0000-4000-8000-000000000804", move("00000000-0000-4000-8000-000000000804", "Transferencia", 1000, "out"));
  await page.goto("/mas/caja");
  await expect(page.getByText("Efectivo esperado (solo efectivo)")).toBeVisible({ timeout: 15_000 });
  const info = page.getByTestId("caja-transferencias");
  await expect(info).toContainText("Transferencias recibidas");
  await expect(info).toContainText("$ 4.000");
  await expect(info).toContainText("no entran al efectivo esperado");
  await expect(page.getByText("$ 13.000").first()).toBeVisible();
  await expect(page.locator("main")).toContainText("Nequi $ 2.000 · Total $ 15.000");
});

test("Transferencia is offered for gastos, compras and abonos; aportes and retiros stay Efectivo/Nequi", async ({ context, page }) => {
  await installFakeApi(context);
  await warmUp(page);
  const transfer = page.getByRole("radio", { name: "Transferencia" });
  await page.goto("/mas/gastos/nuevo");
  await expect(transfer).toBeVisible({ timeout: 15_000 });
  await page.goto(`/inventario/${P1}/surtir`);
  await expect(transfer).toBeVisible({ timeout: 15_000 });
  await page.goto(`/clientes/${C0}/abono`);
  await expect(transfer).toBeVisible({ timeout: 15_000 });
  for (const path of ["/mas/caja/aporte", "/mas/caja/retiro"]) {
    await page.goto(path);
    await expect(page.getByRole("radio", { name: "Nequi" })).toBeVisible({ timeout: 15_000 });
    await expect(transfer).toHaveCount(0);
  }
});

for (const mode of ["candy", "fashion", "ledger"] as const) {
  test(`${mode}: /apartados only in fashion, /ingresos only in ledger; otherwise the honest notice`, async ({ context, page }) => {
    await installFakeApi(context, { mode });
    await warmUp(page);
    await page.goto("/mas");
    if (mode !== "candy") await expect(page.getByRole("navigation", { name: "Navegación principal" })).toHaveAttribute("data-mode", mode, { timeout: 15_000 });
    await page.goto("/apartados");
    // B5: fashion now has the real panel (empty here: the fake API has no apartados).
    if (mode === "fashion") await expect(page.getByTestId("layaways-empty")).toBeVisible({ timeout: 15_000 });
    else await expect(page.getByTestId("mode-unavailable")).toHaveAttribute("data-feature", "apartados", { timeout: 15_000 });
    await page.goto("/ingresos");
    // B7: ledger now has the real libreta (empty here: the fake API has no entries).
    if (mode === "ledger") await expect(page.getByTestId("ingresos-empty")).toBeVisible({ timeout: 15_000 });
    else await expect(page.getByTestId("mode-unavailable")).toHaveAttribute("data-feature", "ingresos", { timeout: 15_000 });
  });
}
