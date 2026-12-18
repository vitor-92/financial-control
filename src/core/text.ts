/** Lowercase, strip accents, collapse whitespace. Used for matching, never for display. */
export function normalizeText(input: string | null | undefined): string {
  return (input ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Stable key that identifies "the same merchant" across transactions:
 * "PAG*IFOOD 23/11 SAO PAULO" and "IFOOD *IFOOD" → "ifood".
 */
export function merchantKey(description: string | null | undefined): string {
  const tokens = normalizeText(description)
    .replace(/\b(pag|pg|pagto|pagamento|compra|deb|debito|cred|credito|pix|ted|doc|parc(ela)?|int|tar)\b\*?/g, " ")
    .replace(/[*#/\\|_.,:;()\[\]-]/g, " ")
    .replace(/\b\d+[a-z]*\b/g, " ") // dates, ids, installments "02/10", "12x"
    .replace(/\b(sao paulo|rio de janeiro|belo horizonte|curitiba|br|bra|brasil|ltda|sa|me|eireli)\b/g, " ")
    .split(" ")
    .filter((t) => t.length > 1);
  const unique = tokens.filter((t, i) => tokens.indexOf(t) === i);
  return unique.slice(0, 3).join(" ");
}

/** Title-case a raw bank description for display ("IFOOD *RESTAURANTE" → "Ifood Restaurante"). */
export function prettifyDescription(input: string): string {
  const cleaned = input.replace(/\s+/g, " ").replace(/\*/g, " ").trim();
  if (cleaned !== cleaned.toUpperCase()) return cleaned; // already mixed case: respect it
  return cleaned
    .toLowerCase()
    .split(" ")
    .filter(Boolean)
    .map((w) => (w.length <= 2 ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}
