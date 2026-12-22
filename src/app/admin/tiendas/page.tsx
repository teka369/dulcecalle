"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError } from "@/data/errors";
import { apiBaseUrl } from "@/data/backend";
import { getPwaAuthSession } from "@/data/http/session";
import {
  HttpRepository,
  type PlatformAdminBusiness,
  type PlatformAdminBusinessDetail,
  type BusinessMode,
} from "@/data/http/repository";
import { MODE_LABELS } from "@/domain/branding/business-profile";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

const moneyDate = (date: string) => new Date(date).toLocaleDateString("es-CO", { timeZone: "America/Bogota" });

export default function PlatformAdminStoresPage() {
  const router = useRouter();
  const session = useMemo(() => getPwaAuthSession(), []);
  const repo = useCallback(() => {
    const base = apiBaseUrl();
    if (!base) throw new Error("El servidor de Ventika no está configurado.");
    return new HttpRepository(base, session);
  }, [session]);

  const [stores, setStores] = useState<PlatformAdminBusiness[]>([]);
  const [total, setTotal] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"active" | "suspended" | "all">("all");
  const [mode, setMode] = useState<BusinessMode | "all">("all");
  const [detail, setDetail] = useState<PlatformAdminBusinessDetail | null>(null);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await repo().platformAdmin.businesses({ q: search, status, mode, page: currentPage, limit: 25 });
      setStores(response.items);
      setTotal(response.total);
      setPages(response.pages);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        // A failed platform authorization must not log a regular store owner out.
        router.replace("/admin");
        return;
      }
      setError(err instanceof Error ? err.message : "No pudimos cargar las tiendas.");
    } finally {
      setLoading(false);
    }
  }, [currentPage, mode, repo, router, search, session, status]);

  useEffect(() => {
    if (!session.authenticated) {
      router.replace("/admin");
      return;
    }
    void load();
  }, [load, router, session]);

  async function openStore(id: string) {
    setError(null);
    setSaved(null);
    try {
      const item = await repo().platformAdmin.business(id);
      setDetail(item);
      setEditName(item.name);
      setEditPhone(item.contactPhone ?? "");
      setReason(item.suspensionReason ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos abrir esta tienda.");
    }
  }

  async function saveChanges() {
    if (!detail || busy) return;
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await repo().platformAdmin.updateBusiness(detail.id, {
        name: editName.trim(),
        contactPhone: editPhone.trim() || null,
      });
      await openStore(detail.id);
      await load();
      setSaved("Datos de la tienda actualizados.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos guardar los cambios.");
    } finally {
      setBusy(false);
    }
  }

  async function suspend() {
    if (!detail || busy) return;
    const why = reason.trim();
    if (why.length < 5) {
      setError("Escribe un motivo de al menos 5 caracteres.");
      return;
    }
    if (!window.confirm(`¿Suspender el acceso a ${detail.name}? Sus datos no se borrarán.`)) return;
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await repo().platformAdmin.suspendBusiness(detail.id, why);
      await openStore(detail.id);
      await load();
      setSaved("Tienda suspendida. Sus datos e historial se conservaron.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos suspender la tienda.");
    } finally {
      setBusy(false);
    }
  }

  async function reactivate() {
    if (!detail || busy) return;
    if (!window.confirm(`¿Reactivar ${detail.name}?`)) return;
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await repo().platformAdmin.reactivateBusiness(detail.id);
      await openStore(detail.id);
      await load();
      setSaved("Tienda reactivada.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos reactivar la tienda.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col pb-6">
      <HeroBlock size="medium" title="Tiendas" subtitle="Directorio y control de las cuentas de Ventika." />
      <Sheet>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link href="/admin" className="min-h-11 text-sm font-semibold text-ink">← Panel principal</Link>
          <Link href="/admin/registros" className="min-h-11 text-sm font-semibold text-ink">Solicitudes de registro</Link>
        </div>

        <Card>
          <label htmlFor="store-search" className="text-sm font-medium">Buscar tienda o propietario</label>
          <form className="mt-2 flex gap-2" onSubmit={(event) => { event.preventDefault(); void load(); }}>
            <Input id="store-search" value={search} onChange={(event) => { setSearch(event.target.value); setCurrentPage(1); }}
              placeholder="Nombre, correo o teléfono" />
            <Button type="submit" variant="secondary">Buscar</Button>
          </form>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="text-xs text-ink-muted">Estado
              <select className="mt-1 min-h-11 w-full rounded-[var(--r-md)] border border-border bg-surface px-2 text-sm text-ink"
                value={status} onChange={(event) => { setStatus(event.target.value as typeof status); setCurrentPage(1); }}>
                <option value="all">Todas</option>
                <option value="active">Activas</option>
                <option value="suspended">Suspendidas</option>
              </select>
            </label>
            <label className="text-xs text-ink-muted">Tipo
              <select className="mt-1 min-h-11 w-full rounded-[var(--r-md)] border border-border bg-surface px-2 text-sm text-ink"
                value={mode} onChange={(event) => { setMode(event.target.value as BusinessMode | "all"); setCurrentPage(1); }}>
                <option value="all">Todos</option>
                <option value="candy">Dulcería</option>
                <option value="fashion">Ropa y calzado</option>
                <option value="ledger">Registro de ingresos</option>
              </select>
            </label>
          </div>
          <p className="mt-3 text-xs text-ink-muted">Página {currentPage} de {pages} · {total} tiendas en total · 25 por página.</p>
        </Card>

        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
        {saved ? <p role="status" className="text-sm text-ink-muted">{saved}</p> : null}
        {loading ? <p className="text-sm text-ink-muted">Cargando tiendas…</p> : null}
        <ul className="flex flex-col gap-3">
          {stores.map((store) => (
            <li key={store.id}>
              <Card>
                <button type="button" className="w-full text-left" onClick={() => void openStore(store.id)}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold">{store.name}</p>
                      <p className="mt-1 text-sm text-ink-muted">{store.owners.join(" · ") || "Sin propietario asignado"}</p>
                    </div>
                    <span className={store.suspendedAt
                      ? "shrink-0 rounded-full bg-danger/10 px-2 py-1 text-xs font-semibold text-danger"
                      : "shrink-0 rounded-full bg-primary/10 px-2 py-1 text-xs font-semibold text-ink"}>
                      {store.suspendedAt ? "Suspendida" : "Activa"}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-ink-muted">{MODE_LABELS[store.mode]} · Creada {moneyDate(store.createdAt)}</p>
                  <p className="mt-2 text-xs text-ink-muted">{store._count.products} productos · {store._count.customers} clientes · {store._count.sales} ventas</p>
                </button>
              </Card>
            </li>
          ))}
        </ul>
        {!loading && stores.length === 0 && !error ? <p className="text-sm text-ink-muted">No encontramos tiendas con esos filtros.</p> : null}
        {pages > 1 ? (
          <div className="flex items-center justify-between gap-3">
            <Button variant="secondary" disabled={loading || currentPage <= 1} onClick={() => setCurrentPage((value) => Math.max(1, value - 1))}>Anterior</Button>
            <span className="text-xs tabular-nums text-ink-muted">{currentPage} / {pages}</span>
            <Button variant="secondary" disabled={loading || currentPage >= pages} onClick={() => setCurrentPage((value) => Math.min(pages, value + 1))}>Siguiente</Button>
          </div>
        ) : null}

        {detail ? (
          <Card>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-lg font-semibold">{detail.name}</p>
                <p className="text-sm text-ink-muted">{MODE_LABELS[detail.mode]} · {detail.timezone}</p>
              </div>
              <Button variant="secondary" onClick={() => setDetail(null)}>Cerrar</Button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <div><p className="text-xs text-ink-muted">Productos</p><p className="text-xl font-semibold">{detail._count.products}</p></div>
              <div><p className="text-xs text-ink-muted">Clientes</p><p className="text-xl font-semibold">{detail._count.customers}</p></div>
              <div><p className="text-xs text-ink-muted">Ventas</p><p className="text-xl font-semibold">{detail._count.sales}</p></div>
              <div><p className="text-xs text-ink-muted">Miembros</p><p className="text-xl font-semibold">{detail._count.memberships}</p></div>
            </div>
            <p className="mt-3 text-xs text-ink-muted">Registrada el {moneyDate(detail.createdAt)} · ID {detail.id}</p>

            <div className="mt-4 border-t border-border pt-4">
              <p className="font-semibold">Datos de la tienda</p>
              <label htmlFor="edit-store-name" className="mt-3 block text-sm font-medium">Nombre</label>
              <Input id="edit-store-name" value={editName} onChange={(event) => setEditName(event.target.value)} />
              <label htmlFor="edit-store-phone" className="mt-3 block text-sm font-medium">Teléfono</label>
              <Input id="edit-store-phone" value={editPhone} onChange={(event) => setEditPhone(event.target.value)}
                placeholder="Deja vacío para quitar el teléfono de contacto" />
              <Button className="mt-3 w-full" disabled={busy || editName.trim().length < 2} onClick={() => void saveChanges()}>
                {busy ? "Guardando…" : "Guardar cambios"}
              </Button>
            </div>

            <div className="mt-4 border-t border-border pt-4">
              <p className="font-semibold">Propietarios y miembros</p>
              <ul className="mt-2 flex flex-col gap-2">
                {detail.memberships.map((membership) => (
                  <li key={membership.id} className="flex items-center justify-between gap-2 text-sm">
                    <span>{membership.user.email}</span>
                    <span className="text-xs text-ink-muted">{membership.role === "owner" ? "Propietario" : "Equipo"}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-4 border-t border-border pt-4">
              {detail.suspendedAt ? (
                <>
                  <p className="text-sm text-danger">Suspendida: {detail.suspensionReason}</p>
                  <Button className="mt-3 w-full" disabled={busy} onClick={() => void reactivate()}>
                    Reactivar tienda
                  </Button>
                </>
              ) : (
                <>
                  <p className="font-semibold">Suspender acceso</p>
                  <p className="mt-1 text-xs text-ink-muted">La tienda no podrá entrar, pero su información y registros permanecerán intactos.</p>
                  <label className="mt-3 block text-sm font-medium" htmlFor="suspend-reason">Motivo</label>
                  <textarea id="suspend-reason" value={reason} onChange={(event) => setReason(event.target.value)}
                    maxLength={300} className="mt-1 min-h-20 w-full rounded-[var(--r-md)] border border-border bg-surface p-3 text-sm text-ink" />
                  <Button variant="danger" className="mt-3 w-full" disabled={busy || reason.trim().length < 5}
                    onClick={() => void suspend()}>Suspender tienda</Button>
                </>
              )}
            </div>
          </Card>
        ) : null}
      </Sheet>
    </div>
  );
}
