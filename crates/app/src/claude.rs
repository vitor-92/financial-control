//! The two ways to ask Claude to read a sentence: the user's own Claude Code (already signed in,
//! nothing to configure) or an API key of theirs. Either way it only receives the sentence and
//! the list of categories (ADR-0007).

use crate::error::{Error, Result, invalid};
use crate::pluggy::http_agent;
use finance_core::categorization_command::ModelCommand;
use serde_json::{Value, json};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub trait Interpreter {
    fn interpret(&self, instruction: &str, catalog: &str) -> Result<ModelCommand>;
}

const TIMEOUT: Duration = Duration::from_secs(90);
const API_MODEL: &str = "claude-opus-5-5";

const SYSTEM: &str = r#"You turn a Brazilian user's instruction (pt-BR) about recategorizing bank transactions into a structured filter + target.
You never see transactions; local code applies your output after the user confirms a preview.

Fields:
- text: a distinctive substring of the transaction description ONLY if the user names one (payee, merchant, keyword like "financiamento", "Pagamento de fatura"). Never invent one. matchType "contains" unless the user asks for an exact or "começa com" match.
- direction: "out" for contas, pagamentos, gastos, saídas, débitos, Pix enviado; "in" for recebimentos, entradas, salário, Pix recebido; otherwise "any".
- minAmount/maxAmount: positive numbers in reais. An exact value ("de 2600 reais", "R$ 2.600") → min = max = that value. "acima de X" → min only. "até X" → max only. "cerca de/uns X" → ±3%.
- currentCategoryId: set only when the user restricts by the category the transactions are in now ("os Pix a terceiros de 100 reais…"). Use an id from the catalog.
- targetCategoryId: the catalog id whose meaning best matches the destination (e.g. financiamento/empréstimo → the debts category). If nothing in the catalog fits, set it null and fill newCategoryName (short pt-BR title case) and newCategoryGroup (essencial = needs, estilo = wants, financeiro = savings/debts, renda = income, transferencia = moves between own accounts or card bill payments).
- applyToFuture: true unless the user says it is only for past/these transactions.
- summary: one short pt-BR sentence of what will happen, e.g. "Saídas de R$ 2.600,00 → Empréstimos e financiamentos".
- If the instruction is not about categorizing transactions, or is too vague to filter safely, set understood=false and explain in reason (pt-BR, one sentence) what is missing. Fill the other fields with null/"any"/"contains"/false."#;

fn schema() -> Value {
    let text = json!({ "type": ["string", "null"] });
    let number = json!({ "type": ["number", "null"] });
    let groups = ["renda", "essencial", "estilo", "financeiro", "transferencia"];
    let properties = json!({
        "understood": { "type": "boolean" },
        "reason": text,
        "summary": { "type": "string" },
        "text": text,
        "matchType": { "type": "string", "enum": ["contains", "equals", "starts_with"] },
        "direction": { "type": "string", "enum": ["any", "in", "out"] },
        "minAmount": number,
        "maxAmount": number,
        "currentCategoryId": text,
        "targetCategoryId": text,
        "newCategoryName": text,
        "newCategoryGroup": { "anyOf": [{ "type": "string", "enum": groups }, { "type": "null" }] },
        "applyToFuture": { "type": "boolean" },
    });
    let required: Vec<&String> = properties.as_object().expect("an object").keys().collect();
    json!({ "type": "object", "additionalProperties": false, "required": required, "properties": properties })
}

fn prompt(instruction: &str, catalog: &str) -> String {
    format!("<categories>\n{catalog}\n</categories>\n\n<instruction>\n{instruction}\n</instruction>")
}

const UNUSABLE: &str = "O Claude não devolveu uma resposta válida. Tente de novo.";

fn command(value: Value) -> Result<ModelCommand> {
    serde_json::from_value(value).or_else(|_| invalid(UNUSABLE))
}

/// The user's installed Claude Code, run once per request with no tools, no project, no saved
/// session: it can only read the prompt and answer.
pub struct ClaudeCode {
    executable: PathBuf,
}

impl ClaudeCode {
    pub fn find() -> Option<Self> {
        let path = std::env::var_os("PATH").unwrap_or_default();
        let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from);
        let native = home.map(|h| h.join(".local").join("bin"));
        std::env::split_paths(&path).chain(native).find_map(|folder| Self::in_folder(&folder))
    }

    fn in_folder(folder: &Path) -> Option<Self> {
        // npm puts a script in the PATH; the real program is next to it. Scripts are avoided
        // because arguments with quotes and line breaks do not survive cmd.exe.
        let npm = folder.join("node_modules/@anthropic-ai/claude-code/bin/claude.exe");
        let name = if cfg!(windows) { "claude.exe" } else { "claude" };
        [folder.join(name), npm].into_iter().find(|p| p.is_file()).map(|executable| Self { executable })
    }

    fn run(&self, input: &str) -> Result<Vec<u8>> {
        // An empty folder, so no project instructions are picked up.
        let folder = std::env::temp_dir().join("financas-assistente");
        std::fs::create_dir_all(&folder)?;
        let schema = schema().to_string();
        let mut process = Command::new(&self.executable);
        process
            .current_dir(&folder)
            .args(["-p", "--output-format", "json", "--json-schema", &schema, "--system-prompt", SYSTEM])
            .args(["--tools", "", "--strict-mcp-config", "--safe-mode", "--no-session-persistence"])
            .args(["--model", "opus", "--effort", "low"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            process.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = process.spawn()?;
        let (mut stdin, mut stdout) = (child.stdin.take().expect("piped"), child.stdout.take().expect("piped"));
        let reader = std::thread::spawn(move || {
            let mut out = Vec::new();
            stdout.read_to_end(&mut out).map(|_| out)
        });
        // If it exited early, the answer below explains better than a broken pipe.
        let _ = stdin.write_all(input.as_bytes());
        drop(stdin);
        let started = Instant::now();
        while child.try_wait()?.is_none() {
            if started.elapsed() > TIMEOUT {
                child.kill()?;
                child.wait()?;
                return invalid("O Claude Code demorou demais para responder. Tente de novo.");
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        Ok(reader.join().map_err(|_| Error::Invalid(UNUSABLE.into()))??)
    }
}

/// `{"type":"result","is_error":false,"structured_output":{…}}`
fn parse_cli(output: &[u8]) -> Result<ModelCommand> {
    let Ok(mut answer) = serde_json::from_slice::<Value>(output) else {
        return invalid("O Claude Code não respondeu. Abra um terminal, rode “claude” e confira se está conectado.");
    };
    if answer["is_error"] == true {
        let expired = matches!(answer["api_error_status"].as_i64(), Some(401 | 403))
            || answer["result"].as_str().is_some_and(|t| t.contains("/login"));
        return invalid(if expired {
            "O Claude Code não está conectado. Abra um terminal, rode “claude” e entre na sua conta."
        } else {
            "O Claude Code não conseguiu atender agora. Confira o limite da sua conta e tente de novo."
        });
    }
    command(answer["structured_output"].take())
}

impl Interpreter for ClaudeCode {
    fn interpret(&self, instruction: &str, catalog: &str) -> Result<ModelCommand> {
        parse_cli(&self.run(&prompt(instruction, catalog))?)
    }
}

/// The user's own Anthropic API key. There is no official Rust SDK, so this is plain HTTP.
pub struct Api {
    key: String,
}

impl Api {
    pub const fn new(key: String) -> Self {
        Self { key }
    }
}

fn parse_api(status: u16, body: &Value) -> Result<ModelCommand> {
    match status {
        200 => {}
        401 | 403 => return invalid("A chave da Anthropic foi recusada. Confira em Configurações."),
        429 => return invalid("Limite da sua conta da Anthropic atingido. Tente mais tarde."),
        _ => return invalid(format!("Falha ao falar com o Claude (HTTP {status}).")),
    }
    if body["stop_reason"] == "refusal" {
        return invalid("O Claude recusou esse pedido. Tente reformular.");
    }
    let text = body["content"].as_array().into_iter().flatten().find(|b| b["type"] == "text");
    let answer = text.and_then(|b| b["text"].as_str()).and_then(|t| serde_json::from_str(t).ok());
    answer.map_or_else(|| invalid(UNUSABLE), command)
}

impl Interpreter for Api {
    fn interpret(&self, instruction: &str, catalog: &str) -> Result<ModelCommand> {
        let body = json!({
            "model": API_MODEL,
            "max_tokens": 4096,
            // Policy declines are rerouted by the server instead of coming back empty.
            "fallbacks": "default",
            "system": SYSTEM,
            "messages": [{ "role": "user", "content": prompt(instruction, catalog) }],
            "output_config": { "effort": "low", "format": { "type": "json_schema", "schema": schema() } },
        });
        let offline = || Error::Invalid("Não foi possível contatar o Claude. Verifique a conexão.".into());
        let mut response = http_agent(TIMEOUT)
            .post("https://api.anthropic.com/v1/messages")
            .header("x-api-key", &self.key)
            .header("anthropic-version", "2026-10-21")
            .header("anthropic-beta", "server-side-fallback-2026-07-01")
            .send_json(&body)
            .map_err(|_| offline())?;
        let status = response.status().as_u16();
        parse_api(status, &response.body_mut().read_json().unwrap_or_default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer() -> Value {
        json!({ "understood": true, "reason": null, "summary": "s", "text": "uber", "matchType": "contains",
                "direction": "out", "minAmount": null, "maxAmount": 50.5, "currentCategoryId": null,
                "targetCategoryId": "transporte", "newCategoryName": null, "newCategoryGroup": null, "applyToFuture": true })
    }

    #[test]
    fn the_schema_asks_for_exactly_what_is_read() {
        let schema = schema();
        assert_eq!(schema["required"].as_array().unwrap().len(), answer().as_object().unwrap().len());
        for key in answer().as_object().unwrap().keys() {
            assert!(!schema["properties"][key].is_null(), "{key}");
        }
    }

    #[test]
    fn reads_claude_code_answers() {
        let ok = json!({ "type": "result", "is_error": false, "structured_output": answer() }).to_string();
        assert_eq!(parse_cli(ok.as_bytes()).unwrap().target_category_id.as_deref(), Some("transporte"));
        for (output, expected) in [
            (json!({ "is_error": true, "result": "Please run /login" }).to_string(), "entre na sua conta"),
            (json!({ "is_error": true, "api_error_status": 429 }).to_string(), "limite"),
            (json!({ "is_error": false, "structured_output": null }).to_string(), "válida"),
            (String::new(), "não respondeu"),
        ] {
            let error = parse_cli(output.as_bytes()).unwrap_err().to_string();
            assert!(error.contains(expected), "{error}");
        }
    }

    #[test]
    fn reads_api_answers() {
        let content = json!([{ "type": "thinking", "thinking": "" }, { "type": "text", "text": answer().to_string() }]);
        assert_eq!(parse_api(200, &json!({ "content": content })).unwrap().max_amount, Some(50.5));
        assert!(parse_api(200, &json!({ "stop_reason": "refusal" })).unwrap_err().to_string().contains("recusou"));
        assert!(parse_api(401, &Value::Null).unwrap_err().to_string().contains("chave"));
    }

    #[test]
    fn finds_the_program_behind_the_npm_script() {
        let dir = tempfile::tempdir().unwrap();
        assert!(ClaudeCode::in_folder(dir.path()).is_none());
        let bin = dir.path().join("node_modules/@anthropic-ai/claude-code/bin");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("claude.exe"), "").unwrap();
        assert!(ClaudeCode::in_folder(dir.path()).is_some());
    }

    /// Uses the signed-in account: `cargo test -p finance-app real_claude -- --ignored`.
    #[test]
    #[ignore = "calls Claude"]
    fn real_claude_code_understands_an_instruction() {
        let catalog = "transporte | Transporte | group=essencial | kind=expense\ndividas | Empréstimos e financiamentos | group=financeiro | kind=expense";
        let claude = ClaudeCode::find().expect("Claude Code installed");
        let command = claude.interpret("todas as contas de 2600 reais são financiamento", catalog).unwrap();
        assert!(command.understood);
        assert_eq!(command.target_category_id.as_deref(), Some("dividas"));
        assert_eq!((command.min_amount, command.max_amount), (Some(2600.0), Some(2600.0)));
    }
}
