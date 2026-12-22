"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ApiError } from "@/data/errors";
import { apiBaseUrl } from "@/data/backend";
import { getPwaAuthSession } from "@/data/http/session";
import { HttpRepository, type PlatformAdminAuditEntry, type PlatformAdminOverview } from "@/data/http/repository";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

type AdminState = "checking" | "signed-out" | "ready";

function Stat({ label, value, detail }: { label: string; value: number; detail?: string }) {
  return (
    <Card>
      <p className="text-sm text-ink-muted">{label}</p>
      <p className="mt-1 text-3xl font-semibold tabular-nums">{value.toLocaleString("es-CO")}</p>
      {detail ? <p className="mt-1 text-xs text-ink-muted">{detail}</p> : null}
    </Card>
  );
}

export default function PlatformAdminPage() {
  const session = useMemo(() => getPwaAuthSession(), []);
  const repository = useCallback(() => {
    const base = apiBaseUrl();
    if (!base) throw new Error("El servidor de Ventika no está configurado.");
    return new HttpRepository(base, session);
  }, [session]);
  const [state, setState] = useState<AdminState>("checking");
  const [overview, setOverview] = useState<PlatformAdminOverview | null>(null);
  const [logs, setLogs] = useState<PlatformAdminAuditEntry[]>([]);
  const [email, setEmail] = useState(session.user?.email ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    const repo = repository();
    const [stats, recent] = await Promise.all([
      repo.platformAdmin.overview(),
      repo.platformAdmin.auditLogs(8),
    ]);
    setOverview(stats);
    setLogs(recent);
  }, [repository]);

  useEffect(() => {
    let alive = true;
    if (!session.authenticated) {
      setState("signed-out");
      return () => { alive = false; };
    }
    repository().platformAdmin.overview()
      .then(async (stats) => {
        if (!alive) return;
        setOverview(stats);
        const recent = await repository().platformAdmin.auditLogs(8);
        if (alive) {
          setLogs(recent);
          setState("ready");
        }
      })
      .catch((err: unknown) => {
        if (!alive) return;
        // Keep the regular store session intact when the platform check fails.
        setState("signed-out");
        setError(err instanceof ApiError && err.status === 403
          ? "Esta cuenta no tiene permisos de súper administrador."
          : "No pudimos validar el acceso. Inicia sesión otra vez.");
      });
    return () => { alive = false; };
  }, [repository, session]);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const previousSession = session.snapshot();
    setBusy(true);
    setError(null);
    try {
      const repo = repository();
      await repo.auth.login(email.trim(), password);
      const stats = await repo.platformAdmin.overview();
      const recent = await repo.platformAdmin.auditLogs(8);
      setOverview(stats);
      setLogs(recent);
      setPassword("");
      setState("ready");
    } catch (err) {
      // Restore the original store session if a non-admin login or network error
      // interrupts the second-stage platform authorization check.
      session.restore(previousSession);
      setState("signed-out");
      setError(err instanceof ApiError && err.status === 403
        ? "La cuenta inicia sesión, pero no está autorizada como súper administrador. Revisa PLATFORM_ADMIN_EMAILS."
        : err instanceof Error ? err.message : "No pudimos validar tus credenciales.");
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    try {
      await loadDashboard();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos actualizar el panel.");
    }
  }

  async function changePassword(event: FormEvent) {
    event.preventDefault();
    if (passwordBusy) return;
    setPasswordError(null);
    if (newPassword.length < 12) {
      setPasswordError("La nueva contraseña debe tener al menos 12 caracteres.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("La confirmación no coincide con la nueva contraseña.");
      return;
    }
    setPasswordBusy(true);
    try {
      await repository().platformAdmin.changePassword({
        currentPassword,
        newPassword,
        confirmPassword,
      });
      session.clear();
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordNotice("Contraseña actualizada. Tu sesión se cerró y las sesiones de renovación fueron revocadas. Inicia sesión nuevamente con tu nueva contraseña. Los tokens de acceso ya emitidos vencen en un máximo de 15 minutos.");
      setState("signed-out");
      setOverview(null);
      setLogs([]);
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : "No pudimos cambiar la contraseña.");
    } finally {
      setPasswordBusy(false);
    }
  }

  function logout() {
    session.clear();
    setOverview(null);
    setLogs([]);
    setState("signed-out");
  }

  return (
    <div className="flex flex-col pb-6">
      <HeroBlock
        size="medium"
        title="Súper administrador"
        subtitle="Centro de control de la plataforma Ventika."
      />
      <Sheet>
        {state === "checking" ? (
          <Card><p className="text-sm text-ink-muted">Verificando permisos de administrador…</p></Card>
        ) : null}

        {passwordNotice ? <Card><p role="status" className="text-sm font-medium text-ok">{passwordNotice}</p></Card> : null}

        {state === "signed-out" ? (
          <Card>
            <p className="text-base font-semibold">Acceso privado</p>
            <p className="mt-1 text-sm text-ink-muted">Entra con la cuenta autorizada para administrar todas las tiendas.</p>
            <form className="mt-4 flex flex-col gap-3" onSubmit={(event) => void signIn(event)}>
              <label className="text-sm font-medium" htmlFor="platform-admin-email">Correo administrador</label>
              <Input id="platform-admin-email" type="email" autoComplete="username" value={email}
                onChange={(event) => setEmail(event.target.value)} required />
              <label className="text-sm font-medium" htmlFor="platform-admin-password">Contraseña</label>
              <Input id="platform-admin-password" type="password" autoComplete="current-password" value={password}
                onChange={(event) => setPassword(event.target.value)} required />
              {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
              <Button type="submit" disabled={busy || !email.trim() || !password}>
                {busy ? "Verificando…" : "Entrar al panel"}
              </Button>
              <Link href="/login" className="min-h-11 text-center text-sm font-semibold text-ink">Volver al acceso de tienda</Link>
            </form>
          </Card>
        ) : null}

        {state === "ready" && overview ? (
          <>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold">Sesión de plataforma</p>
                <p className="text-xs text-ink-muted">{session.user?.email}</p>
              </div>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => void refresh()}>Actualizar</Button>
                <Button variant="secondary" onClick={logout}>Salir</Button>
              </div>
            </div>
            <Card>
              <p className="font-semibold">Seguridad de la cuenta</p>
              <p className="mt-1 text-sm text-ink-muted">Cambia tu contraseña temporal por una propia. Se revocarán las sesiones de renovación; los tokens de acceso ya emitidos pueden seguir vigentes hasta 15 minutos.</p>
              <form className="mt-4 flex flex-col gap-3" onSubmit={(event) => void changePassword(event)}>
                <label className="text-sm font-medium" htmlFor="admin-current-password">Contraseña actual</label>
                <Input id="admin-current-password" type="password" autoComplete="current-password" value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)} required />
                <label className="text-sm font-medium" htmlFor="admin-new-password">Nueva contraseña</label>
                <Input id="admin-new-password" type="password" autoComplete="new-password" minLength={12} value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)} required />
                <label className="text-sm font-medium" htmlFor="admin-confirm-password">Confirmar nueva contraseña</label>
                <Input id="admin-confirm-password" type="password" autoComplete="new-password" minLength={12} value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)} required />
                {passwordError ? <p role="alert" className="text-sm text-danger">{passwordError}</p> : null}
                <Button type="submit" disabled={passwordBusy || !currentPassword || !newPassword || !confirmPassword}>
                  {passwordBusy ? "Actualizando contraseña…" : "Cambiar contraseña"}
                </Button>
              </form>
            </Card>

            <div className="grid grid-cols-2 gap-3">
              <Stat label="Tiendas" value={overview.businesses.total} detail="Cuentas creadas en Ventika" />
              <Stat label="Activas" value={overview.businesses.active} />
              <Stat label="Suspendidas" value={overview.businesses.suspended} />
              <Stat label="Usuarios" value={overview.users.total} detail="Propietarios y miembros" />
              <Stat label="Solicitudes por revisar" value={overview.registrations.pending} detail={`${overview.registrations.waitingApproval} listas · ${overview.registrations.waitingEmail} por confirmar`} />
              <Stat label="Aprobadas" value={overview.registrations.approved} detail={`${overview.registrations.rejected} rechazadas`} />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Link href="/admin/tiendas">
                <Card className="h-full">
                  <p className="font-semibold">Gestionar tiendas</p>
                  <p className="mt-1 text-sm text-ink-muted">Consultar propietarios, actividad, editar datos y controlar accesos.</p>
                  <p className="mt-3 text-sm font-semibold">Abrir directorio →</p>
                </Card>
              </Link>
              <Link href="/admin/registros">
                <Card className="h-full">
                  <p className="font-semibold">Solicitudes de registro</p>
                  <p className="mt-1 text-sm text-ink-muted">Revisar nuevas tiendas y aprobar o rechazar solicitudes.</p>
                  <p className="mt-3 text-sm font-semibold">Revisar solicitudes →</p>
                </Card>
              </Link>
            </div>

            <Card>
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold">Actividad administrativa</p>
                <span className="text-xs text-ink-muted">Últimas acciones</span>
              </div>
              {logs.length ? (
                <ul className="mt-3 flex flex-col divide-y divide-border">
                  {logs.map((item) => (
                    <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                      <p className="text-sm font-medium">{item.action}</p>
                      <p className="mt-1 text-xs text-ink-muted">{item.businessName ?? item.entityType} · {item.actorEmail}</p>
                      <p className="mt-1 text-xs text-ink-muted">{new Date(item.createdAt).toLocaleString("es-CO", { timeZone: "America/Bogota" })}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-ink-muted">Todavía no hay acciones administrativas registradas.</p>
              )}
            </Card>
          </>
        ) : null}
      </Sheet>
    </div>
  );
}
