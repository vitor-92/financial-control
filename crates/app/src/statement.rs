//! Bank statements: reading CSV and OFX files from Brazilian banks, and the app's own CSV, which
//! carries every field so a round trip loses nothing.

use crate::accounts::get as get_account;
use crate::categories;
use crate::categorize::{categorize, load_rules, target};
use crate::clock::now_iso;
use crate::db::new_id;
use crate::error::{Error, Result, invalid};
use crate::models::{Account, CategorySource, ImportFormat, Source, Status, Transaction, all, first};
use finance_core::dates::is_date;
use finance_core::money::{Cents, MAX_CENTS};
use finance_core::rules::RuleSet;
use finance_core::text::fold;
use rusqlite::{Connection, params};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};

pub const MAX_BYTES: usize = 10 * 1024 * 1024;
const MAX_ROWS: usize = 20_000;
const MAX_TEXT: usize = 4000;
/// Banks print the account and the period above the table.
const HEADER_SEARCH_ROWS: usize = 20;

const NATIVE_COLUMNS: [&str; 23] = [
    "orca_version",
    "id",
    "account_id",
    "date",
    "description",
    "description_raw",
    "merchant_name",
    "amount_cents",
    "currency",
    "status",
    "pluggy_category_id",
    "pluggy_category",
    "category_id",
    "category_source",
    "is_excluded",
    "needs_review",
    "installment_number",
    "total_installments",
    "notes",
    "created_at",
    "updated_at",
    "import_format",
    "import_reference",
];

/// Header names used by Brazilian banks and cards, folded, in order of preference.
const DATE: &[&str] = &[
    "data",
    "data lancamento",
    "data do lancamento",
    "data da compra",
    "data de compra",
    "data movimento",
    "data transacao",
    "date",
];
const DESCRIPTION: &[&str] =
    &["descricao", "historico", "lancamento", "estabelecimento", "titulo", "title", "description", "detalhes"];
const AMOUNT: &[&str] = &["valor", "valor em r$", "valor r$", "amount", "quantia"];
const ID: &[&str] = &["id", "identificador"];
const NOTES: &[&str] = &["notas", "observacao", "observacoes"];

/// A row still without id: it came from a bank, not from the app's own CSV.
fn bank_row(format: ImportFormat, currency: &str) -> Transaction {
    Transaction {
        id: String::new(),
        account_id: String::new(),
        date: String::new(),
        description: String::new(),
        description_raw: None,
        merchant_name: None,
        amount_cents: 0,
        currency: currency.to_owned(),
        status: Status::Posted,
        pluggy_category_id: None,
        pluggy_category: None,
        category_id: None,
        category_source: CategorySource::Default,
        is_excluded: false,
        excluded_by_user: false,
        needs_review: true,
        installment_number: None,
        total_installments: None,
        notes: None,
        import_format: Some(format),
        import_reference: None,
        created_at: String::new(),
        updated_at: String::new(),
    }
}

fn check(row: Transaction) -> Result<Transaction> {
    let texts = [&row.description_raw, &row.merchant_name, &row.notes, &row.import_reference];
    let long = |t: &str| t.chars().count() > MAX_TEXT;
    if !is_date(&row.date) {
        return invalid("data inválida.");
    }
    if row.description.is_empty() {
        return invalid("descrição vazia.");
    }
    if long(&row.description) || texts.into_iter().flatten().any(|t| long(t)) {
        return invalid("texto longo demais.");
    }
    if row.currency.len() != 3 || !row.currency.bytes().all(|b| b.is_ascii_uppercase()) {
        return invalid("moeda inválida.");
    }
    Ok(row)
}

fn numbered<T>(index: usize, result: Result<T>) -> Result<T> {
    result.map_err(|e| Error::Invalid(format!("Registro {}: {e}", index + 1)))
}

fn limit(rows: usize) -> Result<()> {
    if rows > MAX_ROWS { invalid("Arquivo excede o limite de 20 mil lançamentos.") } else { Ok(()) }
}

/// Exact cents from a plain decimal ("-1234,5", "10.00"); a fraction of a cent is refused.
fn exact_cents(text: &str) -> Result<Cents> {
    const INVALID: &str = "valor inválido. Use um decimal sem separador de milhares.";
    let text = text.trim();
    let (negative, digits) = match text.as_bytes().first() {
        Some(b'-') => (true, &text[1..]),
        Some(b'+') => (false, &text[1..]),
        _ => (false, text),
    };
    let (whole, fraction) = digits.split_once(['.', ',']).unwrap_or((digits, "00"));
    let numeric = |t: &str, max: usize| (1..=max).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_digit());
    if !numeric(whole, 16) || !numeric(fraction, 12) {
        return invalid(INVALID);
    }
    let fraction = format!("{fraction:0<2}");
    if fraction[2..].bytes().any(|b| b != b'0') {
        return invalid("valor tem fração de centavo.");
    }
    let cents: Option<i64> = format!("{whole}{}", &fraction[..2]).parse().ok();
    match cents.filter(|c| *c <= MAX_CENTS) {
        Some(cents) => Ok(if negative { -cents } else { cents }),
        None => invalid("valor fora do intervalo aceito."),
    }
}

/// Strict CSV: a malformed file is refused instead of silently merging lines.
fn read_csv(input: &str, delimiter: char) -> Option<Vec<Vec<String>>> {
    let mut rows = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut chars = input.chars().peekable();
    // True right after a closing quote, where only a separator may follow.
    let mut closed = false;
    while let Some(c) = chars.next() {
        match c {
            '"' if field.is_empty() && !closed => loop {
                match chars.next()? {
                    '"' if chars.peek() == Some(&'"') => field.extend(chars.next()),
                    '"' => {
                        closed = true;
                        break;
                    }
                    other => field.push(other),
                }
            },
            '\r' | '\n' => {
                if c == '\r' && chars.peek() == Some(&'\n') {
                    chars.next();
                }
                if !(row.is_empty() && field.is_empty() && !closed) {
                    row.push(std::mem::take(&mut field));
                    rows.push(std::mem::take(&mut row));
                }
                closed = false;
            }
            c if c == delimiter => {
                row.push(std::mem::take(&mut field));
                closed = false;
            }
            _ if closed => return None,
            c => field.push(c),
        }
    }
    if !(row.is_empty() && field.is_empty() && !closed) {
        row.push(field);
        rows.push(row);
    }
    Some(rows)
}

struct Columns {
    date: usize,
    description: usize,
    amount: usize,
    id: Option<usize>,
    notes: Option<usize>,
}

fn header_name(cell: &str) -> String {
    let folded = fold(cell);
    // "Valor (R$)" and "data_lancamento" are common variations.
    let base = folded.split_once('(').map_or(folded.as_str(), |(before, _)| before);
    base.split(|c: char| c.is_whitespace() || c == '_').filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

impl Columns {
    fn locate(cells: &[String]) -> Option<Self> {
        let names: Vec<String> = cells.iter().map(|c| header_name(c)).collect();
        let find = |aliases: &[&str]| aliases.iter().find_map(|a| names.iter().position(|n| n == a));
        Some(Self {
            date: find(DATE)?,
            description: find(DESCRIPTION)?,
            amount: find(AMOUNT)?,
            id: find(ID),
            notes: find(NOTES),
        })
    }
}

/// ISO or Brazilian day-first; a time after it is ignored.
fn csv_date(value: &str) -> String {
    let day = value.trim().split([' ', 'T']).next().unwrap_or("");
    let parts: Vec<&str> = day.split(['/', '.', '-']).collect();
    match parts.as_slice() {
        [d, m, y] if d.len() == 2 && m.len() == 2 && y.len() == 4 => format!("{y}-{m}-{d}"),
        _ => day.to_owned(),
    }
}

fn clean_amount(value: &str) -> String {
    let compact: String = value.chars().filter(|c| !c.is_whitespace()).collect();
    compact.replace("R$", "").replace("r$", "").replace('\u{2212}', "-")
}

fn ends_in_cents(value: &str, separator: char) -> bool {
    value
        .rsplit_once(separator)
        .is_some_and(|(_, f)| (1..=2).contains(&f.len()) && f.bytes().all(|b| b.is_ascii_digit()))
}

/// "1.234" is a thousand in one file and 1,23 in another, so the decimal separator is decided
/// once per file, from the values that can only be read one way.
fn decimal_separator(values: &[String]) -> Result<char> {
    let comma = values.iter().any(|v| ends_in_cents(v, ','));
    let dot = values.iter().any(|v| ends_in_cents(v, '.'));
    match (comma, dot) {
        (true, true) => invalid("O arquivo mistura vírgula e ponto como separador de centavos."),
        (false, false) if values.iter().any(|v| v.contains(['.', ','])) => {
            invalid("Valores ambíguos: use duas casas de centavos (ex.: 1.234,00).")
        }
        (_, true) => Ok('.'),
        _ => Ok(','),
    }
}

fn csv_amount(value: &str, decimal: char) -> Result<Cents> {
    let thousands = if decimal == ',' { '.' } else { ',' };
    if value.contains(thousands) {
        let unsigned = value.trim_start_matches(['+', '-']);
        let whole = unsigned.split_once(decimal).map_or(unsigned, |(whole, _)| whole);
        let mut groups = whole.split(thousands);
        let first = groups.next().unwrap_or("");
        if !(1..=3).contains(&first.len()) || !groups.all(|g| g.len() == 3) {
            return invalid("valor inválido.");
        }
    }
    exact_cents(&value.replace(thousands, ""))
}

fn parse_csv(input: &str, currency: &str) -> Result<Vec<Transaction>> {
    for delimiter in [';', ',', '\t'] {
        // Malformed for this delimiter; another one may fit.
        let Some(table) = read_csv(input, delimiter) else { continue };
        if table.first().and_then(|r| r.first()).is_some_and(|c| c == NATIVE_COLUMNS[0]) {
            return parse_native(&table);
        }
        let header = table.iter().take(HEADER_SEARCH_ROWS).position(|row| Columns::locate(row).is_some());
        if let Some(header) = header {
            return parse_bank_csv(&table[header], &table[header + 1..], currency);
        }
    }
    invalid("Não encontrei as colunas de data, descrição e valor neste CSV.")
}

fn parse_bank_csv(header: &[String], rows: &[Vec<String>], currency: &str) -> Result<Vec<Transaction>> {
    limit(rows.len())?;
    let at = Columns::locate(header).expect("the caller found this header");
    let cell = |row: &[String], index: usize| row.get(index).map(|c| c.trim().to_owned()).unwrap_or_default();
    let amounts: Vec<String> = rows.iter().map(|r| clean_amount(&cell(r, at.amount))).collect();
    let decimal = decimal_separator(&amounts)?;
    // Nubank's card export lists purchases as positive numbers.
    let is_card_export = header.iter().map(|c| header_name(c)).eq(["date", "title", "amount"]);
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut entry = |row: &Vec<String>, amount: &str| {
        if row.len() != header.len() {
            return invalid("quantidade de colunas diferente do cabeçalho.");
        }
        let parsed = csv_amount(amount, decimal)?;
        let optional = |index: Option<usize>| index.map(|i| cell(row, i)).filter(|t| !t.is_empty());
        let mut tx = bank_row(ImportFormat::Csv, currency);
        tx.date = csv_date(&cell(row, at.date));
        tx.description = cell(row, at.description);
        tx.amount_cents = if is_card_export { -parsed } else { parsed };
        tx.notes = optional(at.notes);
        // Identical lines are different purchases: they are told apart by their order.
        let identity = serde_json::to_string(&(&tx.date, &tx.description, tx.amount_cents, &tx.notes))
            .expect("plain text always serializes");
        let digest: String = Sha256::digest(identity).iter().map(|b| format!("{b:02x}")).collect();
        let occurrence = seen.entry(digest.clone()).or_default();
        *occurrence += 1;
        tx.import_reference =
            Some(optional(at.id).map_or_else(|| format!("row:{digest}:{occurrence}"), |id| format!("id:{id}")));
        check(tx)
    };
    rows.iter().zip(&amounts).enumerate().map(|(i, (row, amount))| numbered(i, entry(row, amount))).collect()
}

fn parse_native(table: &[Vec<String>]) -> Result<Vec<Transaction>> {
    if table[0] != NATIVE_COLUMNS {
        return invalid("Colunas CSV do aplicativo incompatíveis.");
    }
    limit(table.len() - 1)?;
    table[1..].iter().enumerate().map(|(i, row)| numbered(i, parse_native_row(row))).collect()
}

/// "~" is null; a leading "~" or "'" was escaped on the way out.
fn native_text(cell: &str) -> Option<String> {
    if cell == "~" {
        return None;
    }
    let escaped = cell.starts_with("~~") || cell.starts_with('\'');
    Some(if escaped { cell[1..].to_owned() } else { cell.to_owned() })
}

fn parse_native_row(row: &[String]) -> Result<Transaction> {
    let [
        version,
        id,
        account,
        date,
        description,
        raw,
        merchant,
        amount,
        currency,
        status,
        pluggy_id,
        pluggy_category,
        category,
        source,
        excluded,
        review,
        installment,
        installments,
        notes,
        created,
        updated,
        format,
        reference,
    ] = row
    else {
        return invalid("quantidade de colunas inválida.");
    };
    if version != "1" {
        return invalid("versão do CSV não reconhecida.");
    }
    let field = |ok: bool| if ok { Ok(()) } else { invalid("campos inválidos.") };
    let integer = |cell: &str| cell.parse::<i64>().or_else(|_| invalid("número inválido."));
    let optional_integer = |cell: &str| if cell == "~" { Ok(None) } else { integer(cell).map(Some) };
    let flag = |cell: &str| match cell {
        "0" => Ok(false),
        "1" => Ok(true),
        _ => invalid("indicador inválido."),
    };
    let format = match native_text(format) {
        None => None,
        Some(f) => Some(ImportFormat::parse(&f).map_or_else(|| invalid("formato de origem inválido."), Ok)?),
    };
    let reference = native_text(reference);
    field(format.is_some() == reference.is_some() && native_text(account).is_some_and(|a| !a.is_empty()))?;
    let (Some(id), Some(description), Some(created_at), Some(updated_at)) =
        (native_text(id), native_text(description), native_text(created), native_text(updated))
    else {
        return invalid("campos obrigatórios ausentes.");
    };
    let (Some(status), Some(category_source)) = (Status::parse(status), CategorySource::parse(source)) else {
        return invalid("campos inválidos.");
    };
    let amount_cents = integer(amount)?;
    field(!id.is_empty() && created_at.len() <= 100 && updated_at.len() <= 100 && amount_cents.abs() <= MAX_CENTS)?;
    check(Transaction {
        id,
        account_id: String::new(),
        date: date.clone(),
        description,
        description_raw: native_text(raw),
        merchant_name: native_text(merchant),
        amount_cents,
        currency: currency.clone(),
        status,
        pluggy_category_id: native_text(pluggy_id),
        pluggy_category: native_text(pluggy_category),
        category_id: native_text(category),
        category_source,
        is_excluded: flag(excluded)?,
        excluded_by_user: false,
        needs_review: flag(review)?,
        installment_number: optional_integer(installment)?,
        total_installments: optional_integer(installments)?,
        notes: native_text(notes),
        import_format: format,
        import_reference: reference,
        created_at,
        updated_at,
    })
}

/// Case-insensitive search for an SGML tag; returns what is before and after it.
fn split_tag<'a>(text: &'a str, tag: &str) -> Option<(&'a str, &'a str)> {
    // Stops at the first match: lowercasing the rest of the file for each entry took minutes.
    let end_of = |start: usize| {
        let end = start + 1 + tag.len();
        let bytes = text.as_bytes();
        let same = bytes.get(start + 1..end)?.eq_ignore_ascii_case(tag.as_bytes()) && bytes.get(end) == Some(&b'>');
        same.then_some(end + 1)
    };
    text.match_indices('<').find_map(|(start, _)| Some((&text[..start], &text[end_of(start)?..])))
}

fn ofx_field(record: &str, tag: &str) -> Option<String> {
    let (_, after) = split_tag(record, tag)?;
    let value = after.split(['<', '\r', '\n']).next()?.trim();
    if value.is_empty() { None } else { Some(decode_entities(value)) }
}

fn decode_entities(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find('&') {
        out.push_str(&rest[..start]);
        rest = &rest[start..];
        let decoded = rest.find(';').and_then(|end| {
            let token = rest[1..end].to_ascii_lowercase();
            let c = match token.as_str() {
                "amp" => '&',
                "lt" => '<',
                "gt" => '>',
                "quot" => '"',
                "apos" => '\'',
                _ => {
                    let number = token.strip_prefix('#')?;
                    let code = match number.strip_prefix('x') {
                        Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                        None => number.parse().ok()?,
                    };
                    char::from_u32(code).unwrap_or(char::REPLACEMENT_CHARACTER)
                }
            };
            Some((c, end + 1))
        });
        let (c, used) = decoded.unwrap_or(('&', 1));
        out.push(c);
        rest = &rest[used..];
    }
    out + rest
}

fn parse_ofx(input: &str, currency: &str) -> Result<Vec<Transaction>> {
    const ONE_ACCOUNT: &str = "Selecione um extrato OFX bancário ou de cartão com uma conta.";
    let Some((head, after)) = split_tag(input, "BANKTRANLIST") else { return invalid(ONE_ACCOUNT) };
    let Some((mut list, tail)) = split_tag(after, "/BANKTRANLIST") else { return invalid(ONE_ACCOUNT) };
    if split_tag(tail, "BANKTRANLIST").is_some() {
        return invalid(ONE_ACCOUNT);
    }
    let currency = ofx_field(head, "CURDEF").unwrap_or_else(|| currency.to_owned());
    let account = ["BANKID", "BRANCHID", "ACCTID"].map(|tag| ofx_field(head, tag).unwrap_or_default());
    let mut rows = Vec::new();
    while let Some((_, after)) = split_tag(list, "STMTTRN") {
        limit(rows.len() + 1)?;
        let entry = match split_tag(after, "/STMTTRN") {
            // Another entry opening first means this one was never closed.
            Some((record, rest)) if split_tag(record, "STMTTRN").is_none() => {
                list = rest;
                ofx_entry(record, &currency, &account)
            }
            _ => invalid("lançamento OFX incompleto."),
        };
        rows.push(numbered(rows.len(), entry)?);
    }
    Ok(rows)
}

fn ofx_entry(record: &str, currency: &str, account: &[String; 3]) -> Result<Transaction> {
    let posted =
        ofx_field(record, "DTPOSTED").filter(|d| d.len() >= 8 && d.bytes().take(8).all(|b| b.is_ascii_digit()));
    let (Some(id), Some(posted)) = (ofx_field(record, "FITID"), posted) else {
        return invalid("FITID ou data ausente no OFX.");
    };
    let (name, memo) = (ofx_field(record, "NAME"), ofx_field(record, "MEMO"));
    let mut tx = bank_row(ImportFormat::Ofx, currency);
    tx.date = format!("{}-{}-{}", &posted[..4], &posted[4..6], &posted[6..8]);
    tx.description = name.clone().or_else(|| memo.clone()).unwrap_or_default();
    tx.notes = memo.filter(|_| name.is_some());
    tx.merchant_name = name;
    tx.amount_cents = exact_cents(&ofx_field(record, "TRNAMT").unwrap_or_default())?;
    let [bank, branch, number] = account;
    tx.import_reference =
        Some(serde_json::to_string(&[bank, branch, number, &id]).expect("plain text always serializes"));
    check(tx)
}

/// Reads the statement; the content decides between OFX and CSV, not the file name.
pub fn parse(bytes: &[u8], currency: &str) -> Result<Vec<Transaction>> {
    if bytes.len() > MAX_BYTES {
        return invalid("Use um arquivo de até 10 MiB.");
    }
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let text = match std::str::from_utf8(bytes) {
        Ok(text) => text.into(),
        // What Brazilian banks use when it is not UTF-8.
        Err(_) => encoding_rs::WINDOWS_1252.decode_without_bom_handling(bytes).0,
    };
    let start = text.trim_start();
    let is_ofx = start.starts_with("OFXHEADER") || split_tag(start, "OFX").is_some();
    if is_ofx { parse_ofx(&text, currency) } else { parse_csv(&text, currency) }
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct ImportReport {
    pub inserted: usize,
    /// Already imported before.
    pub skipped: usize,
}

fn manual_account(conn: &Connection, id: &str) -> Result<Account> {
    match get_account(conn, id)? {
        Some(a) if !a.is_hidden && a.source == Source::Manual => Ok(a),
        _ => invalid("Selecione uma conta manual visível para a importação."),
    }
}

/// Call inside a write transaction: one bad line and nothing is imported.
pub fn import(conn: &Connection, account_id: &str, bytes: &[u8]) -> Result<ImportReport> {
    let account = manual_account(conn, account_id)?;
    let rows = parse(bytes, &account.currency)?;
    let specs = load_rules(conn)?;
    let rules = RuleSet::new(&specs);
    let known: HashSet<String> = categories::list(conn)?.into_iter().map(|c| c.id).collect();
    let total = rows.len();
    let mut inserted = 0;
    for mut row in rows {
        if row.currency != account.currency {
            return invalid("A moeda do extrato é diferente da moeda da conta.");
        }
        account_id.clone_into(&mut row.account_id);
        if already_imported(conn, &row)? {
            continue;
        }
        if row.category_id.as_ref().is_some_and(|id| !known.contains(id)) {
            return invalid("O CSV usa uma categoria ausente. Restaure o backup integral para preservar os vínculos.");
        }
        // The app's own CSV already carries category and review state. Bank files get the same
        // treatment as a sync.
        if row.id.is_empty() {
            let auto = categorize(&target(&row), None, &rules);
            row.id = new_id();
            row.category_id = Some(auto.category_id);
            row.category_source = auto.source;
            row.needs_review = auto.needs_review;
            row.is_excluded = auto.is_excluded;
            row.description = auto.description.unwrap_or(row.description);
            row.created_at = now_iso();
            row.updated_at.clone_from(&row.created_at);
        }
        insert(conn, &row)?;
        inserted += 1;
    }
    Ok(ImportReport { inserted, skipped: total - inserted })
}

fn already_imported(conn: &Connection, row: &Transaction) -> Result<bool> {
    if !row.id.is_empty() {
        let owner: Option<String> =
            first(conn, "SELECT account_id FROM transactions WHERE id = ?1", [&row.id], |r| r.get(0))?;
        match owner {
            Some(owner) if owner == row.account_id => return Ok(true),
            Some(_) => return invalid("Um ID já pertence a outra conta do perfil."),
            None => {}
        }
    }
    let same = first(
        conn,
        "SELECT 1 FROM transactions WHERE account_id = ?1 AND import_format = ?2 AND import_reference = ?3",
        params![row.account_id, row.import_format.map(ImportFormat::as_str), row.import_reference],
        |_| Ok(()),
    )?;
    Ok(same.is_some())
}

pub(crate) fn insert(conn: &Connection, t: &Transaction) -> Result<()> {
    conn.prepare_cached(
        "INSERT INTO transactions (id, account_id, date, description, description_raw, merchant_name, amount_cents,
           currency, status, pluggy_category_id, pluggy_category, category_id, category_source, is_excluded,
           needs_review, installment_number, total_installments, notes, import_format, import_reference, created_at,
           updated_at, excluded_by_user)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22,
                 ?23)",
    )?
    .execute(params![
        t.id,
        t.account_id,
        t.date,
        t.description,
        t.description_raw,
        t.merchant_name,
        t.amount_cents,
        t.currency,
        t.status.as_str(),
        t.pluggy_category_id,
        t.pluggy_category,
        t.category_id,
        t.category_source.as_str(),
        t.is_excluded,
        t.needs_review,
        t.installment_number,
        t.total_installments,
        t.notes,
        t.import_format.map(ImportFormat::as_str),
        t.import_reference,
        t.created_at,
        t.updated_at,
        t.excluded_by_user
    ])?;
    Ok(())
}

/// The app's CSV. Cells a spreadsheet would run as a formula are escaped.
pub fn export(conn: &Connection, account_id: &str) -> Result<String> {
    if get_account(conn, account_id)?.is_none_or(|a| a.is_hidden) {
        return invalid("Selecione uma conta visível para a exportação.");
    }
    let sql = format!(
        "SELECT {} FROM transactions t WHERE t.account_id = ?1 ORDER BY t.date, t.id",
        Transaction::columns("t")
    );
    let text = |value: &str| {
        if value.starts_with('~') {
            return format!("~{value}");
        }
        let formula = value.trim_start().starts_with(['=', '+', '-', '@']) || value.starts_with(['\t', '\r', '\'']);
        if formula { format!("'{value}") } else { value.to_owned() }
    };
    let optional = |value: Option<&str>| value.map_or_else(|| "~".to_owned(), text);
    let number = |value: Option<i64>| value.map_or_else(|| "~".to_owned(), |n| n.to_string());
    let flag = |value: bool| if value { "1" } else { "0" }.to_owned();
    let mut out = format!("\u{FEFF}{}\r\n", NATIVE_COLUMNS.join(";"));
    for t in all(conn, &sql, [account_id], |r| Transaction::read(r, 0))? {
        let cells = [
            "1".to_owned(),
            text(&t.id),
            text(&t.account_id),
            text(&t.date),
            text(&t.description),
            optional(t.description_raw.as_deref()),
            optional(t.merchant_name.as_deref()),
            t.amount_cents.to_string(),
            text(&t.currency),
            text(t.status.as_str()),
            optional(t.pluggy_category_id.as_deref()),
            optional(t.pluggy_category.as_deref()),
            optional(t.category_id.as_deref()),
            text(t.category_source.as_str()),
            flag(t.is_excluded),
            flag(t.needs_review),
            number(t.installment_number),
            number(t.total_installments),
            optional(t.notes.as_deref()),
            text(&t.created_at),
            text(&t.updated_at),
            optional(t.import_format.map(ImportFormat::as_str)),
            optional(t.import_reference.as_deref()),
        ];
        let line = cells.map(|c| format!("\"{}\"", c.replace('"', "\"\"")));
        out.push_str(&line.join(";"));
        out.push_str("\r\n");
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::create_manual;
    use crate::db::Db;
    use crate::models::AccountType;
    use crate::rules::{NewRule, create as create_rule};

    fn account(db: &Db, name: &str) -> String {
        db.write(|t| create_manual(t, name, AccountType::Bank, 100_00)).unwrap()
    }

    fn load(db: &Db, account: &str, text: &str) -> Result<ImportReport> {
        db.write(|t| import(t, account, text.as_bytes()))
    }

    fn rows(db: &Db) -> Vec<Transaction> {
        let sql = format!("SELECT {} FROM transactions t ORDER BY t.rowid", Transaction::columns("t"));
        db.read(|c| all(c, &sql, [], |r| Transaction::read(r, 0))).unwrap()
    }

    /// Imports into a fresh profile.
    fn fresh(text: &str) -> Result<Vec<Transaction>> {
        let db = Db::in_memory().unwrap();
        let id = account(&db, "Conta");
        load(&db, &id, text).map(|_| rows(&db))
    }

    const HEADER: &str = "data;descricao;valor;id;notas\r\n";

    #[test]
    fn identical_lines_are_separate_entries_and_reimporting_adds_nothing() {
        let db = Db::in_memory().unwrap();
        let id = account(&db, "Conta");
        let line = "2026-05-31;\"Mercado; bolos\";-12,05;;\"texto\r\nem duas linhas\"\r\n";
        let file = format!("{HEADER}{line}{line}");
        assert_eq!(load(&db, &id, &file).unwrap(), ImportReport { inserted: 2, skipped: 0 });
        assert_eq!(load(&db, &id, &file).unwrap(), ImportReport { inserted: 0, skipped: 2 });
        for tx in rows(&db) {
            assert_eq!((tx.date.as_str(), tx.amount_cents), ("2026-05-31", -12_05));
            assert_eq!(
                (tx.description.as_str(), tx.notes.as_deref()),
                ("Mercado; bolos", Some("texto\r\nem duas linhas"))
            );
            assert!(tx.needs_review);
        }
        // The balance informed by the user is not touched.
        assert_eq!(db.read(|c| get_account(c, &id)).unwrap().unwrap().balance_cents, 100_00);
    }

    fn ofx(account: &str, amount: &str) -> String {
        format!(
            "OFXHEADER:100\r\n\r\n<OFX><CURDEF>BRL\n<BANKID>123\n<ACCTID>{account}\n<BANKTRANLIST>
<STMTTRN><DTPOSTED>20261231235959[-3:BRT]
<TRNAMT>{amount}
<FITID>ref-1
<NAME>Padaria &amp; Caf&#233;
<MEMO>Compra
</STMTTRN></BANKTRANLIST></OFX>"
        )
    }

    #[test]
    fn ofx_is_identified_by_source_account_and_keeps_the_users_corrections() {
        let db = Db::in_memory().unwrap();
        let id = account(&db, "Conta");
        assert_eq!(load(&db, &id, &ofx("01", "-8.75")).unwrap().inserted, 1);
        db.write(|t| Ok(t.execute("UPDATE transactions SET description = 'Minha', is_excluded = 1", [])?)).unwrap();
        assert_eq!(load(&db, &id, &ofx("01", "-8.77")).unwrap(), ImportReport { inserted: 0, skipped: 1 });
        assert_eq!(load(&db, &id, &ofx("02", "-8.77")).unwrap().inserted, 1);
        let rows = rows(&db);
        assert_eq!((rows[0].description.as_str(), rows[0].amount_cents, rows[0].is_excluded), ("Minha", -8_75, true));
        assert_eq!(rows[0].date, "2026-12-31");
        assert_eq!((rows[1].description.as_str(), rows[1].notes.as_deref()), ("Padaria & Café", Some("Compra")));
        assert_eq!(rows[1].import_reference.as_deref(), Some(r#"["123","","02","ref-1"]"#));
    }

    #[test]
    fn ofx_must_be_complete_and_have_one_account() {
        assert!(fresh("OFXHEADER:100\n<OFX></OFX>").unwrap_err().to_string().contains("uma conta"));
        let open = ofx("1", "-1.00").replace("</STMTTRN>", "");
        assert!(fresh(&open).unwrap_err().to_string().contains("incompleto"));
        let two = format!("{}{}", ofx("1", "-1.00"), ofx("2", "-1.00"));
        assert!(fresh(&two).unwrap_err().to_string().contains("uma conta"));
    }

    /// Seconds if each entry rescanned the rest of the file.
    #[test]
    fn reads_the_largest_ofx_quickly() {
        let one = ofx("1", "-1.00");
        let (start, end) = (one.find("<STMTTRN>").unwrap(), one.find("</BANKTRANLIST>").unwrap());
        let file = format!("{}{}{}", &one[..start], one[start..end].repeat(20_000), &one[end..]);
        let began = std::time::Instant::now();
        assert_eq!(parse(file.as_bytes(), "BRL").unwrap().len(), 20_000);
        assert!(began.elapsed().as_secs() < 15, "{:?}", began.elapsed());
    }

    #[test]
    fn one_bad_line_and_nothing_is_imported() {
        let db = Db::in_memory().unwrap();
        let (first, second) = (account(&db, "1"), account(&db, "2"));
        let error = |text: &str| load(&db, &first, &format!("{HEADER}{text}")).unwrap_err().to_string();
        assert!(error("2026-02-28;Válido;10,50;;\n2026-02-29;Inválido;1,00;;").contains("Registro 2"));
        assert!(error("2026-02-28;A;10,50;;\n2026-02-28;B;10,501;;").contains("centavo"));
        assert!(rows(&db).is_empty());

        load(&db, &first, &format!("{HEADER}2026-01-01;Original;1,00;ref-1;")).unwrap();
        let csv = db.read(|c| export(c, &first)).unwrap();
        assert!(load(&db, &second, &csv).unwrap_err().to_string().contains("outra conta"));
        assert_eq!(rows(&db).len(), 1);
    }

    #[test]
    fn the_apps_own_csv_round_trips_every_field() {
        let source = Db::in_memory().unwrap();
        let origin = account(&source, "Origem");
        load(&source, &origin, &format!("{HEADER}2026-02-28;=1+2;5,55;chave;~nota")).unwrap();
        source
            .write(|t| {
                Ok(t.execute(
                    "UPDATE transactions SET category_id = 'mercado', needs_review = 0, description_raw = '',
                     is_excluded = 1, installment_number = 2, total_installments = 10",
                    [],
                )?)
            })
            .unwrap();
        let csv = source.read(|c| export(c, &origin)).unwrap();
        assert!(csv.contains("\"'=1+2\""));

        let target = Db::in_memory().unwrap();
        let destination = account(&target, "Destino");
        assert_eq!(load(&target, &destination, &csv).unwrap().inserted, 1);
        let expected = Transaction { account_id: destination.clone(), ..rows(&source).remove(0) };
        assert_eq!(rows(&target), [expected]);
        assert_eq!(load(&target, &destination, &csv).unwrap().skipped, 1);
    }

    #[test]
    fn applies_rules_and_recognizes_card_bills_like_a_sync() {
        let db = Db::in_memory().unwrap();
        let id = account(&db, "Conta");
        db.write(|t| {
            let rule = NewRule {
                name: "ifood".into(),
                pattern: "ifood".into(),
                set_category_id: Some("restaurantes".into()),
                ..NewRule::default()
            };
            create_rule(t, rule, true)
        })
        .unwrap();
        let file = "data;descricao;valor\n2026-12-01;IFOOD PEDIDO;-50,00\n2026-12-02;Pagamento de fatura;-300,00\n2026-12-03;Algo novo;-1,00\n";
        load(&db, &id, file).unwrap();
        let got: Vec<_> = rows(&db)
            .into_iter()
            .map(|t| (t.category_id.unwrap(), t.category_source.as_str(), t.needs_review))
            .collect();
        assert_eq!(
            got,
            [
                ("restaurantes".into(), "rule", false),
                ("pagamento-fatura".into(), "default", false),
                ("outros".into(), "default", true)
            ]
        );
    }

    #[test]
    fn reads_the_layouts_of_brazilian_banks() {
        let entry = |t: &Transaction| (t.date.clone(), t.description.clone(), t.amount_cents);
        let statement = "Extrato Conta Corrente\nPeríodo ;01/12/2026 a 31/12/2026\n\nData Lançamento;Histórico;Valor (R$);Saldo\n01/12/2026;Aluguel;-1.234,56;10.000,00\n31/12/2026;Salário;R$ 5.000,00;15.000,00\n";
        let rows = fresh(statement).unwrap();
        assert_eq!(entry(&rows[0]), ("2026-12-01".into(), "Aluguel".into(), -1_234_56));
        assert_eq!(entry(&rows[1]), ("2026-12-31".into(), "Salário".into(), 5_000_00));

        let nubank = fresh("Data,Valor,Identificador,Descrição\n01/12/2026,-50.00,abc,Mercado\n").unwrap();
        assert_eq!(entry(&nubank[0]), ("2026-12-01".into(), "Mercado".into(), -50_00));
        assert_eq!(nubank[0].import_reference.as_deref(), Some("id:abc"));

        let card =
            fresh("date,title,amount\n2026-12-01,Padaria,12.50\n2026-12-05,Pagamento recebido,-300.00\n").unwrap();
        assert_eq!(card.iter().map(|t| t.amount_cents).collect::<Vec<_>>(), [-12_50, 300_00]);
    }

    #[test]
    fn reads_files_that_are_not_utf8() {
        let (bytes, _, _) = encoding_rs::WINDOWS_1252.encode("data;descrição;valor\n01/12/2026;Pão;-1,00\n");
        assert_eq!(parse(&bytes, "BRL").unwrap()[0].description, "Pão");
    }

    #[test]
    fn refuses_instead_of_guessing() {
        for (text, expected) in [
            ("data;descricao;valor\n2026-12-01;X;1.234\n", "ambíguos"),
            ("data;descricao;valor\n2026-12-01;X;1,50\n2026-12-01;Y;1.50\n", "mistura"),
            ("data;descricao;valor\n31/02/2026;X;1,00\n", "Registro 1"),
            ("data;descricao;valor\n2026-12-01;X;12.34,56\n", "Registro 1"),
            ("nome;idade\nA;1\n", "colunas"),
            // A quote left open would otherwise swallow the following lines.
            ("data;valor;descricao\n2026-12-01;1,00;\"abc\n2026-12-01;2,00;\"abc\n", "colunas"),
        ] {
            let error = fresh(text).unwrap_err().to_string();
            assert!(error.contains(expected), "{text}: {error}");
        }
    }
}
