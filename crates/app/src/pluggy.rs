//! Open Finance through Pluggy: what the sync needs from a bank data provider, the mapping to our
//! model, and the HTTP client. The client talks to Pluggy directly with the user's credentials,
//! or to a gateway (`crates/gateway`) that holds the credentials and only forwards.

use crate::error::{Error, Result, invalid};
use crate::models::{AccountType, CategorySource, Status, Transaction};
use finance_core::connectors::{BankOption, hex_color};
use finance_core::dates::to_local_date;
use finance_core::money::{Cents, to_cents};
use finance_core::text::{prettify, truncate};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};
use ureq::http::Request;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub connector: Connector,
    pub status: String,
    pub execution_status: Option<String>,
    pub error: Option<ItemError>,
    pub last_updated_at: Option<String>,
    pub consent_expires_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ItemError {
    pub message: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connector {
    pub id: i64,
    pub name: String,
    pub image_url: Option<String>,
    pub primary_color: Option<String>,
    #[serde(rename = "type", default)]
    pub kind: String,
    #[serde(default)]
    pub is_open_finance: Option<bool>,
    #[serde(default)]
    pub is_sandbox: Option<bool>,
    #[serde(default)]
    pub oauth: Option<bool>,
    pub health: Option<Health>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Health {
    pub status: Option<String>,
    pub stage: Option<String>,
}

impl Connector {
    pub fn into_option(self) -> BankOption {
        let health = self.health.unwrap_or(Health { status: None, stage: None });
        BankOption {
            id: self.id,
            name: self.name,
            image_url: self.image_url.filter(|u| !u.is_empty()),
            primary_color: hex_color(self.primary_color.as_deref()),
            kind: self.kind,
            is_open_finance: self.is_open_finance == Some(true),
            is_sandbox: self.is_sandbox == Some(true),
            oauth: self.oauth == Some(true),
            health: health.status.unwrap_or_else(|| "ONLINE".into()),
            is_beta: health.stage.as_deref() == Some("BETA"),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BankAccount {
    pub id: String,
    pub item_id: String,
    pub r#type: AccountType,
    pub subtype: Option<String>,
    pub name: String,
    pub marketing_name: Option<String>,
    pub number: Option<String>,
    pub balance: Option<f64>,
    pub currency_code: Option<String>,
    pub credit_data: Option<CreditData>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditData {
    pub credit_limit: Option<f64>,
}

fn cents(amount: f64) -> Result<Cents> {
    to_cents(amount).map_or_else(|| invalid("A Pluggy enviou um valor inválido."), Ok)
}

impl BankAccount {
    pub fn display_name(&self) -> &str {
        self.marketing_name.as_deref().filter(|n| !n.is_empty()).unwrap_or(&self.name)
    }

    /// Card balances come as the positive amount owed, which is how they are stored.
    pub fn balance_cents(&self) -> Result<Cents> {
        cents(self.balance.unwrap_or(0.0))
    }

    pub fn credit_limit_cents(&self) -> Result<Option<Cents>> {
        let limit = self.credit_data.as_ref().and_then(|c| c.credit_limit);
        limit.filter(|_| self.r#type == AccountType::Credit).map(cents).transpose()
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BankTransaction {
    pub id: String,
    pub account_id: String,
    pub date: String,
    pub description: Option<String>,
    pub description_raw: Option<String>,
    /// `DEBIT` or `CREDIT`.
    pub r#type: String,
    pub amount: f64,
    pub currency_code: Option<String>,
    pub category: Option<String>,
    pub category_id: Option<String>,
    pub status: Option<String>,
    pub merchant: Option<Merchant>,
    pub credit_card_metadata: Option<CardMetadata>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Merchant {
    pub name: Option<String>,
    pub business_name: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardMetadata {
    pub purchase_date: Option<String>,
    pub installment_number: Option<i64>,
    pub total_installments: Option<i64>,
}

impl BankTransaction {
    /// To our model, still without a category.
    pub fn map(self, now: &str) -> Result<Transaction> {
        // The sign of `amount` differs between bank and card accounts; `type` does not.
        let magnitude = cents(self.amount)?.abs();
        let amount_cents = if self.r#type == "DEBIT" { -magnitude } else { magnitude };
        let filled = |t: Option<String>| t.filter(|t| !t.is_empty());
        let merchant = self.merchant.and_then(|m| filled(m.name).or_else(|| filled(m.business_name)));
        let card = self.credit_card_metadata.unwrap_or_default();
        // People remember when they bought, not when the card posted it.
        let when = card.purchase_date.as_deref().unwrap_or(&self.date);
        let Some(date) = to_local_date(when) else { return invalid("A Pluggy enviou uma data inválida.") };
        let shown = filled(self.description.clone()).or_else(|| filled(self.description_raw.clone()));
        Ok(Transaction {
            id: self.id,
            account_id: self.account_id,
            date,
            description: prettify(shown.as_deref().unwrap_or("Sem descrição")),
            description_raw: self.description_raw.or(self.description),
            merchant_name: merchant.map(|m| prettify(&m)),
            amount_cents,
            currency: filled(self.currency_code).unwrap_or_else(|| "BRL".into()),
            status: if self.status.as_deref() == Some("PENDING") { Status::Pending } else { Status::Posted },
            pluggy_category_id: self.category_id,
            pluggy_category: self.category,
            category_id: None,
            category_source: CategorySource::Default,
            is_excluded: false,
            excluded_by_user: false,
            needs_review: true,
            installment_number: card.installment_number,
            total_installments: card.total_installments,
            notes: None,
            import_format: None,
            import_reference: None,
            created_at: now.to_owned(),
            updated_at: now.to_owned(),
        })
    }
}

/// Where bank data comes from. Tests use an in-memory one.
pub trait BankData {
    fn items(&self) -> Result<Vec<Item>>;
    fn item(&self, id: &str) -> Result<Item>;
    fn accounts(&self, item: &str) -> Result<Vec<BankAccount>>;
    fn transactions(&self, account: &str, from: &str) -> Result<Vec<BankTransaction>>;
}

/// How to reach Pluggy. Stored sealed in the profile, never in the database or in backups.
#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Access {
    Direct { client_id: String, client_secret: String },
    Gateway { url: String, token: String },
}

const PLUGGY_API: &str = "https://api.pluggy.ai";
const MAX_RESPONSE: u64 = 32 * 1024 * 1024;
const MAX_PAGES: usize = 1000;
/// Pluggy's key lasts 2 hours.
const KEY_LIFETIME: Duration = Duration::from_secs(110 * 60);

impl Access {
    pub fn validate(&self) -> Result<()> {
        match self {
            Self::Direct { client_id, client_secret } if client_id.is_empty() || client_secret.is_empty() => {
                invalid("Informe o Client ID e o Client Secret da Pluggy.")
            }
            Self::Gateway { token, .. } if token.is_empty() => invalid("Informe o código de acesso do servidor."),
            // Bank data must not travel in clear, except inside this computer.
            Self::Gateway { url, .. } => {
                let parsed = url.parse::<ureq::http::Uri>().ok();
                let safe = parsed.is_some_and(|uri| {
                    // `localhost:1@other.host` goes to the other host.
                    !uri.authority().is_none_or(|a| a.as_str().contains('@'))
                        && match uri.scheme_str() {
                            Some("https") => true,
                            Some("http") => matches!(uri.host(), Some("localhost" | "127.0.0.1")),
                            _ => false,
                        }
                });
                if safe { Ok(()) } else { invalid("Use um endereço https:// para o servidor.") }
            }
            Self::Direct { .. } => Ok(()),
        }
    }
}

struct ApiKey {
    value: String,
    issued: Instant,
}

pub struct Client {
    access: Access,
    base: String,
    agent: ureq::Agent,
    key: Mutex<Option<ApiKey>>,
}

#[derive(Deserialize)]
struct Page<T> {
    results: Vec<T>,
    next: Option<String>,
}

pub(crate) fn http_agent(timeout: Duration) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .http_status_as_error(false)
        // A redirect could carry the credentials to another host.
        .max_redirects(0)
        .max_redirects_will_error(false)
        .build()
        .into()
}

fn safe_id(id: &str) -> Result<&str> {
    let ok = (1..=100).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if ok { Ok(id) } else { invalid("Identificador inválido.") }
}

fn encode(value: &str) -> String {
    value
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => char::from(b).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// `after=` of the link to the next page, exactly as sent (already encoded).
fn cursor(next: &str) -> Option<&str> {
    let (_, query) = next.split_once('?')?;
    query.split('&').find_map(|pair| pair.strip_prefix("after=")).filter(|c| !c.is_empty())
}

impl Client {
    pub fn new(access: Access) -> Result<Self> {
        access.validate()?;
        let base = match &access {
            Access::Direct { .. } => PLUGGY_API.to_owned(),
            Access::Gateway { url, .. } => url.trim_end_matches('/').to_owned(),
        };
        Ok(Self { access, base, agent: http_agent(Duration::from_secs(30)), key: Mutex::new(None) })
    }

    #[cfg(test)]
    fn at(base: &str, access: Access) -> Self {
        Self { access, base: base.to_owned(), agent: http_agent(Duration::from_secs(5)), key: Mutex::new(None) }
    }

    fn authorization(&self) -> Result<(&'static str, String)> {
        let (client_id, client_secret) = match &self.access {
            Access::Gateway { token, .. } => return Ok(("authorization", format!("Bearer {token}"))),
            Access::Direct { client_id, client_secret } => (client_id, client_secret),
        };
        let mut key = self.key.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(key) = key.as_ref().filter(|k| k.issued.elapsed() < KEY_LIFETIME) {
            return Ok(("x-api-key", key.value.clone()));
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Auth {
            api_key: String,
        }
        let body = json!({ "clientId": client_id, "clientSecret": client_secret, "nonExpiring": false });
        let (status, bytes) = self.send("POST", "/auth", None, Some(&body))?;
        if matches!(status, 400 | 401 | 403) {
            return invalid("A Pluggy recusou o Client ID ou o Client Secret.");
        }
        let auth: Auth = decode(status, &bytes)?;
        let value = auth.api_key;
        *key = Some(ApiKey { value: value.clone(), issued: Instant::now() });
        Ok(("x-api-key", value))
    }

    fn send(
        &self,
        method: &str,
        path: &str,
        auth: Option<&(&'static str, String)>,
        body: Option<&Value>,
    ) -> Result<(u16, Vec<u8>)> {
        let mut request = Request::builder().method(method).uri(format!("{}{path}", self.base));
        if let Some((name, value)) = auth {
            request = request.header(*name, value);
        }
        let response = match body {
            Some(body) => request
                .header("content-type", "application/json")
                .body(body.to_string())
                .map_err(|_| unreachable_host())
                .and_then(|r| self.agent.run(r).map_err(|_| unreachable_host())),
            None => request
                .body(())
                .map_err(|_| unreachable_host())
                .and_then(|r| self.agent.run(r).map_err(|_| unreachable_host())),
        };
        let mut response = response?;
        let bytes = response.body_mut().with_config().limit(MAX_RESPONSE).read_to_vec();
        Ok((response.status().as_u16(), bytes.map_err(|_| unreachable_host())?))
    }

    fn call<T: DeserializeOwned>(&self, method: &str, path: &str, body: Option<&Value>) -> Result<T> {
        let mut attempt = 0;
        loop {
            attempt += 1;
            let auth = self.authorization()?;
            let result = self.send(method, path, Some(&auth), body);
            // Reading again is always safe; anything else only when the request was not processed.
            let retry = match &result {
                Ok((401, _)) => {
                    *self.key.lock().unwrap_or_else(PoisonError::into_inner) = None;
                    attempt == 1
                }
                Ok((429, _)) => true,
                Ok((500.., _)) | Err(_) => method == "GET",
                Ok(_) => false,
            };
            if retry && attempt < 3 {
                std::thread::sleep(Duration::from_millis(400 * attempt * attempt));
                continue;
            }
            let (status, bytes) = result?;
            return decode(status, &bytes);
        }
    }

    fn pages<T: DeserializeOwned>(&self, path: &str) -> Result<Vec<T>> {
        let joiner = if path.contains('?') { '&' } else { '?' };
        let mut page: Page<T> = self.call("GET", path, None)?;
        let mut all = page.results;
        let mut last = None;
        for _ in 0..MAX_PAGES {
            let Some(next) = page.next.filter(|n| !n.is_empty()) else { return Ok(all) };
            let Some(after) = cursor(&next).map(str::to_owned) else {
                // Taking this for the end would pass a partial list for a complete one.
                return invalid("A Pluggy devolveu uma página que não reconheço. Tente de novo mais tarde.");
            };
            if last.as_ref() == Some(&after) {
                break;
            }
            page = self.call("GET", &format!("{path}{joiner}after={after}"), None)?;
            all.append(&mut page.results);
            last = Some(after);
        }
        invalid("A Pluggy devolveu páginas demais. Tente de novo mais tarde.")
    }

    pub fn connectors(&self, include_sandbox: bool) -> Result<Vec<BankOption>> {
        let page: Page<Connector> =
            self.call("GET", &format!("/connectors?countries=BR&sandbox={include_sandbox}"), None)?;
        Ok(page.results.into_iter().map(Connector::into_option).collect())
    }

    /// Short-lived token for the connection widget. Aggregators (MeuPluggy) need one item per
    /// bank with the same login, which duplicate detection would reject.
    pub fn connect_token(&self, item: Option<&str>, aggregator: bool) -> Result<String> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Token {
            access_token: String,
        }
        let mut body = json!({ "options": { "clientUserId": "local-user", "avoidDuplicates": !aggregator } });
        if let Some(item) = item {
            body["itemId"] = json!(safe_id(item)?);
        }
        Ok(self.call::<Token>("POST", "/connect_token", Some(&body))?.access_token)
    }

    pub fn delete_item(&self, id: &str) -> Result<()> {
        self.call::<Value>("DELETE", &format!("/items/{}", safe_id(id)?), None).map(drop)
    }
}

fn unreachable_host() -> Error {
    Error::Invalid("Não foi possível falar com o serviço de Open Finance. Verifique a internet.".into())
}

fn decode<T: DeserializeOwned>(status: u16, bytes: &[u8]) -> Result<T> {
    if !(200..300).contains(&status) {
        // Error bodies describe the request, not the account.
        let detail = serde_json::from_slice::<Value>(bytes).ok();
        let detail = detail.as_ref().and_then(|v| v.get("message")).and_then(Value::as_str).unwrap_or("sem detalhes");
        return invalid(format!("Open Finance respondeu {status}: {}", truncate(detail, 160)));
    }
    let bytes = if bytes.is_empty() { b"null" } else { bytes };
    serde_json::from_slice(bytes).or_else(|_| invalid("O serviço de Open Finance devolveu uma resposta inesperada."))
}

impl BankData for Client {
    fn items(&self) -> Result<Vec<Item>> {
        self.pages("/v2/items")
    }

    fn item(&self, id: &str) -> Result<Item> {
        self.call("GET", &format!("/items/{}", safe_id(id)?), None)
    }

    fn accounts(&self, item: &str) -> Result<Vec<BankAccount>> {
        Ok(self.call::<Page<BankAccount>>("GET", &format!("/accounts?itemId={}", safe_id(item)?), None)?.results)
    }

    fn transactions(&self, account: &str, from: &str) -> Result<Vec<BankTransaction>> {
        self.pages(&format!("/v2/transactions?accountId={}&dateFrom={}", safe_id(account)?, encode(from)))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;

    /// In-memory bank for the sync tests.
    #[derive(Default)]
    pub struct FakeBank {
        pub items: Vec<Item>,
        pub accounts: Vec<BankAccount>,
        pub transactions: Vec<BankTransaction>,
        pub cannot_list: bool,
    }

    impl BankData for FakeBank {
        fn items(&self) -> Result<Vec<Item>> {
            if self.cannot_list { invalid("403 forbidden") } else { Ok(self.items.clone()) }
        }
        fn item(&self, id: &str) -> Result<Item> {
            self.items.iter().find(|i| i.id == id).cloned().map_or_else(|| invalid("404 item not found"), Ok)
        }
        fn accounts(&self, item: &str) -> Result<Vec<BankAccount>> {
            Ok(self.accounts.iter().filter(|a| a.item_id == item).cloned().collect())
        }
        fn transactions(&self, account: &str, from: &str) -> Result<Vec<BankTransaction>> {
            let wanted = |t: &&BankTransaction| t.account_id == account && t.date.as_str() >= from;
            Ok(self.transactions.iter().filter(wanted).cloned().collect())
        }
    }

    /// `value` with `changes` on top, as the API would send it.
    fn patched<T: DeserializeOwned>(mut value: Value, changes: Value) -> T {
        let base = value.as_object_mut().unwrap();
        base.extend(changes.as_object().unwrap().clone());
        serde_json::from_value(value).unwrap()
    }

    pub fn item(changes: Value) -> Item {
        let connector = json!({ "id": 2, "name": "Pluggy Bank", "imageUrl": "https://x/y.svg", "primaryColor": "ef294b", "isSandbox": true });
        patched(
            json!({ "id": "item-1", "connector": connector, "status": "UPDATED", "lastUpdatedAt": "2026-05-20T10:00:00.000Z" }),
            changes,
        )
    }

    pub fn account(changes: Value) -> BankAccount {
        patched(
            json!({ "id": "acc-1", "itemId": "item-1", "type": "BANK", "subtype": "CHECKING_ACCOUNT", "name": "Conta Corrente",
                    "number": "0001/12345-0", "balance": 1520.35, "currencyCode": "BRL", "marketingName": null, "creditData": null }),
            changes,
        )
    }

    pub fn tx(changes: Value) -> BankTransaction {
        patched(
            json!({ "id": "tx-1", "accountId": "acc-1", "date": "2026-05-10T00:00:00.000Z", "description": "PAG*IFOOD",
                    "descriptionRaw": "PAG*IFOOD SAO PAULO", "type": "DEBIT", "amount": -45.9, "currencyCode": "BRL",
                    "category": "Food delivery", "categoryId": "11020000", "status": "POSTED" }),
            changes,
        )
    }

    fn mapped(changes: Value) -> Transaction {
        tx(changes).map("now").unwrap()
    }

    #[test]
    fn the_sign_comes_from_the_type() {
        assert_eq!(mapped(json!({ "amount": 45.9 })).amount_cents, -45_90);
        assert_eq!(mapped(json!({ "amount": -45.9 })).amount_cents, -45_90);
        assert_eq!(mapped(json!({ "amount": 100, "type": "CREDIT" })).amount_cents, 100_00);
    }

    #[test]
    fn maps_transactions() {
        let t = mapped(json!({}));
        assert_eq!((t.date.as_str(), t.description.as_str(), t.status), ("2026-05-10", "Pag Ifood", Status::Posted));
        let card = json!({ "purchaseDate": "2026-04-28T00:00:00Z", "installmentNumber": 2, "totalInstallments": 10 });
        let t = mapped(
            json!({ "creditCardMetadata": card, "merchant": { "name": "IFOOD", "businessName": "X", "cnpj": "1" } }),
        );
        assert_eq!((t.date.as_str(), t.installment_number, t.total_installments), ("2026-04-28", Some(2), Some(10)));
        assert_eq!(t.merchant_name.as_deref(), Some("Ifood"));
        assert!(tx(json!({ "date": "ontem" })).map("now").is_err());
    }

    #[test]
    fn maps_cards_and_connectors() {
        let a = account(
            json!({ "type": "CREDIT", "balance": 812.5, "creditData": { "creditLimit": 5000 }, "marketingName": "Ultra" }),
        );
        assert_eq!((a.balance_cents().unwrap(), a.credit_limit_cents().unwrap()), (812_50, Some(5_000_00)));
        assert_eq!(a.display_name(), "Ultra");
        let bank = item(json!({})).connector.into_option();
        assert_eq!((bank.primary_color.as_deref(), bank.health.as_str()), (Some("#ef294b"), "ONLINE"));
    }

    #[test]
    fn only_encrypted_gateways_or_this_computer() {
        let gateway = |url: &str| Access::Gateway { url: url.into(), token: "t".into() }.validate().is_ok();
        assert!(gateway("https://servidor.exemplo") && gateway("http://localhost:8080") && gateway("http://127.0.0.1"));
        assert!(
            !gateway("http://servidor.exemplo")
                && !gateway("http://localhost:1@servidor.exemplo")
                && !gateway("https://a@b.c")
                && !gateway("http://localhost.exemplo.com")
                && !gateway("file:///x")
        );
    }

    /// Answers each request in order and returns what was received.
    fn server(replies: Vec<(u16, &'static str)>) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let handle = std::thread::spawn(move || {
            let mut seen = Vec::new();
            for (status, body) in replies {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let (mut head, mut length) = (String::new(), 0);
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        length = value.trim().parse().unwrap();
                    }
                    if line == "\r\n" {
                        break;
                    }
                    head.push_str(&line);
                }
                let mut payload = vec![0; length];
                reader.read_exact(&mut payload).unwrap();
                seen.push(head + &String::from_utf8(payload).unwrap());
                let location = if status == 302 { "location: http://127.0.0.1:1/roubo\r\n" } else { "" };
                write!(
                    stream,
                    "HTTP/1.1 {status} X\r\n{location}connection: close\r\ncontent-length: {}\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
            seen
        });
        (base, handle)
    }

    fn direct() -> Access {
        Access::Direct { client_id: "id".into(), client_secret: "segredo".into() }
    }

    #[test]
    fn follows_cursors_retries_and_renews_the_key() {
        let entry = r#"{"results":[{"id":"t1","accountId":"a","date":"2026-05-10","type":"DEBIT","amount":1}],"next":"/v2/transactions?accountId=a&after=c%2B1"}"#;
        let (base, handle) = server(vec![
            (200, r#"{"apiKey":"k1"}"#),
            (401, "{}"),
            (200, r#"{"apiKey":"k2"}"#),
            (200, entry),
            (503, "{}"),
            (200, r#"{"results":[],"next":null}"#),
        ]);
        let found = Client::at(&base, direct()).transactions("a", "2026-01-01").unwrap();
        assert_eq!(found.len(), 1);
        let seen = handle.join().unwrap();
        assert!(seen[0].starts_with("POST /auth ") && seen[0].contains("segredo"));
        assert!(seen[3].contains("k2") && !seen[3].contains("segredo"));
        assert!(
            seen[5].starts_with("GET /v2/transactions?accountId=a&dateFrom=2026-01-01&after=c%2B1 "),
            "{}",
            seen[5]
        );
    }

    #[test]
    fn an_unknown_next_page_is_an_error_not_a_short_list() {
        let (base, handle) = server(vec![(200, r#"{"results":[],"next":"/v2/transactions?page=2"}"#)]);
        let client = Client::at(&base, Access::Gateway { url: base.clone(), token: "t".into() });
        assert!(client.transactions("a", "2026-01-01").unwrap_err().to_string().contains("não reconheço"));
        handle.join().unwrap();
    }

    #[test]
    fn never_follows_a_redirect_with_credentials() {
        let (base, handle) = server(vec![(302, "")]);
        let client = Client::at(&base, Access::Gateway { url: base.clone(), token: "t".into() });
        assert!(client.item("i").unwrap_err().to_string().contains("302"));
        assert!(handle.join().unwrap()[0].to_ascii_lowercase().contains("authorization: bearer t"));
    }

    #[test]
    fn writes_are_not_repeated_after_a_server_error() {
        let (base, handle) = server(vec![(500, r#"{"message":"interno"}"#)]);
        let client = Client::at(&base, Access::Gateway { url: base.clone(), token: "t".into() });
        assert!(client.connect_token(None, true).unwrap_err().to_string().contains("interno"));
        assert!(handle.join().unwrap()[0].contains(r#""avoidDuplicates":false"#));
        assert!(client.connect_token(Some("../auth"), false).is_err());
    }
}
