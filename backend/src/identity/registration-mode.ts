/**
 * Registration mode. By default a signup is "normal": email + password, the
 * business is created active right away and the caller gets a session. No
 * email verification and no admin approval, so no SMTP and no captcha are needed.
 *
 * The old verify-then-approve flow only runs when REGISTRATION_REQUIRE_APPROVAL
 * is explicitly "true" AND outgoing mail can really be sent (MAIL_HOST + MAIL_FROM;
 * automated tests with NODE_ENV=test capture mail instead). With the flag on but
 * no mail, signups stay immediate: they never fail with MAIL_NOT_CONFIGURED.
 */
export function registrationRequiresApproval(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.REGISTRATION_REQUIRE_APPROVAL?.trim().toLowerCase() !== "true") return false;
  const mailConfigured = Boolean(env.MAIL_HOST?.trim() && env.MAIL_FROM?.trim());
  return mailConfigured || env.NODE_ENV === "test";
}
