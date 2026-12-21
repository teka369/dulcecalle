"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { ApiError } from "@/data/errors";
import { HttpRepository } from "@/data/http/repository";
import { getPwaAuthSession } from "@/data/http/session";
import { apiBaseUrl } from "@/data/backend";
import { rememberBusinessName } from "@/data/pwa/business-branding";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";

export function StoreLoginForm() {
  const router = useRouter();
  const session = useMemo(() => getPwaAuthSession(), []);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const [memberships, setMemberships] = useState<
    Array<{ businessId: string; business: { name: string } }>
  >([]);

  function fail(message: string) {
    setError(message);
    setBusy(false);
    // Keep focus on the form (the submit button was disabled while loading).
    requestAnimationFrame(() => emailRef.current?.focus());
  }

  async function onSubmit(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    setError(null);
    const base = apiBaseUrl();
    if (!base) {
      fail("El servidor no está configurado.");
      return;
    }
    setBusy(true);
    try {
      const repo = new HttpRepository(base, session);
      const result = await repo.auth.login(email, password);
      // Keep the membership names on this device: last-resort business name
      // when GET /v1/business fails and nothing is cached (Inicio header).
      for (const m of result.memberships) rememberBusinessName(m.businessId, m.business.name);
      if (result.memberships.length > 1 && !session.businessId) {
        setMemberships(
          result.memberships.map((m) => ({
            businessId: m.businessId,
            business: { name: m.business.name },
          })),
        );
        setBusy(false);
        return;
      }
      router.replace("/");
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      fail(
        code === "EMAIL_NOT_VERIFIED"
          ? "Confirma tu correo antes de entrar. Revisa tu bandeja."
          : code === "PENDING_APPROVAL"
            ? "Tu correo está confirmado. Falta la aprobación de un administrador."
            : code === "REGISTRATION_REJECTED"
              ? "Esta solicitud no fue aprobada."
              : code === "REGISTRATION_EXPIRED"
                ? "La solicitud venció. Puedes registrarte de nuevo."
                : e instanceof ApiError && (e.status === 401 || e.code === "UNAUTHORIZED")
                  ? "Correo o contraseña incorrectos."
                  : e instanceof Error
                    ? e.message
                    : "No pudimos entrar.",
      );
    }
  }

  function pickBusiness(businessId: string) {
    session.selectBusiness(businessId);
    router.replace("/");
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => void onSubmit(e)} noValidate>
      <Card>
        <label className="text-sm font-medium" htmlFor="store-email">
          Correo
        </label>
        <Input
          id="store-email"
          type="email"
          value={email}
          ref={emailRef}
          onChange={(e) => {
            setEmail(e.target.value);
            setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "store-login-error" : undefined}
          className="mt-2"
          autoComplete="email"
          autoFocus
        />
        <label className="mt-4 block text-sm font-medium" htmlFor="store-password">
          Contraseña
        </label>
        <Input
          id="store-password"
          type="password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "store-login-error" : undefined}
          className="mt-2"
          autoComplete="current-password"
        />
        {error && (
          <p id="store-login-error" role="alert" className="mt-2 text-sm text-danger">
            {error}
          </p>
        )}
      </Card>

      {memberships.length > 0 ? (
        <Card>
          <p className="text-sm font-medium">Elige un negocio</p>
          <ul className="mt-3 flex flex-col gap-2">
            {memberships.map((m) => (
              <li key={m.businessId}>
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => pickBusiness(m.businessId)}
                  className="w-full"
                >
                  {m.business.name}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <Button
          type="submit"
          variant="primary"
          disabled={busy}
          className="min-h-12 w-full"
        >
          {busy ? "Entrando…" : "Entrar a la tienda"}
        </Button>
      )}
    </form>
  );
}
