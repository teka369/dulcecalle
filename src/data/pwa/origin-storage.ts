/**
 * Origin storage status for this site (navigator.storage).
 * A read never calls persist(). Only requestOriginPersistence() does: the
 * automatic attempt after sign-in (storage-persistence.ts, once) and the
 * manual retry button in Más → Datos.
 *
 * Persistent storage is not a backup, not PostgreSQL, and not proof that
 * an unsynced sale is safe. A false result does not delete anything.
 */

export const STORAGE_WARNING_RATIO = 0.8;

export type OriginStorageError = "unsupported" | "persisted" | "estimate" | "persist" | null;

export type OriginStorageSnapshot = {
  supported: boolean;
  persistent: boolean | null;
  usage: number | null;
  quota: number | null;
  usagePercent: number | null;
  warning: boolean;
  error: OriginStorageError;
};

/** A read leaves persistResult null. A request records what persist() returned. */
export type OriginStorageAction = OriginStorageSnapshot & {
  persistResult: boolean | null;
};

export type OriginStorageEstimate = {
  usage?: number;
  quota?: number;
};

export type OriginStorageProbe = {
  persisted?: () => Promise<boolean>;
  estimate?: () => Promise<OriginStorageEstimate>;
  persist?: () => Promise<boolean>;
};

const UNSUPPORTED: OriginStorageSnapshot = {
  supported: false,
  persistent: null,
  usage: null,
  quota: null,
  usagePercent: null,
  warning: false,
  error: "unsupported",
};

export function browserOriginStorageProbe(): OriginStorageProbe | null {
  try {
    const nav = (globalThis as { navigator?: { storage?: OriginStorageProbe } }).navigator;
    return nav?.storage ?? null;
  } catch {
    return null;
  }
}

function finiteByte(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

/** Quota must be a positive finite number. Zero or missing is "not available", not zero free space. */
function finiteQuota(value: unknown): number | null {
  const n = finiteByte(value);
  if (n == null || n <= 0) return null;
  return n;
}

export function storageUsagePercent(usage: number | null, quota: number | null): number | null {
  if (usage == null || quota == null) return null;
  if (!Number.isFinite(usage) || !Number.isFinite(quota)) return null;
  if (usage < 0 || quota <= 0) return null;
  return usage / quota;
}

export function storageWarning(percent: number | null): boolean {
  return percent != null && percent >= STORAGE_WARNING_RATIO;
}

function finish(partial: {
  supported: boolean;
  persistent: boolean | null;
  usage: number | null;
  quota: number | null;
  error: OriginStorageError;
}): OriginStorageSnapshot {
  const usagePercent = storageUsagePercent(partial.usage, partial.quota);
  return { ...partial, usagePercent, warning: storageWarning(usagePercent) };
}

export async function readOriginStorage(
  probe: OriginStorageProbe | null = browserOriginStorageProbe(),
): Promise<OriginStorageSnapshot> {
  if (!probe || (typeof probe.persisted !== "function" && typeof probe.estimate !== "function")) {
    return { ...UNSUPPORTED };
  }
  let persistent: boolean | null = null;
  let error: OriginStorageError = null;
  if (typeof probe.persisted !== "function") {
    error = "persisted";
  } else {
    try {
      const value = await probe.persisted();
      if (value === true || value === false) persistent = value;
      else error = "persisted";
    } catch {
      persistent = null;
      error = "persisted";
    }
  }
  let usage: number | null = null;
  let quota: number | null = null;
  if (typeof probe.estimate !== "function") {
    error = error ?? "estimate";
  } else {
    try {
      const estimate = await probe.estimate();
      usage = finiteByte(estimate?.usage);
      quota = finiteQuota(estimate?.quota);
    } catch {
      usage = null;
      quota = null;
      error = "estimate";
    }
  }
  return finish({ supported: true, persistent, usage, quota, error });
}

/**
 * Explicit user action. Checks that persist() exists, calls it, then reads
 * persisted() and estimate() again. false is a normal result, not a throw.
 * A throw does not mean the data was deleted.
 */
export async function requestOriginPersistence(
  probe: OriginStorageProbe | null = browserOriginStorageProbe(),
): Promise<OriginStorageAction> {
  if (!probe || typeof probe.persist !== "function") {
    const read = await readOriginStorage(probe);
    return { ...read, supported: false, persistResult: null, error: "unsupported" };
  }
  let persistResult: boolean;
  try {
    const value = await probe.persist();
    if (value !== true && value !== false) {
      const read = await readOriginStorage(probe);
      return { ...read, persistResult: null, error: "persist" };
    }
    persistResult = value;
  } catch {
    const read = await readOriginStorage(probe);
    return { ...read, persistResult: null, error: "persist" };
  }
  const read = await readOriginStorage(probe);
  return { ...read, persistResult };
}

const GB_FORMAT = new Intl.NumberFormat("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** «124 MB» under 1000 MB, «1,9 GB» above. Always an approximation. */
export function formatApproxMb(bytes: number): string {
  const mb = bytes / 1048576;
  if (mb < 1) return "menos de 1 MB";
  if (mb < 1000) return `${Math.round(mb)} MB`;
  return `${GB_FORMAT.format(mb / 1024)} GB`;
}

/** One line for usage and, when the browser reports it, the space available to the app. */
export function storageUsageLine(snapshot: OriginStorageSnapshot): string | null {
  if (snapshot.usage == null) return null;
  const used = formatApproxMb(snapshot.usage);
  return snapshot.quota != null
    ? `Espacio usado en este dispositivo: ~${used} de ~${formatApproxMb(snapshot.quota)} disponibles (aprox.)`
    : `Espacio usado en este dispositivo: ~${used} (aprox.)`;
}

/** Gray help under the usage line. */
export function storageQuotaLine(snapshot: OriginStorageSnapshot): string | null {
  if (snapshot.usage == null || snapshot.quota == null) return null;
  return "Es el espacio que el dispositivo reserva para la app, no todo lo que te queda libre.";
}

export function storageWarningLine(snapshot: OriginStorageSnapshot): string | null {
  if (!snapshot.warning) return null;
  const percent = snapshot.usagePercent == null ? null : Math.round(snapshot.usagePercent * 100);
  const used = percent == null ? "una parte grande" : `cerca del ${percent} %`;
  return `Queda poco espacio. Ya usaste ${used} del espacio disponible para la app. Libera espacio en el dispositivo (fotos, videos o apps que no uses) y envía lo pendiente. No borres los datos del navegador: perderías lo que aún no se envió.`;
}

export function storageMissingUsageLine(snapshot: OriginStorageSnapshot): string | null {
  if (snapshot.usage != null) return null;
  if (!snapshot.supported || snapshot.error === "unsupported") return null;
  if (snapshot.error === "estimate") {
    return "No pudimos medir el espacio usado; no mostramos una cifra para no inventarla.";
  }
  return "Este dispositivo no informó cuánto espacio usa la app.";
}

export const STORAGE_NOT_A_BACKUP_TITLE = "Proteger no es una copia de seguridad";

/** Always visible next to the storage status. */
export const STORAGE_BACKUP_NOTE =
  "Proteger evita que el dispositivo borre tus datos solo por falta de espacio. No impide que se pierdan si borras los datos del navegador o lo desinstalas: lo que aún no se envió se perdería. Lo que ya se envió sigue en tu cuenta.";

export const STORAGE_NOT_A_BACKUP_BUTTON =
  "Pide al dispositivo que no borre tus datos solo por falta de espacio. No es una copia de seguridad.";

export type StorageProtectionCopy = {
  title: string;
  body: string;
  badge: string;
  tone: "ok" | "warning" | "info";
};

export function storageProtectionCopy(snapshot: OriginStorageSnapshot): StorageProtectionCopy {
  if (!snapshot.supported || snapshot.error === "unsupported") {
    return {
      title: "Protección no disponible",
      body: "Este navegador no permite activar esta protección. Tus datos siguen guardados aquí; envía lo pendiente para dejarlo en tu cuenta.",
      badge: "No disponible",
      tone: "info",
    };
  }
  if (snapshot.persistent === true) {
    return {
      title: "Datos protegidos en este dispositivo",
      body: "El dispositivo no debería borrarlos por falta de espacio.",
      badge: "Protegido",
      tone: "ok",
    };
  }
  if (snapshot.persistent === false) {
    return {
      title: "Datos sin proteger",
      body: "Siguen guardados aquí, pero si al dispositivo le falta espacio podría borrarlos solo. Puedes pedir que los proteja.",
      badge: "Sin protección",
      tone: "warning",
    };
  }
  return {
    title: "No sabemos si están protegidos",
    body: "No pudimos comprobarlo. No lo damos por protegido.",
    badge: "Sin confirmar",
    tone: "info",
  };
}

export function storageRequestMessage(action: OriginStorageAction): string | null {
  if (action.error === "unsupported" || !action.supported) {
    return "Este navegador no permite activar la protección. Tus datos siguen guardados aquí.";
  }
  if (action.error === "persist") {
    return "No pudimos pedir la protección. No se borró nada. Inténtalo de nuevo.";
  }
  if (action.persistResult === null) return null;
  if (action.persistent === true) {
    return "Protección activada. El dispositivo no debería borrar tus datos por falta de espacio.";
  }
  if (action.persistResult === false || action.persistent === false) {
    return "El navegador no activó la protección esta vez. Tus datos siguen aquí y puedes seguir trabajando. A veces ayuda abrir la app desde su icono en la pantalla de inicio; vuelve a intentarlo.";
  }
  return "No pudimos confirmar si quedó protegido. No se borró nada. Inténtalo de nuevo.";
}

/** Short diagnostic for offline preparation. Does not request persistence. */
export function formatStorageProbeDetail(snapshot: OriginStorageSnapshot): string {
  if (!snapshot.supported || snapshot.usage == null) {
    throw new Error("Este navegador no expone uso de almacenamiento.");
  }
  const base =
    snapshot.quota != null
      ? `${formatApproxMb(snapshot.usage)} de ${formatApproxMb(snapshot.quota)}`
      : `${formatApproxMb(snapshot.usage)} usados`;
  const protection =
    snapshot.persistent == null ? "no se pudo consultar" : snapshot.persistent ? "sí" : "no";
  return `${base} · protección: ${protection}`;
}
