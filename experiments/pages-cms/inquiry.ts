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
// review #415 Low: no ? # & % either — a mailto: must not gain headers (?…&…), be cut short (#) or carry escapes (%)
export const EMAIL = /^[^\s@<>"'()\\,;:?#&%]+@[^\s@<>"'()\\,;:?#&%]+\.[^\s@<>"'()\\,;:?#&%]+$/;
export const LINE_ID = /^@[A-Za-z0-9._-]{2,40}$/;

export type InquiryLink = { kind: "tel" | "mail" | "line"; href: string; label: string; text: string };

/**
 * The national number (no trunk 0) of a Japanese phone number as the model stores it (normalizePhone: ASCII digits,
 * - ( ) spaces, an optional leading +81): "03-1234-5678" → "312345678"; "+81 3-1234-5678" and "+81 (0)3-1234-5678"
 * → "312345678" (review #415 Medium: the trunk 0 in brackets after +81 is dropped, as phoneOk does). null otherwise.
 * phoneOk (content-model.ts) uses the same rule, so a number the model accepts always gets the right tel: href.
 */
export function nationalNumber(phone: string): string | null {
  const s = phone.trim();
  if (s.startsWith("+81")) {
    const d = s.slice(3).replace(/^[ -]?\(0\)/, "").replace(/[^0-9]/g, "");
    return /^[1-9]\d{8,9}$/.test(d) ? d : null;
  }
  const d = s.replace(/[^0-9]/g, "");
  return /^0\d{9,10}$/.test(d) && !/^0+$/.test(d) ? d.slice(1) : null;
}

/** tel: href (+81 and the national number, digits only); null for a number that is not a Japanese one. */
export function telHref(phone: string): string | null {
  const n = nationalNumber(phone);
  return n ? `tel:+81${n}` : null;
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
// (no trunk 0 after +81: "tel:+810…" is wrong)
export const TEL_HREF = /^tel:\+81[1-9]\d{8,9}$/;
// (one optional subject; no second header (&), no fragment (#))
export const MAILTO_HREF = /^mailto:[^\s@<>"'()\\,;:?#&%]+@[^\s@<>"'()\\,;:?#&%]+\.[^\s@<>"'()\\,;:?#&%]+(\?subject=[^\s"'<>&#]*)?$/;
export const LINE_HREF = /^https:\/\/line\.me\/R\/ti\/p\/%40[A-Za-z0-9._-]{2,40}$/;
