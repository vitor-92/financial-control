//! Forwards the few Pluggy calls the app needs, adding our credentials. Bank data goes through
//! memory only: nothing is written, cached or logged. What is remembered is which connection
//! belongs to whom (ids, no names or values), for a few minutes, to avoid asking on every page.

pub mod license;

use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
use axum::http::{HeaderValue, Method, StatusCode, header};
use axum::middleware::{Next, from_fn_with_state};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Extension, Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const PLUGGY_API: &str = "https://api.pluggy.ai";
/// Pluggy's key lasts 2 hours.
const KEY_LIFETIME: Duration = Duration::from_secs(110 * 60);
const OWNER_LIFETIME: Duration = Duration::from_secs(10 * 60);
const MAX_REMEMBERED: usize = 50_000;
const REQUESTS_PER_MINUTE: u32 = 240;
const MAX_REQUEST: usize = 8 * 1024;
/// Together they bound the memory in use: a page of transactions is far below 8 MiB.
const MAX_RESPONSE: usize = 8 * 1024 * 1024;
const PARALLEL_REQUESTS: usize = 8;

pub struct Config {
    pub client_id: String,
    pub client_secret: String,
    /// Signs the access codes.
    pub secret: Vec<u8>,
    pub revoked: Vec<String>,
    pub upstream: String,
}

/// Values that expire, bounded in number.
struct Recent<T>(Mutex<HashMap<String, (Instant, T)>>);

impl<T: Clone> Recent<T> {
    fn new() -> Self {
        Self(Mutex::new(HashMap::new()))
    }

    fn update<R>(&self, key: &str, lifetime: Duration, change: impl FnOnce(&mut Option<T>) -> R) -> R {
        let mut map = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if map.len() >= MAX_REMEMBERED {
            map.retain(|_, (at, _)| at.elapsed() < lifetime);
        }
        let current = map.get(key).filter(|(at, _)| at.elapsed() < lifetime).cloned();
        let since = current.as_ref().map_or_else(Instant::now, |(at, _)| *at);
        let mut value = current.map(|(_, v)| v);
        let result = change(&mut value);
        match value {
            Some(value) if map.len() < MAX_REMEMBERED || map.contains_key(key) => {
                map.insert(key.to_owned(), (since, value));
            }
            Some(_) => {}
            None => drop(map.remove(key)),
        }
        result
    }
}

struct Gateway {
    config: Config,
    http: reqwest::Client,
    key: tokio::sync::Mutex<Option<(Instant, String)>>,
    /// Item or account id → user.
    owners: Recent<String>,
    requests: Recent<u32>,
    slots: tokio::sync::Semaphore,
}

type Shared = Arc<Gateway>;

/// Every failure this server itself produces. The text never quotes the request.
struct Failure(StatusCode, &'static str);

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "message": self.1 }))).into_response()
    }
}

type Reply = Result<Response, Failure>;

const NOT_FOUND: Failure = Failure(StatusCode::NOT_FOUND, "Conexão não encontrada.");
const UPSTREAM: Failure = Failure(StatusCode::BAD_GATEWAY, "O serviço de Open Finance não respondeu.");

/// The authenticated user.
#[derive(Clone)]
struct User(String);

pub fn router(config: Config) -> Router {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        // A redirect could carry the credentials to another host.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("TLS available");
    let gateway = Arc::new(Gateway {
        config,
        http,
        key: tokio::sync::Mutex::new(None),
        owners: Recent::new(),
        requests: Recent::new(),
        slots: tokio::sync::Semaphore::new(PARALLEL_REQUESTS),
    });
    Router::new()
        .route("/connectors", get(connectors))
        .route("/connect_token", axum::routing::post(connect_token))
        .route("/items/{id}", get(item).delete(delete_item))
        .route("/accounts", get(accounts))
        .route("/v2/transactions", get(transactions))
        .route_layer(from_fn_with_state(gateway.clone(), authenticate))
        .route("/health", get(async || Json(json!({ "ok": true }))))
        .layer(DefaultBodyLimit::max(MAX_REQUEST))
        .with_state(gateway)
}

async fn authenticate(State(gateway): State<Shared>, mut request: Request, next: Next) -> Reply {
    let header = request.headers().get(header::AUTHORIZATION).and_then(|v| v.to_str().ok());
    let code = header.and_then(|h| h.strip_prefix("Bearer ")).unwrap_or("");
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(u64::MAX, |d| d.as_secs());
    let user = license::verify(&gateway.config.secret, code, now)
        .filter(|user| !gateway.config.revoked.iter().any(|r| r == user));
    let Some(user) = user.map(str::to_owned) else {
        return Err(Failure(StatusCode::FORBIDDEN, "Código de acesso inválido ou vencido."));
    };
    let count = gateway.requests.update(&user, Duration::from_secs(60), |n| {
        let next = n.unwrap_or(0) + 1;
        *n = Some(next);
        next
    });
    if count > REQUESTS_PER_MINUTE {
        return Err(Failure(StatusCode::TOO_MANY_REQUESTS, "Muitas requisições. Aguarde um minuto."));
    }
    request.extensions_mut().insert(User(user));
    let mut response = next.run(request).await;
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}

fn safe_id(id: &str) -> Result<&str, Failure> {
    let ok = (1..=100).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if ok { Ok(id) } else { Err(Failure(StatusCode::BAD_REQUEST, "Identificador inválido.")) }
}

struct Answer {
    status: StatusCode,
    body: axum::body::Bytes,
}

impl Answer {
    fn json(&self) -> Result<Value, Failure> {
        serde_json::from_slice(&self.body).map_err(|_| UPSTREAM)
    }
}

impl IntoResponse for Answer {
    fn into_response(self) -> Response {
        (self.status, [(header::CONTENT_TYPE, "application/json")], self.body).into_response()
    }
}

async fn read_limited(mut response: reqwest::Response) -> Result<axum::body::Bytes, Failure> {
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| UPSTREAM)? {
        if body.len() + chunk.len() > MAX_RESPONSE {
            return Err(UPSTREAM);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body.into())
}

impl Gateway {
    async fn api_key(&self) -> Result<String, Failure> {
        let mut key = self.key.lock().await;
        if let Some((_, value)) = key.as_ref().filter(|(at, _)| at.elapsed() < KEY_LIFETIME) {
            return Ok(value.clone());
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Auth {
            api_key: String,
        }
        let body = json!({ "clientId": self.config.client_id, "clientSecret": self.config.client_secret });
        let sent = self.http.post(format!("{}/auth", self.config.upstream)).json(&body).send().await;
        let auth: Auth = sent
            .and_then(reqwest::Response::error_for_status)
            .map_err(|_| UPSTREAM)?
            .json()
            .await
            .map_err(|_| UPSTREAM)?;
        *key = Some((Instant::now(), auth.api_key.clone()));
        Ok(auth.api_key)
    }

    async fn ask(
        &self,
        method: Method,
        path: &str,
        query: &[(&str, &str)],
        body: Option<&Value>,
    ) -> Result<Answer, Failure> {
        let _slot = self.slots.acquire().await.map_err(|_| UPSTREAM)?;
        for attempt in 0..2 {
            let key = self.api_key().await?;
            let url = format!("{}{path}", self.config.upstream);
            let mut request = self.http.request(method.clone(), url).query(query).header("x-api-key", key);
            if let Some(body) = body {
                request = request.json(body);
            }
            let response = request.send().await.map_err(|_| UPSTREAM)?;
            let status = response.status();
            if status == StatusCode::UNAUTHORIZED {
                *self.key.lock().await = None;
                if attempt == 0 {
                    continue;
                }
                // Our credentials' problem, not the user's.
                return Err(UPSTREAM);
            }
            return Ok(Answer { status, body: read_limited(response).await? });
        }
        Err(UPSTREAM)
    }

    fn remember(&self, id: &str, user: &str) {
        self.owners.update(id, OWNER_LIFETIME, |owner| *owner = Some(user.to_owned()));
    }

    fn known_owner(&self, id: &str) -> Option<String> {
        self.owners.update(id, OWNER_LIFETIME, |owner| owner.clone())
    }

    /// The item, if it belongs to the user. Someone else's looks the same as a missing one.
    async fn own_item(&self, user: &str, id: &str) -> Result<Answer, Failure> {
        let answer = self.ask(Method::GET, &format!("/items/{}", safe_id(id)?), &[], None).await?;
        if answer.status.is_client_error() {
            return Err(NOT_FOUND);
        }
        if !answer.status.is_success() {
            return Err(UPSTREAM);
        }
        if answer.json()?["clientUserId"] != user {
            return Err(NOT_FOUND);
        }
        self.remember(id, user);
        Ok(answer)
    }

    async fn check_item(&self, user: &str, id: &str) -> Result<(), Failure> {
        if let Some(owner) = self.known_owner(safe_id(id)?) {
            return if owner == user { Ok(()) } else { Err(NOT_FOUND) };
        }
        self.own_item(user, id).await.map(drop)
    }

    async fn check_account(&self, user: &str, id: &str) -> Result<(), Failure> {
        if let Some(owner) = self.known_owner(safe_id(id)?) {
            return if owner == user { Ok(()) } else { Err(NOT_FOUND) };
        }
        let account = self.ask(Method::GET, &format!("/accounts/{id}"), &[], None).await?;
        if !account.status.is_success() {
            return Err(NOT_FOUND);
        }
        let account = account.json()?;
        self.check_item(user, account["itemId"].as_str().ok_or(UPSTREAM)?).await?;
        self.remember(id, user);
        Ok(())
    }
}

#[derive(Deserialize)]
struct ConnectorsQuery {
    #[serde(default)]
    sandbox: bool,
}

async fn connectors(State(gateway): State<Shared>, Query(q): Query<ConnectorsQuery>) -> Reply {
    let sandbox = if q.sandbox { "true" } else { "false" };
    let query = [("countries", "BR"), ("sandbox", sandbox)];
    Ok(gateway.ask(Method::GET, "/connectors", &query, None).await?.into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TokenRequest {
    item_id: Option<String>,
    options: Option<TokenOptions>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TokenOptions {
    avoid_duplicates: Option<bool>,
}

async fn connect_token(
    State(gateway): State<Shared>,
    Extension(User(user)): Extension<User>,
    Json(input): Json<TokenRequest>,
) -> Reply {
    let avoid = input.options.and_then(|o| o.avoid_duplicates).unwrap_or(true);
    // The item is born tagged with its user; every later call checks that tag.
    let mut body = json!({ "options": { "clientUserId": user, "avoidDuplicates": avoid } });
    if let Some(id) = input.item_id {
        gateway.check_item(&user, &id).await?;
        body["itemId"] = json!(id);
    }
    Ok(gateway.ask(Method::POST, "/connect_token", &[], Some(&body)).await?.into_response())
}

async fn item(State(gateway): State<Shared>, Extension(User(user)): Extension<User>, Path(id): Path<String>) -> Reply {
    Ok(gateway.own_item(&user, &id).await?.into_response())
}

async fn delete_item(
    State(gateway): State<Shared>,
    Extension(User(user)): Extension<User>,
    Path(id): Path<String>,
) -> Reply {
    gateway.check_item(&user, &id).await?;
    Ok(gateway.ask(Method::DELETE, &format!("/items/{id}"), &[], None).await?.into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccountsQuery {
    item_id: String,
}

async fn accounts(
    State(gateway): State<Shared>,
    Extension(User(user)): Extension<User>,
    Query(q): Query<AccountsQuery>,
) -> Reply {
    gateway.check_item(&user, &q.item_id).await?;
    let answer = gateway.ask(Method::GET, "/accounts", &[("itemId", &q.item_id)], None).await?;
    if answer.status.is_success() {
        let accounts = answer.json()?;
        for id in accounts["results"].as_array().into_iter().flatten().filter_map(|a| a["id"].as_str()) {
            gateway.remember(id, &user);
        }
    }
    Ok(answer.into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TransactionsQuery {
    account_id: String,
    date_from: Option<String>,
    after: Option<String>,
}

async fn transactions(
    State(gateway): State<Shared>,
    Extension(User(user)): Extension<User>,
    Query(q): Query<TransactionsQuery>,
) -> Reply {
    gateway.check_account(&user, &q.account_id).await?;
    let mut query = vec![("accountId", q.account_id.as_str())];
    query.extend(q.date_from.as_deref().map(|from| ("dateFrom", from)));
    query.extend(q.after.as_deref().map(|after| ("after", after)));
    Ok(gateway.ask(Method::GET, "/v2/transactions", &query, None).await?.into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::Uri;
    use std::sync::atomic::{AtomicU32, Ordering};

    const SECRET: &[u8] = b"segredo-de-teste";

    async fn serve(router: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        base
    }

    /// Pluggy with one item and one account per user; the first key it issues is already expired.
    async fn fake_pluggy() -> String {
        static KEYS: AtomicU32 = AtomicU32::new(0);
        let auth = async |Json(body): Json<Value>| {
            assert_eq!(body["clientSecret"], "da-pluggy");
            Json(json!({ "apiKey": format!("k{}", KEYS.fetch_add(1, Ordering::Relaxed)) }))
        };
        let any = async |method: Method, uri: Uri, request: Request| {
            let headers = request.headers();
            assert!(headers.get("authorization").is_none(), "the user's code must not go upstream");
            if headers["x-api-key"] == "k0" {
                return (StatusCode::UNAUTHORIZED, Json(json!({})));
            }
            let (path, query) = (uri.path().to_owned(), uri.query().unwrap_or("").to_owned());
            let body = axum::body::to_bytes(request.into_body(), 10_000).await.unwrap();
            let body: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
            let ok = |v: Value| (StatusCode::OK, Json(v));
            match path.as_str() {
                "/items/item-ana" | "/items/item-bia" => {
                    ok(json!({ "id": path[7..], "clientUserId": path[12..], "method": method.as_str() }))
                }
                "/accounts/acc-ana" | "/accounts/acc-bia" => ok(json!({ "itemId": format!("item-{}", &path[14..]) })),
                "/accounts" => ok(json!({ "results": [{ "id": "acc-ana" }] })),
                "/connect_token" => ok(json!({ "accessToken": "t", "sent": body })),
                "/connectors" | "/v2/transactions" => ok(json!({ "results": [], "query": query })),
                _ => (StatusCode::NOT_FOUND, Json(json!({ "message": "item not found" }))),
            }
        };
        serve(Router::new().route("/auth", axum::routing::post(auth)).fallback(any)).await
    }

    struct Server(String);

    impl Server {
        async fn new() -> Self {
            Self(
                serve(router(Config {
                    client_id: "id".into(),
                    client_secret: "da-pluggy".into(),
                    secret: SECRET.to_vec(),
                    revoked: vec!["caio".into()],
                    upstream: fake_pluggy().await,
                }))
                .await,
            )
        }

        async fn send(&self, user: &str, method: Method, path: &str, body: Value) -> (u16, Value) {
            let request = reqwest::Client::new()
                .request(method, format!("{}{path}", self.0))
                .bearer_auth(license::issue(SECRET, user, u64::MAX));
            let request = if body.is_null() { request } else { request.json(&body) };
            let response = request.send().await.unwrap();
            assert!(!response.status().is_success() || response.headers()["cache-control"] == "no-store");
            (response.status().as_u16(), response.json().await.unwrap_or(Value::Null))
        }

        async fn get(&self, user: &str, path: &str) -> (u16, Value) {
            self.send(user, Method::GET, path, Value::Null).await
        }
    }

    #[tokio::test]
    async fn each_user_only_reaches_their_own_data() {
        let s = Server::new().await;
        assert_eq!(s.get("ana", "/items/item-ana").await.1["id"], "item-ana");
        for path in ["/items/item-bia", "/accounts?itemId=item-bia", "/v2/transactions?accountId=acc-bia"] {
            assert_eq!(s.get("ana", path).await.0, 404, "{path}");
        }
        // Nor can they tell someone else's from one that does not exist.
        assert_eq!(s.get("ana", "/items/item-bia").await, s.get("ana", "/items/nenhuma").await);
        // Also after the other user's ownership is remembered.
        assert_eq!(s.get("bia", "/v2/transactions?accountId=acc-bia").await.0, 200);
        assert_eq!(s.get("ana", "/v2/transactions?accountId=acc-bia").await.0, 404);
        assert_eq!(s.send("ana", Method::DELETE, "/items/item-bia", Value::Null).await.0, 404);
        assert_eq!(s.send("ana", Method::DELETE, "/items/item-ana", Value::Null).await.1["method"], "DELETE");
        assert_eq!(s.send("ana", Method::POST, "/connect_token", json!({ "itemId": "item-bia" })).await.0, 404);
        // Listing would return everybody's items.
        assert_eq!(s.get("ana", "/v2/items").await.0, 404);
    }

    #[tokio::test]
    async fn new_connections_are_tagged_with_their_user() {
        let s = Server::new().await;
        let forged =
            json!({ "options": { "clientUserId": "bia", "avoidDuplicates": false, "webhookUrl": "https://x" } });
        let sent = s.send("ana", Method::POST, "/connect_token", forged).await.1["sent"].clone();
        assert_eq!(sent, json!({ "options": { "clientUserId": "ana", "avoidDuplicates": false } }));
    }

    #[tokio::test]
    async fn forwards_only_known_parameters() {
        let s = Server::new().await;
        let path = "/v2/transactions?accountId=acc-ana&dateFrom=2026-01-01&after=c%2B1&extra=1";
        let query = s.get("ana", path).await.1["query"].clone();
        assert_eq!(query, "accountId=acc-ana&dateFrom=2026-01-01&after=c%2B1");
        assert_eq!(s.get("ana", "/connectors?countries=US&sandbox=true").await.1["query"], "countries=BR&sandbox=true");
        assert_eq!(s.get("ana", "/items/..%2Fauth").await.0, 400);
    }

    #[tokio::test]
    async fn refuses_strangers_revoked_users_and_floods() {
        let s = Server::new().await;
        let url = format!("{}/connectors", s.0);
        assert_eq!(reqwest::get(&url).await.unwrap().status(), 403);
        assert_eq!(s.get("caio", "/connectors").await.0, 403);
        assert_eq!(reqwest::get(format!("{}/health", s.0)).await.unwrap().status(), 200);
        for _ in 0..REQUESTS_PER_MINUTE {
            // Refused before reaching Pluggy, and still counted.
            assert_eq!(s.get("duda", "/items/inv%20alido").await.0, 400);
        }
        let last = reqwest::Client::new().get(&url).bearer_auth(license::issue(SECRET, "duda", u64::MAX));
        assert_eq!(last.send().await.unwrap().status(), 429);
    }
}
