"use client";

import { errorText } from "@/domain/ux/user-message";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";
import { SectionHead } from "@/components/ui/SectionHead";
import { RowGroup, RowGroupNote } from "@/components/ui/RowGroup";
import { Row } from "@/components/ui/Row";
import { AmountField, amountInputInvalid } from "@/components/ui/AmountField";
import { ChoiceSegmented } from "@/components/ui/ChoiceSegmented";
import { StateBlock } from "@/components/ui/StateBlock";
import { SkeletonHero, SkeletonSheet } from "@/components/ui/Skeleton";
import { ActionBar } from "@/components/ui/ActionBar";
import { kindLabel, moveSign, shortDay } from "@/components/cash/cash";
import { formatCop } from "@/domain/money";
import { unresolvedMarkText } from "@/components/cash/unresolved-mark";
import { getPwaApi } from "@/data/pwa/api";
import { carryCashWithOfflineFallback } from "@/data/pwa/offline-operations";
import { carryCountedEfectivo, normalizeSessionDetail } from "@/components/cash/gestionar-offline";

type Detail = {
  id: string;
  localDate: string;
  openingFloat: number;
  openingFloatKnown?: boolean;
  carriedEfectivo?: number;
  expectedEfectivo: number | null;
  expectedNequi: number;
  moveCount: number;
  laterActivity: boolean;
  canCountClose: boolean;
  requiresCarry: boolean;
  hasLaterOpenSession: boolean;
  regularized: boolean;
  closeMode: string | null;
  note: string | null;
  unresolvedCount?: number | null;
  unresolvedAmount?: number | null;
  moves: Array<{ id: string; kind: string; method: string; amount: number; direction: string; occurredOn: string }>;
  stampedMoves: Array<{ id: string; kind: string; method: string; amount: number; direction: string; occurredOn: string }>;
};

export default function GestionarCajaDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [counted, setCounted] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<"contar" | "saldo" | null>(null);
  const closeRequestIdRef = useRef<string | null>(null);
  const carryRequestIdRef = useRef<string | null>(null);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  function load() {
    setLoadError(null);
    void getPwaApi()
      .cash.session(params.id)
      .then((row) => {
        const d = normalizeSessionDetail<Detail>(row);
        setDetail(d);
        // B9: prefill the counted field with the expected cash (user can edit it).
        setCounted((prev) =>
          prev === "" && d.expectedEfectivo != null && Number.isFinite(d.expectedEfectivo)
            ? String(Math.max(0, Math.round(d.expectedEfectivo)))
            : prev,
        );
      })
      .catch((e: unknown) => setLoadError(errorText(e, "No se pudo cargar.")));
  }

  async function closeCounted() {
    if (amountInputInvalid()) return; // a rejected amount is on screen: never send
    setBusy(true);
    setError(null);
    try {
      if (!closeRequestIdRef.current) closeRequestIdRef.current = crypto.randomUUID();
      await getPwaApi().cash.close(params.id, Number(counted), closeRequestIdRef.current);
      router.push("/mas/caja/gestionar");
    } catch (e) {
      setError(errorText(e, "No se pudo cerrar."));
    } finally {
      setBusy(false);
    }
  }

  async function carry(mode: "counted" | "assumed") {
    if (mode === "counted" && amountInputInvalid()) return; // never send a rejected amount
    const countedEfectivo = carryCountedEfectivo(mode, counted);
    if (countedEfectivo === null) {
      setError("Escribe cuánto efectivo había.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (!carryRequestIdRef.current) carryRequestIdRef.current = crypto.randomUUID();
      await carryCashWithOfflineFallback(params.id, { mode, countedEfectivo }, carryRequestIdRef.current);
      router.push("/mas/caja");
    } catch (e) {
      setError(errorText(e, "No se pudo pasar el saldo."));
    } finally {
      setBusy(false);
    }
  }

  if (!detail && loadError) {
    return (
      <div className="flex flex-col gap-4">
        <HeroBlock size="compact" back={{ href: "/mas/caja/gestionar", label: "Volver a Gestionar cajas" }} title="Caja" />
        <Sheet>
          <StateBlock
            kind="error"
            title="No se pudo cargar."
            body={loadError}
            action={
              <button type="button" onClick={load} className="inline-flex min-h-11 items-center justify-center rounded-[var(--r-md)] bg-cta px-4 text-sm font-semibold text-cta-fg">
                Reintentar
              </button>
            }
          />
        </Sheet>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="flex flex-col">
        <SkeletonHero title="Caja" />
        <SkeletonSheet rows={3} />
      </div>
    );
  }

  const choice = mode ?? (detail.canCountClose ? "contar" : "saldo");
  const saldoLabel = detail.requiresCarry ? "Cerrar por paso de saldo" : "Continuar saldo";
  const moveRows = (list: Detail["moves"]) =>
    list.map((move) => {
      const sg = moveSign(move);
      return (
        <Row
          key={move.id}
          title={`${kindLabel(move.kind)} · ${move.method}`}
          meta={shortDay(move.occurredOn)}
          trailing={
            <>
              <span className={`text-[15px] font-semibold tabular-nums ${sg.tone === "ok" ? "text-ok" : "text-danger"}`}>
                {sg.sign} {formatCop(move.amount)}
              </span>
              <span className="text-xs text-ink-muted">{sg.word}</span>
            </>
          }
        />
      );
    });

  return (
    <div className="flex flex-col pb-[calc(var(--actionbar-h)+var(--nav-h)+1.5rem)]">
      <HeroBlock
        size="medium"
        back={{ href: "/mas/caja/gestionar", label: "Volver a Gestionar cajas" }}
        title={`Caja del ${shortDay(detail.localDate)}`}
        subtitle={`Base de efectivo ${detail.openingFloatKnown === false ? "por establecer" : formatCop(detail.openingFloat + (detail.carriedEfectivo ?? 0))} · ${detail.moveCount} movimientos`}
      >
        <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-on-hero-muted">Esperado efectivo</p>
        <p className="mt-1 text-4xl font-semibold tabular-nums">
          {detail.expectedEfectivo == null ? "Por establecer" : formatCop(detail.expectedEfectivo)}
        </p>
        <p className="mt-1 text-sm text-on-hero-muted">Nequi {formatCop(detail.expectedNequi)}</p>
      </HeroBlock>
      <Sheet>
        {detail.hasLaterOpenSession ? (
          <StateBlock
            kind="offline-miss"
            title="Esta caja tiene una caja posterior abierta."
            body="Su efectivo inicial no se va a sumar."
          />
        ) : null}
        {detail.closeMode === "assumed" && detail.note ? <RowGroupNote>{detail.note}</RowGroupNote> : null}
        {unresolvedMarkText(detail.unresolvedCount, detail.unresolvedAmount) ? (
          <p data-testid="caja-unresolved-mark" className="text-sm font-medium text-danger">
            {unresolvedMarkText(detail.unresolvedCount, detail.unresolvedAmount)}
          </p>
        ) : null}

        {!detail.regularized ? (
          <section className="flex flex-col gap-3">
            <ChoiceSegmented<"contar" | "saldo">
              label="Cómo cerrar"
              options={[
                { id: "contar", label: "Cerrar contando", disabled: !detail.canCountClose },
                { id: "saldo", label: "Continuar saldo" },
              ]}
              value={choice}
              onChange={(id) => {
                if (id === "contar" && !detail.canCountClose) return;
                setMode(id);
              }}
            />
            {!detail.canCountClose ? (
              <p className="text-sm text-ink-muted">Cerrar contando no está disponible: hay que pasar el saldo.</p>
            ) : null}
            {choice === "contar" || !detail.requiresCarry ? (
              <AmountField label="¿Cuánto efectivo había en esta caja?" value={counted} onChange={(v) => { closeRequestIdRef.current = null; carryRequestIdRef.current = null; setCounted(v); }} />
            ) : (
              <p className="text-sm text-ink-muted">
                {detail.expectedEfectivo == null
                  ? "Cerrar por paso de saldo no es un conteo físico. Como no existe una base confiable, el efectivo seguirá sin establecerse hasta que realices un conteo físico."
                  : "Cerrar por paso de saldo no es un conteo físico. Se usa el efectivo esperado como continuidad. La diferencia real se verá cuando cuentes una caja posterior."}
              </p>
            )}
          </section>
        ) : null}

        <section className="flex flex-col gap-2">
          <SectionHead title="Movimientos de esta caja" />
          {detail.moves.length === 0 ? (
            <RowGroupNote>Aún no hay movimientos.</RowGroupNote>
          ) : (
            <RowGroup label="Movimientos de esta caja">{moveRows(detail.moves)}</RowGroup>
          )}
        </section>
        {detail.stampedMoves.length > 0 ? (
          <section className="flex flex-col gap-2">
            <SectionHead title="Esto pasa al continuar el saldo" />
            <RowGroup label="Esto pasa al continuar el saldo">{moveRows(detail.stampedMoves)}</RowGroup>
          </section>
        ) : null}
        {error ? <StateBlock kind="error" title={error} /> : null}
      </Sheet>
      {!detail.regularized ? (
        <ActionBar
          aboveNav
          primary={
            choice === "contar"
              ? { label: "Cerrar contando", onClick: () => void closeCounted(), disabled: carryCountedEfectivo("counted", counted) === null, busy }
              : {
                  label: saldoLabel,
                  onClick: () => void carry(detail.requiresCarry ? "assumed" : "counted"),
                  disabled: carryCountedEfectivo(detail.requiresCarry ? "assumed" : "counted", counted) === null,
                  busy,
                }
          }
        />
      ) : null}
    </div>
  );
}
