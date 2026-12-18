// Shared helpers for hook scripts. Hooks receive a JSON payload on stdin and
// answer with JSON on stdout (exit 0) — see https://code.claude.com/docs/en/hooks
export async function readInput() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  try {
    return JSON.parse(raw || "{}");
  } catch {
    return {};
  }
}

export function respond(obj) {
  process.stdout.write(JSON.stringify(obj));
  process.exit(0);
}

export const toPosix = (p = "") => String(p).replace(/\\/g, "/");

/** Luhn checksum: separates real card numbers from arbitrary long digit runs (ids, timestamps). */
export function luhn(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

/** True when the text contains a 13–19 digit sequence that passes Luhn. */
export function containsCardNumber(text) {
  for (const m of String(text).matchAll(/\b(?:\d[ -]?){12,18}\d\b/g)) {
    const digits = m[0].replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) return true;
  }
  return false;
}
