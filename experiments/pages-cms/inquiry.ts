/**
 * The standard inquiry paths (owner 2026-11-29, seo-standard.md §9, seo-keyword-and-inquiry-standard.md §2): phone,
 * email and LINE as plain links built from the shop's own fields — no LINE script or image, no form service.
 *
 *   phone  <a href="tel:+81…">as entered</a> — href: the digits of shop.phone with the leading 0 replaced by +81
 *          (a number that is not a Japanese 10 / 11 digit number keeps no link: shown as text)
 *   email  mailto:{address}?subject={「お問い合わせ（店名）」 URL-encoded} — optional field shop.email
 *   LINE   https://line.me/R/ti/p/%40{ID} — the official "Share your LINE Official Account" form (LINE Developers,
 *          https://developers.line.biz/en/docs/messaging-api/sharing-bot/, read 2026-11-29); optional field shop.lineId,
 *          the account's LINE ID with its @ (the exact character rules of a LINE ID are not documented there:
 *          LINE_ID is a safe set, unverified)
 *
 * Only what the shop filled in is shown. A fictional site gets none (its page keeps "no inquiries").
 */
export const EMAIL = /^[^\s@<>"'()\\,;:]+@[^\s@<>"'()\\,;:]+\.[^\s@<>"'()\\,;:]+$/;
export const LINE_ID = /^@[A-Za-z0-9._-]{2,40}$/;

export type InquiryLink = { kind: "tel" | "mail" | "line"; href: string; label: string; text: string };

/** tel: href from a phone as the model stores it (normalizePhone: ASCII digits, - ( ) spaces, an optional leading +). */
export function telHref(phone: string): string | null {
  const digits = phone.replace(/[^\d+]/g, "");
  if (/^0\d{9,10}$/.test(digits)) return `tel:+81${digits.slice(1)}`;
  if (/^\+81\d{9,10}$/.test(digits)) return `tel:${digits}`;
  return null;
}
export const mailHref = (email: string, shopName: string) => `mailto:${email}?subject=${encodeURIComponent(`お問い合わせ（${shopName}）`)}`;
export const lineHref = (lineId: string) => `https://line.me/R/ti/p/${encodeURIComponent(lineId)}`;

/** The links to show, in the standard order (phone, LINE, email); none for a fictional site. */
export function inquiryLinks(shop: { name: string; phone: string; email?: string | undefined; lineId?: string | undefined }, fictional: boolean): InquiryLink[] {
  if (fictional) return [];
  const out: InquiryLink[] = [];
  const tel = shop.phone ? telHref(shop.phone) : null;
  if (tel) out.push({ kind: "tel", href: tel, label: "電話で相談", text: shop.phone });
  if (shop.lineId && LINE_ID.test(shop.lineId)) out.push({ kind: "line", href: lineHref(shop.lineId), label: "LINE で相談", text: shop.lineId });
  if (shop.email && EMAIL.test(shop.email)) out.push({ kind: "mail", href: mailHref(shop.email, shop.name), label: "メールで相談", text: shop.email });
  return out;
}

/** The pre-publication check's rules for these links (seo-check.ts). */
export const TEL_HREF = /^tel:\+81\d{9,10}$/;
export const MAILTO_HREF = /^mailto:[^\s@<>"'()\\,;:?]+@[^\s@<>"'()\\,;:?]+\.[^\s@<>"'()\\,;:?]+(\?subject=[^\s"'<>]*)?$/;
export const LINE_HREF = /^https:\/\/line\.me\/R\/ti\/p\/%40[A-Za-z0-9._-]{2,40}$/;
