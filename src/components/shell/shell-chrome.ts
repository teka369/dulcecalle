import type { BusinessMode } from "@/domain/mode/policy";

/** Routes that own the bottom of the screen (forms, auth, portal). */
export function shellHidesChrome(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname === "/acceso-tienda" ||
    pathname.startsWith("/catalogo/") ||
    pathname === "/register" ||
    pathname.startsWith("/register/") ||
    pathname === "/cliente" ||
    pathname.startsWith("/cliente/") ||
    pathname.startsWith("/ventas/nueva") ||
    pathname.startsWith("/ventas/cobrar") ||
    /^\/ventas\/[^/]+\/devolver$/.test(pathname) ||
    pathname === "/clientes/nuevo" ||
    /^\/clientes\/[^/]+\/abono$/.test(pathname) ||
    /^\/clientes\/[^/]+\/deuda-inicial$/.test(pathname) ||
    pathname === "/inventario/nuevo" ||
    pathname === "/inventario/proveedores/nuevo" ||
    /^\/inventario\/[^/]+\/(surtir|me-lo-comi|ajuste|regalo|perdido)$/.test(pathname) ||
    pathname.startsWith("/mas/gastos/nuevo") ||
    pathname.startsWith("/mas/caja/aporte") ||
    pathname.startsWith("/mas/caja/retiro") ||
    pathname.startsWith("/mas/caja/cerrar")
  );
}

export function shellHidesFab(pathname: string): boolean {
  return pathname.startsWith("/mas/datos");
}

/**
 * Width of the content column inside the (full-bleed) shell: hero and Sheet go edge to edge,
 * the content stays in a column. focus 512px, detail 768px (md+), wide 1152px (xl+).
 */
export type ShellWidth = "focus" | "detail" | "wide";

/** Literal classes so Tailwind generates them; --col-w feeds the hero arcs origin. */
export const SHELL_COLUMN: Record<ShellWidth, string> = {
  focus: "max-w-lg [--col-w:32rem]",
  detail: "max-w-lg md:max-w-3xl [--col-w:32rem] md:[--col-w:48rem]",
  wide: "max-w-lg md:max-w-3xl xl:max-w-6xl [--col-w:32rem] md:[--col-w:48rem] xl:[--col-w:72rem]",
};

export function shellWidth(pathname: string, mode: BusinessMode): ShellWidth {
  if (pathname.startsWith("/catalogo/")) return "wide";
  if (pathname === "/ventas/nueva") return "wide";
  if (pathname === "/mas/estados-whatsapp") return mode === "fashion" ? "wide" : "focus";
  if (shellHidesChrome(pathname)) return "focus"; // forms, auth, portal, cobrar, devolver, abono…
  if (["/", "/apartados", "/ingresos", "/mas/estadisticas"].includes(pathname)) return "wide";
  if (pathname === "/inventario") return mode === "fashion" ? "wide" : "detail";
  if (["/ventas", "/clientes", "/mas/caja", "/mas/gastos", "/mas/caja/gestionar", "/admin/registros"].includes(pathname)) return "detail";
  if (/^\/(inventario|clientes|ventas)\/[^/]+$/.test(pathname) || /^\/(inventario\/proveedores|mas\/caja\/gestionar)\/[^/]+$/.test(pathname)) return "detail";
  return "focus"; // /mas, apariencia, negocio, datos, impuestos, portal, sincronizacion, offline…
}
