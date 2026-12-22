/**
 * Registration mode. By default a signup is "normal": email + password, the
 * business is created active right away and the caller gets a session.
 *
 * Production registrations always require platform-admin review. Development
 * and automated tests may explicitly set REGISTRATION_REQUIRE_APPROVAL=false
 * to preserve direct signup in isolated environments. SMTP adds email
 * verification; without SMTP the request enters PENDING_ADMIN_APPROVAL directly.
 */
export function registrationRequiresApproval(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === "production") return true;
  return env.REGISTRATION_REQUIRE_APPROVAL?.trim().toLowerCase() !== "false";
}
