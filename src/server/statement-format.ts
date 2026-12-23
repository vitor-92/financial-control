import { createHash } from "node:crypto";
import { parse } from "csv-parse/sync";
import { z } from "zod";
import type { Transaction } from "@/db/schema";

export const MAX_STATEMENT_BYTES = 10 * 1024 * 1024;
const MAX_ROWS = 20_000;
const timestamp = z.string().max(100);
const text = z.string().max(4000);
const nonEmpty = text.min(1);
const currency = z.string().regex(/^[A-Z]{3}$/);
const identity = z.string().max(4000).min(1);
const source = z.enum(["ofx", "csv"]);
const int = z.number().int();

const details = z.object({
  date: z.iso.date(),
  description: nonEmpty,
  amountCents: int,
  currency,
  descriptionRaw: text.nullable().optional(),
  merchantName: text.nullable().optional(),
  status: z.enum(["PENDING", "POSTED"]).optional(),
  pluggyCategoryId: text.nullable().optional(),
  pluggyCategory: text.nullable().optional(),
  categoryId: text.nullable().optional(),
  categorySource: z.enum(["pluggy", "rule", "user", "default"]).optional(),
  isExcluded: z.boolean().optional(),
  needsReview: z.boolean().optional(),
  installmentNumber: int.nullable().optional(),
  totalInstallments: int.nullable().optional(),
  notes: text.nullable().optional(),
  createdAt: timestamp.optional(),
  updatedAt: timestamp.optional(),
  id: identity.optional(),
  importFormat: source.optional(),
  importReference: identity.optional(),
});

export type StatementRow = z.infer<typeof details>;
export type StatementFormat = z.infer<typeof source>;

const nativeColumns = [
  "orca_version", "id", "account_id", "date", "description", "description_raw", "merchant_name",
  "amount_cents", "currency", "status", "pluggy_category_id", "pluggy_category", "category_id",
  "category_source", "is_excluded", "needs_review", "installment_number", "total_installments",
  "notes", "created_at", "updated_at", "import_format", "import_reference",
] as const;

function requireRows(length: number) {
  if (length > MAX_ROWS) throw new Error("Arquivo excede o limite de 20 mil lançamentos.");
}

function amountInCents(decimal: string) {
  const match = /^([+-]?)(\d{1,16})(?:([.,])(\d{1,12}))?$/.exec(decimal.trim());
  if (!match) throw new Error("Valor inválido. Use um decimal sem separador de milhares.");
  const fraction = (match[4] ?? "").padEnd(2, "0");
  if (/[1-9]/.test(fraction.slice(2))) throw new Error("Valor tem fração de centavo.");
  const cents = BigInt(match[2]!) * 100n + BigInt(fraction.slice(0, 2));
  const signed = Number(match[1] === "-" ? -cents : cents);
  if (!Number.isSafeInteger(signed)) throw new Error("Valor fora do intervalo de centavos.");
  return signed;
}

function safeCell(value: string | boolean | number | null): string {
  if (value === null) return "~";
  const text = String(typeof value === "boolean" ? Number(value) : value);
  if (typeof value !== "string") return text;
  if (text.startsWith("~")) return "~" + text;
  return /^[\s]*[=+\-@\t\r]/.test(text) || text.startsWith("'") ? "'" + text : text;
}

function nativeText(value: string): string | null {
  if (value === "~") return null;
  return value.startsWith("~~") || value.startsWith("'") ? value.slice(1) : value;
}

function cellInteger(value: string) {
  if (!/^-?\d+$/.test(value)) throw new Error("Campo de centavos ou inteiro inválido.");
  return Number(value);
}

function nativeBoolean(value: string) {
  if (value !== "0" && value !== "1") throw new Error("Indicador CSV inválido.");
  return value === "1";
}

function parseNativeCsv(row: string[]) {
  const [
    version, id, account, date, description, raw, merchant, amount, code, status,
    pluggyId, pluggyCategory, categoryId, categorySource, excluded, review, installment,
    installments, notes, created, updated, importFormat, importReference,
  ] = row as [string, string, string, string, string, string, string, string, string, string,
    string, string, string, string, string, string, string, string, string, string,
    string, string, string];
  if (version !== "1") throw new Error("Versão CSV não reconhecida.");
  if (!nativeText(account)) throw new Error("Conta de origem ausente no CSV.");
  const format = nativeText(importFormat);
  const reference = nativeText(importReference);
  if ((format === null) !== (reference === null)) throw new Error("Identidade de importação incompleta.");
  return details.parse({
    id: nativeText(id), date, description: nativeText(description), descriptionRaw: nativeText(raw),
    merchantName: nativeText(merchant), amountCents: cellInteger(amount), currency: code,
    status, pluggyCategoryId: nativeText(pluggyId), pluggyCategory: nativeText(pluggyCategory),
    categoryId: nativeText(categoryId), categorySource, isExcluded: nativeBoolean(excluded),
    needsReview: nativeBoolean(review), installmentNumber: installment === "~" ? null : cellInteger(installment),
    totalInstallments: installments === "~" ? null : cellInteger(installments), notes: nativeText(notes),
    createdAt: nativeText(created), updatedAt: nativeText(updated),
    importFormat: format ?? undefined, importReference: reference ?? undefined,
  });
}

function parseCsv(input: string, targetCurrency: string): StatementRow[] {
  const firstLine = input.split(/\r\n?|\n/, 1)[0] ?? "";
  const delimiter = firstLine.includes(";") ? ";" : ",";
  const [header, ...rows] = parse(input, {
    bom: true,
    delimiter,
    skip_empty_lines: true,
    record_delimiter: ["\r\n", "\n", "\r"],
    max_record_size: 100_000,
  }) as string[][];
  requireRows(rows.length);
  if (header?.[0] === "orca_version") {
    if (header.join(",") !== nativeColumns.join(",")) throw new Error("Colunas CSV do aplicativo incompatíveis.");
    return rows.map((row, index) => withLine(index, () => parseNativeCsv(row)));
  }

  if (!header) throw new Error("Arquivo CSV vazio.");
  const columns = header.map((column) => column.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, ""));
  const required = ["data", "descricao", "valor"];
  if (!required.every((column) => columns.includes(column)) || new Set(columns).size !== columns.length) {
    throw new Error("Use as colunas data, descricao e valor. As colunas id e notas são opcionais.");
  }

  const occurrences = new Map<string, number>();
  return rows.map((row, index) => withLine(index, () => {
    const field = (name: string) => row[columns.indexOf(name)]?.trim() || undefined;
    const description = field("descricao");
    const date = field("data");
    const amountCents = amountInCents(field("valor") ?? "");
    const notes = field("notas");
    const entry = field("id");
    const digest = createHash("sha256").update(JSON.stringify([date, description, amountCents, notes])).digest("hex");
    const occurrence = (occurrences.get(digest) ?? 0) + 1;
    occurrences.set(digest, occurrence);
    return details.parse({
      date, description, amountCents, currency: targetCurrency, notes,
      importFormat: "csv", importReference: entry ? "id:" + entry : `row:${digest}:${occurrence}`,
    });
  }));
}

function withLine<T>(index: number, operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    const message = error instanceof z.ZodError ? "campos inválidos." : (error as Error).message;
    throw new Error(`Registro ${index + 1}: ${message}`);
  }
}

function parseOfx(input: string): StatementRow[] {
  const lists = input.split(/<BANKTRANLIST\s*>/i);
  if (lists.length !== 2 || !/<\/BANKTRANLIST\s*>/i.test(lists[1]!)) {
    throw new Error("Selecione um extrato OFX bancário ou de cartão com uma conta.");
  }
  const records = lists[1]!.split(/<\/BANKTRANLIST\s*>/i, 1)[0]!.split(/<STMTTRN\s*>/i).slice(1);
  requireRows(records.length);
  const code = ofxField(lists[0]!, "CURDEF");
  const accountRef = ["BANKID", "BRANCHID", "ACCTID"].map((tag) => ofxField(lists[0]!, tag) ?? "");
  return records.map((record, index) => withLine(index, () => {
    if (!/<\/STMTTRN\s*>/i.test(record)) throw new Error("Lançamento OFX incompleto.");
    const fitid = ofxField(record, "FITID");
    const timestamp = ofxField(record, "DTPOSTED");
    const day = /^(\d{4})(\d{2})(\d{2})/.exec(timestamp ?? "");
    if (!fitid || !day) throw new Error("FITID ou data ausente no OFX.");
    const name = ofxField(record, "NAME");
    const memo = ofxField(record, "MEMO");
    return details.parse({
      date: `${day[1]}-${day[2]}-${day[3]}`,
      description: name || memo,
      notes: name && memo ? memo : undefined,
      merchantName: name,
      amountCents: amountInCents(ofxField(record, "TRNAMT") ?? ""),
      currency: code,
      importFormat: "ofx",
      importReference: JSON.stringify([...accountRef, fitid]),
    });
  }));
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function ofxField(record: string, tag: string): string | undefined {
  const value = new RegExp(`<${tag}\\s*>([^<\\r\\n]+)`, "i").exec(record)?.[1]?.trim();
  return value?.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, token: string) => {
    if (token[0] !== "#") return entities[token.toLowerCase()]!;
    const hexadecimal = /^#x/i.test(token);
    const point = Number.parseInt(token.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
    return point <= 0x10ffff ? String.fromCodePoint(point) : "\uFFFD";
  }) || undefined;
}

export function parseStatement(bytes: Uint8Array, format: StatementFormat, targetCurrency: string) {
  if (bytes.byteLength > MAX_STATEMENT_BYTES) throw new Error("Use um arquivo de até 10 MiB.");
  let input;
  try {
    input = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    input = new TextDecoder("windows-1252").decode(bytes);
  }
  return format === "csv" ? parseCsv(input, targetCurrency) : parseOfx(input);
}

export function exportStatement(rows: Transaction[]) {
  const line = (cells: (string | boolean | number | null)[]) =>
    cells.map((cell) => '"' + safeCell(cell).replaceAll('"', '""') + '"').join(";");
  return "\uFEFF" + nativeColumns.join(";") + "\r\n" + rows.map((row) => line([
    1, row.id, row.accountId, row.date, row.description, row.descriptionRaw, row.merchantName,
    row.amountCents, row.currency, row.status, row.pluggyCategoryId, row.pluggyCategory,
    row.categoryId, row.categorySource, row.isExcluded, row.needsReview, row.installmentNumber,
    row.totalInstallments, row.notes, row.createdAt, row.updatedAt, row.importFormat, row.importReference,
  ])).join("\r\n") + "\r\n";
}
