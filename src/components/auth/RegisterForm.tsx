"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { rememberBusinessName, writeCachedBranding } from "@/data/pwa/business-branding";
import { ApiError } from "@/data/errors";
import { HttpRepository } from "@/data/http/repository";
import { getPwaAuthSession } from "@/data/http/session";
import { apiBaseUrl } from "@/data/backend";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import {
  DEFAULT_TIMEZONE,
  MODE_OPTIONS,
  TIMEZONE_OPTIONS,
  registerFormError,
  registerPayload,
} from "@/domain/registration/register-form";
import type { BusinessMode } from "@/data/http/repository";
import { applyPalette } from "@/theme/storage";
import { DEFAULT_PALETTE, PALETTE_IDS, PALETTE_META, type PaletteId } from "@/theme/palettes";

const SELECT_CLASS =
  "mt-2 min-h-12 w-full rounded-[var(--r-md)] border border-border bg-surface px-3 text-base text-ink focus:outline-none focus:ring-2 focus:ring-[var(--cta)]";

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

export function RegisterForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [storeName, setStoreName] = useState("");
  const [mode, setMode] = useState<BusinessMode | "">("");
  const [themePalette, setThemePalette] = useState<PaletteId>(DEFAULT_PALETTE);
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [contactPhone, setContactPhone] = useState("");
  const [companyWebsite, setCompanyWebsite] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [resendNote, setResendNote] = useState<string | null>(null);
  const [resendBusy, setResendBusy] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    if (!SITE_KEY) return;
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
    script.async = true;
    document.body.appendChild(script);
    return () => {
      script.remove();
    };
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (lock.current || busy) return;
    setError(null);
    const values = { name, email, password, confirmPassword, storeName, mode, themePalette, timezone, contactPhone };
    const problem = registerFormError(values);
    if (problem) {
      setError(problem);
      return;
    }
    const base = apiBaseUrl();
    if (!base) {
      setError("El servidor no está configurado.");
      return;
    }
    const turnstileToken = SITE_KEY
      ? (document.querySelector<HTMLInputElement>('[name="cf-turnstile-response"]')?.value ?? "")
      : undefined;
    if (SITE_KEY && !turnstileToken) {
      setError("Confirma que no eres un robot.");
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      const repo = new HttpRepository(base, getPwaAuthSession());
      const result = await repo.auth.register({
        ...registerPayload(values),
        companyWebsite,
        turnstileToken,
      });
      if (result.status === "ACTIVE") {
        // Normal signup: the business is active and we already hold its session.
        rememberBusinessName(result.business.id, result.business.name);
        writeCachedBranding({
          businessId: result.business.id,
          name: result.business.name,
          displayName: null,
          logoUrl: null,
          mode: result.business.mode,
          themePalette: result.business.themePalette ?? themePalette,
          role: "owner",
        });
        applyPalette(result.business.themePalette ?? themePalette);
        router.replace("/");
        return;
      }
      // Only when the server asks for email verification + approval (opt-in).
      setDone(result.message);
    } catch (err) {
      lock.current = false;
      setBusy(false);
      setError(err instanceof ApiError ? err.message : "No pudimos crear la cuenta.");
    }
  }

  async function resend() {
    if (resendBusy) return;
    setResendNote(null);
    const base = apiBaseUrl();
    if (!base) {
      setResendNote("El servidor no está configurado.");
      return;
    }
    setResendBusy(true);
    try {
      const repo = new HttpRepository(base, getPwaAuthSession());
      await repo.auth.resendRegistration(email.trim());
      setResendNote("Si tu registro requiere confirmar el correo, te enviaremos otro enlace cuando el servicio esté disponible.");
    } catch (err) {
      setResendNote(err instanceof ApiError ? err.message : "No pudimos reenviar el enlace.");
    } finally {
      setResendBusy(false);
    }
  }

  if (done) {
    return (
      <Card>
        <p className="text-base font-semibold">Solicitud recibida</p>
        <p className="mt-2 text-sm text-ink-muted">{done}</p>
        <p className="mt-3 text-sm text-ink-muted">
          Tu tienda todavía no está activa. Si el correo está habilitado, confirma el enlace recibido; después un administrador de Ventika revisará y aprobará el registro.
        </p>
        <button
          type="button"
          className="mt-4 min-h-11 text-left text-sm font-semibold text-ink"
          disabled={resendBusy}
          onClick={() => void resend()}
        >
          {resendBusy ? "Revisando…" : "Reenviar confirmación (si aplica)"}
        </button>
        {resendNote ? (
          <p role="status" className="mt-2 text-sm text-ink-muted">
            {resendNote}
          </p>
        ) : null}
        <Link href="/login" className="mt-4 flex min-h-11 items-center text-sm font-semibold text-ink">
          Volver a entrar
        </Link>
      </Card>
    );
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => void onSubmit(e)} noValidate>
      <Card>
        <label className="text-sm font-medium" htmlFor="reg-name">
          Nombre
        </label>
        <Input
          id="reg-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
          className="mt-2"
          autoFocus
        />
        <label className="mt-4 block text-sm font-medium" htmlFor="reg-email">
          Correo
        </label>
        <Input
          id="reg-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          className="mt-2"
        />
        <div className="mt-4 flex items-center justify-between">
          <label className="text-sm font-medium" htmlFor="reg-password">
            Contraseña
          </label>
          <button
            type="button"
            className="min-h-11 px-2 text-sm font-semibold text-ink"
            onClick={() => setShowPassword((v) => !v)}
          >
            {showPassword ? "Ocultar" : "Mostrar"}
          </button>
        </div>
        <Input
          id="reg-password"
          type={showPassword ? "text" : "password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          aria-describedby="reg-password-hint"
        />
        <p id="reg-password-hint" className="mt-2 text-sm text-ink-muted">
          Mínimo 8 caracteres. No la guardamos en claro.
        </p>
        <label className="mt-4 block text-sm font-medium" htmlFor="reg-confirm">
          Confirmar contraseña
        </label>
        <Input
          id="reg-confirm"
          type={showPassword ? "text" : "password"}
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          autoComplete="new-password"
          className="mt-2"
        />
      </Card>
      <Card>
        <p className="text-base font-semibold">Tu tienda</p>
        <label className="mt-4 block text-sm font-medium" htmlFor="reg-store">
          Nombre de la tienda
        </label>
        <Input
          id="reg-store"
          value={storeName}
          maxLength={80}
          onChange={(e) => setStoreName(e.target.value)}
          autoComplete="organization"
          className="mt-2"
        />
        <label className="mt-4 block text-sm font-medium" htmlFor="reg-mode">
          Tipo de negocio
        </label>
        <select id="reg-mode" value={mode} onChange={(e) => setMode(e.target.value as BusinessMode | "")} className={SELECT_CLASS}>
          <option value="">Elige uno</option>
          {MODE_OPTIONS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">Color de la tienda</legend>
          <p className="mt-1 text-xs text-ink-muted">Elige la paleta que identificará a tu negocio en todos tus dispositivos.</p>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {PALETTE_IDS.map((id) => {
              const selected = themePalette === id;
              const meta = PALETTE_META[id];
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={meta.label}
                  onClick={() => setThemePalette(id)}
                  className={"flex min-h-11 items-center gap-2 rounded-[var(--r-md)] border px-2 py-2 text-left text-xs font-semibold " + (selected ? "border-cta bg-primary/10" : "border-border bg-surface")}
                >
                  <span className="size-5 shrink-0 rounded-full border border-black/10" style={{ backgroundColor: meta.swatch }} aria-hidden />
                  <span className="min-w-0 truncate">{meta.label}</span>
                  {selected ? <span className="ml-auto text-cta" aria-hidden>✓</span> : null}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-ink-muted">Puedes cambiarla después en Más → Apariencia. El modo claro u oscuro se configura por dispositivo.</p>
        </fieldset>
        <label className="mt-4 block text-sm font-medium" htmlFor="reg-timezone">
          Zona horaria
        </label>
        <select
          id="reg-timezone"
          value={timezone}
          onChange={(e) => setTimezone(e.target.value)}
          className={SELECT_CLASS}
          aria-describedby="reg-timezone-hint"
        >
          {TIMEZONE_OPTIONS.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        <p id="reg-timezone-hint" className="mt-2 text-sm text-ink-muted">
          Solo se elige ahora. Después no se puede cambiar.
        </p>
        <label className="mt-4 block text-sm font-medium" htmlFor="reg-phone">
          Teléfono (opcional)
        </label>
        <Input
          id="reg-phone"
          type="tel"
          value={contactPhone}
          onChange={(e) => setContactPhone(e.target.value)}
          autoComplete="tel"
          className="mt-2"
        />
        <p className="mt-4 text-sm text-ink-muted">
          El logo se sube después, en Más › Mi negocio.
        </p>
        <div className="sr-only" aria-hidden="true">
          <label htmlFor="companyWebsite">Sitio web</label>
          <input
            id="companyWebsite"
            name="companyWebsite"
            tabIndex={-1}
            autoComplete="off"
            value={companyWebsite}
            onChange={(e) => setCompanyWebsite(e.target.value)}
          />
        </div>
        {SITE_KEY ? <div className="cf-turnstile mt-4" data-sitekey={SITE_KEY} /> : null}
        {error ? (
          <p role="alert" className="mt-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </Card>
      <Button type="submit" variant="primary" disabled={busy} className="min-h-12 w-full">
        {busy ? "Creando…" : "Crear cuenta"}
      </Button>
    </form>
  );
}
