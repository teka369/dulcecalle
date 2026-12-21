/** B2 — Spanish labels for the registration history (registration_decision_logs.action). */
export const HISTORY_ACTION_LABEL: Record<string, string> = {
  submitted: "Solicitud enviada",
  resubmitted: "Solicitud enviada de nuevo",
  submitted_for_manual_approval: "Solicitud enviada para revisión manual",
  resubmitted_for_manual_approval: "Solicitud enviada de nuevo para revisión manual",
  resent: "Enlace reenviado",
  email_verified: "Correo confirmado",
  admin_notice_skipped: "Aviso al administrador no enviado (sin buzón configurado)",
  approved: "Aprobada",
  rejected: "Rechazada",
  expired: "Vencida",
  superseded_by_direct_signup: "Reemplazada: la cuenta se creó con el registro directo",
};

export function historyActionLabel(action: string): string {
  return HISTORY_ACTION_LABEL[action] ?? "Otro evento";
}
