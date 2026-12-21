/**
 * B3 — what each business mode shows. Pure; mirrors backend/src/shared/mode-policy.ts.
 * The server is the one that enforces it; the client only hides what is not offered.
 *
 * candy   (Dulcería): the current app, intact.
 * fashion (Ropa y calzado): Inicio / Inventario / Apartados / Más + circular Vender action; clientes, fiados and abonos in Más; no combos/preparar; no «Me lo comí».
 * ledger  (Registro de ingresos): Inicio / Ingresos / Estadísticas / Más; no caja, no inventario, no fiado.
 */
export type BusinessMode = "candy" | "fashion" | "ledger";
export type ModeFeature =
  | "credit"
  | "inventory"
  | "preparations"
  | "consumo"
  | "caja"
  | "apartados"
  | "ingresos"
  | "fashionOnly";

export function asBusinessMode(v: unknown): BusinessMode | null {
  return v === "candy" || v === "fashion" || v === "ledger" ? v : null;
}

export function modeAllows(mode: BusinessMode | null | undefined, feature: ModeFeature): boolean {
  const m = mode ?? "candy";
  if (feature === "credit") return m === "candy" || m === "fashion";
  if (feature === "preparations" || feature === "consumo") return m === "candy";
  if (feature === "apartados" || feature === "fashionOnly") return m === "fashion";
  if (feature === "ingresos") return m === "ledger";
  return m !== "ledger";
}

export type NavIcon = "home" | "receipt" | "users" | "package" | "more" | "tag" | "bookmark" | "trend" | "chart";
export type NavItem = { href: string; label: string; icon: NavIcon };

const NAV: Record<BusinessMode, readonly NavItem[]> = {
  candy: [
    { href: "/", label: "Inicio", icon: "home" },
    { href: "/ventas", label: "Ventas", icon: "receipt" },
    { href: "/clientes", label: "Clientes", icon: "users" },
    { href: "/inventario", label: "Inventario", icon: "package" },
    { href: "/mas", label: "Más", icon: "more" },
  ],
  fashion: [
    { href: "/", label: "Inicio", icon: "home" },
    { href: "/inventario", label: "Inventario", icon: "package" },
    { href: "/apartados", label: "Apartados", icon: "bookmark" },
    { href: "/mas", label: "Más", icon: "more" },
  ],
  ledger: [
    { href: "/", label: "Inicio", icon: "home" },
    { href: "/ingresos", label: "Ingresos", icon: "trend" },
    { href: "/mas/estadisticas", label: "Estadísticas", icon: "chart" },
    { href: "/mas", label: "Más", icon: "more" },
  ],
};

export function navItemsForMode(mode: BusinessMode | null | undefined): readonly NavItem[] {
  return NAV[mode ?? "candy"];
}

/** The one tab that owns the path: "/" only exactly; otherwise the longest matching href. */
export function activeNavHref(items: readonly NavItem[], pathname: string): string | null {
  let best: string | null = null;
  for (const item of items) {
    const hit = item.href === "/" ? pathname === "/" : pathname === item.href || pathname.startsWith(`${item.href}/`);
    if (hit && (best == null || item.href.length > best.length)) best = item.href;
  }
  return best;
}

/** The circular sale action is shared by candy and fashion; ledger does not sell from stock. */
export function modeShowsFab(mode: BusinessMode | null | undefined): boolean {
  const m = mode ?? "candy";
  return m === "candy" || m === "fashion";
}

/** Más rows per mode. candy keeps every row it had. */
export function masRowsForMode(mode: BusinessMode | null | undefined) {
  const m = mode ?? "candy";
  return {
    caja: m !== "ledger",
    estadisticas: m !== "ledger", // ledger has it as a tab
    gastos: true,
    clientes: m === "fashion", // candy has the tab; ledger has no clientes in B3
    ventas: m === "fashion", // fashion's tab is «Vender»; the history lives in Más
    portal: m !== "ledger",
    impuestos: m === "ledger", // B7
    catalogoPublico: m === "fashion",
    estadosWhatsapp: m === "fashion",
  };
}

/** Inicio blocks per mode. */
export function dashboardForMode(mode: BusinessMode | null | undefined) {
  const m = mode ?? "candy";
  return {
    cajaPill: m !== "ledger",
    inventory: m !== "ledger",
    fiado: m !== "ledger",
    sellBanner: m !== "ledger",
  };
}

/**
 * Screens a mode does not offer, when reached by URL. null = allowed.
 * The server rejects the same operations; this only avoids a dead-end form.
 */
export function blockedFeatureForPath(mode: BusinessMode | null | undefined, pathname: string): ModeFeature | null {
  const m = mode ?? "candy";
  if ((pathname === "/apartados" || pathname.startsWith("/apartados/")) && m !== "fashion") return "apartados";
  if ((pathname === "/ingresos" || pathname.startsWith("/ingresos/")) && m !== "ledger") return "ingresos";
  if ((pathname === "/mas/impuestos" || pathname.startsWith("/mas/impuestos/")) && m !== "ledger") return "ingresos";
  if (
    (pathname === "/mas/catalogo-publico" ||
      pathname.startsWith("/mas/catalogo-publico/") ||
      pathname === "/mas/estados-whatsapp" ||
      pathname.startsWith("/mas/estados-whatsapp/")) &&
    m !== "fashion"
  ) {
    return "fashionOnly";
  }
  if (m === "candy") return null;
  if (/^\/clientes\/[^/]+\/(abono|deuda-inicial)$/.test(pathname) && m === "ledger") return "credit";
  if (m === "ledger") {
    if (pathname === "/inventario" || pathname.startsWith("/inventario/")) return "inventory";
    if (pathname.startsWith("/ventas/nueva") || pathname.startsWith("/ventas/cobrar") || /^\/ventas\/[^/]+\/devolver$/.test(pathname)) {
      return "inventory";
    }
    if (pathname === "/mas/caja" || pathname.startsWith("/mas/caja/")) return "caja";
  }
  if (/^\/inventario\/[^/]+\/preparar$/.test(pathname)) return "preparations";
  if (/^\/inventario\/[^/]+\/me-lo-comi$/.test(pathname)) return "consumo";
  return null;
}

export const MODE_UNAVAILABLE_COPY: Record<ModeFeature, { title: string; detail: string }> = {
  credit: {
    title: "Este negocio no maneja fiado",
    detail: "Este negocio no ofrece ventas a crédito. El fiado, los abonos y los saldos están disponibles en Dulcería y Ropa y Calzado.",
  },
  inventory: {
    title: "Este negocio no maneja inventario",
    detail: "El registro de ingresos no usa productos ni existencias.",
  },
  preparations: {
    title: "Este negocio no usa combos ni preparaciones",
    detail: "Los combos para preparar solo están disponibles en modo Dulcería.",
  },
  consumo: {
    title: "«Me lo comí» no aplica aquí",
    detail: "Usa «Ajuste» para descontar unidades con explicación.",
  },
  caja: {
    title: "Este negocio no usa caja",
    detail: "El registro de ingresos no lleva apertura ni cierre de caja.",
  },
  apartados: {
    title: "Este negocio no usa apartados",
    detail: "Los apartados son para tiendas de ropa y calzado.",
  },
  ingresos: {
    title: "Este negocio no usa el registro de ingresos",
    detail: "Los ingresos son para negocios en modo Registro de ingresos.",
  },
  fashionOnly: {
    title: "Esta función es para tiendas de ropa y calzado",
    detail: "El catálogo público y los Estados de WhatsApp están disponibles en modo Ropa y Calzado.",
  },
};

export const COMING_SOON = {
  apartados: {
    title: "Apartados",
    detail: "Aquí vas a poder separar prendas con un abono y entregarlas cuando el cliente pague el resto. Llega en un próximo bloque; por ahora no hay nada que mostrar.",
  },
  ingresos: {
    title: "Ingresos",
    detail: "Aquí vas a registrar los ingresos del negocio sin productos ni caja. Llega en un próximo bloque; por ahora no hay nada que mostrar.",
  },
} as const;
