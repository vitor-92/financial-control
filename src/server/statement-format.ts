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

const fold = (value: string) => value.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\s*\(.*\)$/, "").replace(/[_\s]+/g, " ");

/** Header names used by Brazilian banks and cards, in order of preference. */
const COLUMN_NAMES = {
  date: ["data", "data lancamento", "data do lancamento", "data da compra", "data de compra", "data movimento", "data transacao", "date"],
  description: ["descricao", "historico", "lancamento", "estabelecimento", "titulo", "title", "description", "detalhes"],
  amount: ["valor", "valor em r$", "valor r$", "amount", "quantia"],
  id: ["id", "identificador"],
  notes: ["notas", "observacao", "observacoes"],
} as const;
type ColumnName = keyof typeof COLUMN_NAMES;

function locateColumns(cells: string[]): Record<ColumnName, number> | null {
  const names = cells.map(fold);
  const found = Object.fromEntries(
    Object.entries(COLUMN_NAMES).map(([key, aliases]) => [key, aliases.map((alias) => names.indexOf(alias)).find((i) => i >= 0) ?? -1]),
  ) as Record<ColumnName, number>;
  return found.date >= 0 && found.description >= 0 && found.amount >= 0 ? found : null;
}

/** ISO or Brazilian day-first dates; an optional time is ignored. */
function csvDate(value: string): string {
  const day = value.trim().split(/[ T]/)[0]!;
  const brazilian = /^(\d{2})[/.-](\d{2})[/.-](\d{4})$/.exec(day);
  return brazilian ? `${brazilian[3]}-${brazilian[2]}-${brazilian[1]}` : day;
}

const cleanAmount = (value: string) => value.replace(/[\s\u00a0]|R\$/gi, "").replace("\u2212", "-");

/**
 * "1.234" is a thousand in one file and 1,23 in another. The decimal separator is therefore
 * decided once for the whole column, from values that can only be read one way.
 */
function decimalSeparator(values: string[]): "," | "." {
  const comma = values.some((v) => /,\d{1,2}$/.test(v));
  const dot = values.some((v) => /\.\d{1,2}$/.test(v));
  if (comma && dot) throw new Error("O arquivo mistura vírgula e ponto como separador de centavos.");
  if (!comma && !dot && values.some((v) => /[.,]/.test(v))) {
    throw new Error("Valores ambíguos: use duas casas de centavos (ex.: 1.234,00).");
  }
  return dot ? "." : ",";
}

function csvAmount(value: string, decimal: "," | "."): number {
  const thousands = decimal === "," ? "." : ",";
  if (value.includes(thousands)) {
    const grouped = new RegExp(`^[+-]?\\d{1,3}(\\${thousands}\\d{3})+(\\${decimal}\\d+)?$`);
    if (!grouped.test(value)) throw new Error("Valor inválido.");
  }
  return amountInCents(value.replaceAll(thousands, ""));
}

function readCsv(input: string, delimiter: string): string[][] {
  return parse(input, {
    bom: true, delimiter, skip_empty_lines: true, relax_column_count: true,
    record_delimiter: ["\r\n", "\n", "\r"], max_record_size: 100_000,
  }) as string[][];
}

/** Banks print the account and period above the table, so the header may not be the first line. */
const HEADER_SEARCH_LINES = 20;

function parseCsv(input: string, targetCurrency: string): StatementRow[] {
  let table: string[][] | undefined;
  let headerIndex = -1;
  let columns: Record<ColumnName, number> | null = null;
  for (const delimiter of [";", ",", "\t"]) {
    let candidate: string[][];
    try {
      candidate = readCsv(input, delimiter);
    } catch {
      continue; // malformed for this delimiter; another one may fit
    }
    if (candidate[0]?.[0] === "orca_version") {
      if (candidate[0].join(",") !== nativeColumns.join(",")) throw new Error("Colunas CSV do aplicativo incompatíveis.");
      const rows = candidate.slice(1);
      requireRows(rows.length);
      return rows.map((row, index) => withLine(index, () => {
        if (row.length !== nativeColumns.length) throw new Error("quantidade de colunas inválida.");
        return parseNativeCsv(row);
      }));
    }
    headerIndex = candidate.slice(0, HEADER_SEARCH_LINES).findIndex((row) => locateColumns(row));
    if (headerIndex >= 0) {
      table = candidate;
      columns = locateColumns(candidate[headerIndex]!);
      break;
    }
  }
  if (!table || !columns) {
    throw new Error("Não encontrei as colunas de data, descrição e valor neste CSV.");
  }

  const header = table[headerIndex]!;
  const rows = table.slice(headerIndex + 1);
  requireRows(rows.length);
  const at = columns;
  const cell = (row: string[], name: ColumnName) => (at[name] >= 0 ? row[at[name]]?.trim() || undefined : undefined);
  const amounts = rows.map((row) => cleanAmount(cell(row, "amount") ?? ""));
  const decimal = decimalSeparator(amounts);
  // Nubank's card export ("date,title,amount") lists purchases as positive numbers.
  const cardExport = header.map(fold).join(",") === "date,title,amount";

  const occurrences = new Map<string, number>();
  return rows.map((row, index) => withLine(index, () => {
    if (row.length !== header.length) throw new Error("quantidade de colunas diferente do cabeçalho.");
    const description = cell(row, "description");
    const date = csvDate(cell(row, "date") ?? "");
    const parsed = csvAmount(amounts[index]!, decimal);
    const amountCents = cardExport ? 0 - parsed : parsed;
    const notes = cell(row, "notes");
    const entry = cell(row, "id");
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
