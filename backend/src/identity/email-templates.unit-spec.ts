import {
  MAIL_PRODUCT_NAME,
  MAIL_TAGLINE,
  adminNoticeMail,
  alreadyRegisteredMail,
  approvedMail,
  expiredMail,
  rejectedMail,
  verificationMail,
  waitingReviewMail,
} from "./email-templates";

const ENV = { APP_PUBLIC_URL: "https://ventika.app/" } as NodeJS.ProcessEnv;

describe("email templates (VENTIKA brand)", () => {
  const mails = {
    verification: verificationMail("Ana", "tok", ENV),
    waiting: waitingReviewMail("Ana"),
    admin: adminNoticeMail("Ana", "ana@example.com", ENV, "Tienda"),
    approved: approvedMail("Ana", ENV),
    rejected: rejectedMail("Ana", "nota"),
    expired: expiredMail("Ana", ENV),
    already: alreadyRegisteredMail(ENV),
  };

  it("the product name is VENTIKA and no mail says Dulce Calle or Sistema de gestión", () => {
    expect(MAIL_PRODUCT_NAME).toBe("VENTIKA");
    for (const m of Object.values(mails)) {
      const all = `${m.subject}\n${m.text}\n${m.html}`;
      expect(all).not.toMatch(/Dulce Calle|Sistema de gesti/i);
      expect(m.html).toContain(MAIL_TAGLINE);
    }
  });

  it("every html mail carries the PNG lockup by absolute URL (email clients do not render SVG), the alt text and color-scheme", () => {
    for (const k of ["verification", "admin", "approved", "expired", "already"] as const) {
      expect(mails[k].html).toContain('src="https://ventika.app/brand/ventika-logo-email.png"');
    }
    for (const m of Object.values(mails)) {
      expect(m.html).toContain('alt="VENTIKA"');
      expect(m.html).toContain('name="color-scheme"');
      expect(m.html).not.toContain(".svg");
    }
  });

  it("uses the official palette (petrol button on ivory) and never the old brand colours", () => {
    const html = mails.verification.html;
    expect(html).toContain("#F4F1EA");
    expect(html).toContain("#173F3A");
    expect(html).not.toMatch(/#(1a1a1a|d97706|f59e0b)/i);
  });
});
