/**
 * Normalise a guest phone number to E.164 ("+919347328773"), or null when it
 * cannot be one. This is an India-based operation, so a bare 10-digit number
 * is Indian, a leading trunk 0 is dropped, and 0091… is the same as +91….
 * Other numbers must carry their country code (with + or 00), or be long
 * enough that they can only already include it.
 */
export function normalizePhoneE164(raw: string): string | null {
  const cleaned = (raw ?? "").trim().replace(/[\s().-]/g, "");
  if (!cleaned) return null;

  let digits: string;
  let international = false;
  if (cleaned.startsWith("+")) {
    digits = cleaned.slice(1);
    international = true;
  } else if (cleaned.startsWith("00")) {
    digits = cleaned.slice(2);
    international = true;
  } else {
    digits = cleaned;
  }
  if (!/^\d+$/.test(digits)) return null;

  if (!international) {
    if (digits.length === 10) digits = `91${digits}`;
    else if (digits.length === 11 && digits.startsWith("0")) digits = `91${digits.slice(1)}`;
    else if (digits.length < 11) return null; // too short to include a country code
    // 11–15 digits without a +: already carries a country code (e.g. 91…).
  }
  // E.164: country code never starts with 0, at most 15 digits total.
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  // An Indian number is exactly +91 and 10 digits; +91 0… is a trunk-zero typo.
  if (digits.startsWith("91")) {
    const national = digits.slice(2).replace(/^0/, "");
    if (national.length !== 10) return null;
    digits = `91${national}`;
  }
  return `+${digits}`;
}

/** Manual fallback when automatic WhatsApp sending is not set up: opens the
 *  staff member's own WhatsApp with the message ready to send. */
export function whatsappLink(phone: string, message: string): string | null {
  const e164 = normalizePhoneE164(phone);
  if (!e164) return null;
  return `https://wa.me/${e164.slice(1)}?text=${encodeURIComponent(message)}`;
}
