/**
 * Drives the real window (WebView2 over the DevTools protocol) on a throwaway profile:
 *   npm run desktop:e2e [-- <folder for screenshots>]
 * Needs a build with the interface embedded: `npm run desktop:debug`, or another executable in
 * FINANCAS_EXE (the installed one, for instance).
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const exe = path.resolve(process.env.FINANCAS_EXE || "target/debug/financas.exe");
if (!existsSync(exe)) throw new Error("Rode antes: npm run desktop:debug");
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });

const root = mkdtempSync(path.join(tmpdir(), "financas-e2e-"));
const profile = path.join(root, "perfil");
const port = 9300 + Math.floor(Math.random() * 500);
const env = {
  ...process.env,
  FINANCAS_PROFILE: profile,
  WEBVIEW2_USER_DATA_FOLDER: path.join(root, "webview"),
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const problems = [];

async function until(what, probe, limit = 15_000) {
  for (const start = Date.now(); Date.now() - start < limit; await sleep(80)) {
    const value = await probe();
    if (value) return value;
  }
  throw new Error(`Não aconteceu a tempo: ${what}`);
}

class Page {
  static async open() {
    const target = await until("abrir a janela", async () => {
      const list = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json(), () => []);
      return list.find((t) => t.type === "page" && t.url.includes("tauri"));
    });
    const page = new Page();
    page.socket = new WebSocket(target.webSocketDebuggerUrl);
    page.pending = new Map();
    page.next = 0;
    await new Promise((done, fail) => ((page.socket.onopen = done), (page.socket.onerror = fail)));
    page.socket.onmessage = ({ data }) => {
      const { id, result, error, method, params } = JSON.parse(data);
      if (id) page.pending.get(id)?.(error ? { failure: error.message } : result);
      if (method === "Runtime.exceptionThrown") problems.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.exception?.value ?? params.exceptionDetails.text);
      if (method === "Log.entryAdded" && params.entry.level === "error") problems.push(params.entry.text);
    };
    for (const domain of ["Runtime", "Log", "Page"]) await page.send(`${domain}.enable`);
    await until("carregar a primeira tela", () => page.run(`Boolean(document.querySelector("h1"))`));
    return page;
  }

  send(method, params = {}) {
    const id = ++this.next;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((done) => this.pending.set(id, done));
  }

  async run(expression) {
    const { result, exceptionDetails, failure } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (failure || exceptionDetails) throw new Error(failure ?? exceptionDetails.exception?.description);
    return result.value;
  }

  /** Ignores case: innerText reflects labels that CSS shows in capitals. */
  see(text) {
    return until(`ver “${text}”`, () => this.run(`document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`));
  }

  async click(label) {
    const find = `[...(document.querySelector('dialog[open], [role="dialog"]') ?? document).querySelectorAll("button, a, summary")].find((e) => e.offsetParent && !e.disabled && (e.innerText.trim() === ${JSON.stringify(label)} || e.title === ${JSON.stringify(label)}))`;
    await until(`o botão “${label}”`, () => this.run(`Boolean(${find})`));
    await this.run(`${find}.click()`);
  }

  fill(selector, value) {
    return this.run(`{
      const field = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
    }`);
  }

  async go(address, title) {
    await this.run(`location.hash = ${JSON.stringify(address)}`);
    await until(`a tela ${title}`, () => this.run(`document.querySelector("h1")?.innerText === ${JSON.stringify(title)}`));
  }

  async shot(name) {
    if (!shots) return;
    await sleep(350); // chart animation
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, "base64"));
  }
}

let app;
let current;
async function start() {
  app = spawn(exe, [], { env, stdio: "ignore" });
  current = await Page.open();
  return current;
}
async function stop() {
  const closed = new Promise((done) => app.once("exit", done));
  app.kill();
  await closed;
  await sleep(500);
}

const SCREENS = [
  ["/", "Visão geral"], ["/transacoes", "Transações"], ["/orcamentos", "Orçamentos"], ["/metas", "Metas"],
  ["/planejamento", "Planejamento"], ["/recorrentes", "Recorrentes"], ["/relatorios", "Relatórios"],
  ["/contas", "Contas e instituições"], ["/categorias", "Categorias"], ["/regras", "Regras"], ["/configuracoes", "Configurações"],
];

try {
  let page = await start();
  await page.see("Só conhecer");
  await page.shot("00-vazio");

  await page.click("Usar dados de exemplo");
  await page.see("Seguro para gastar");
  for (const [index, [address, title]] of SCREENS.entries()) {
    await page.go(address, title);
    await page.shot(`${String(index + 1).padStart(2, "0")}-${title.toLowerCase().replaceAll(" ", "-")}`);
  }

  // Removing asks first: "Cancelar" keeps it, "Remover" removes it.
  await page.go("/orcamentos", "Orçamentos");
  const removable = () => page.run(`document.querySelectorAll('[title="Remover orçamento"]').length`);
  const before = await removable();
  await page.click("Remover orçamento");
  await page.click("Cancelar");
  await sleep(300);
  if ((await removable()) !== before) problems.push("removeu o orçamento sem esperar a confirmação");
  await page.click("Remover orçamento");
  await page.click("Remover");
  await until("remover o orçamento", async () => (await removable()) === before - 1);

  // A budget typed in reais ends up in the list, formatted.
  await page.go("/orcamentos", "Orçamentos");
  await page.fill('form select[name="categoryId"]', "moradia");
  await page.fill('form input[name="amount"]', "3.100,50");
  await page.click("Salvar orçamento");
  await page.see("3.100,50");
  // A mistake is explained and what was typed stays.
  await page.fill('form input[name="amount"]', "abc");
  await page.click("Salvar orçamento");
  await page.see("Valor inválido");
  if ((await page.run(`document.querySelector('form input[name="amount"]').value`)) !== "abc") problems.push("o formulário apagou o que foi digitado");

  // Filters live in the address, and changing a category is kept.
  await page.go("/transacoes", "Transações");
  await page.fill('input[name="q"]', "ifood");
  await page.click("Filtrar");
  await until("filtrar", () => page.run(`location.hash.includes("q=ifood")`));
  await page.go("/transacoes?revisar=1", "Revisar transações");
  await page.click("Criar regra a partir desta transação");
  await page.see("Quando a descrição contém");
  await page.click("Criar regra");
  await until("a regra ser criada", () => page.run(`!document.querySelector('[role="dialog"]')`));

  // One account at a time.
  await page.go("/", "Visão geral");
  await page.run(`document.querySelector('[aria-haspopup="listbox"]').click()`);
  await page.run(`[...document.querySelectorAll('[role="option"]')].at(-1).click()`);
  await until("trocar de conta", () => page.run(`document.querySelector("h1").innerText !== "Visão geral"`));
  await page.shot("20-uma-conta");
  await page.click("Ver todas as contas");
  await page.see("Seguro para gastar");

  // Narrow window: no sideways scroll of the page.
  await page.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: false });
  for (const [address] of SCREENS) {
    await page.run(`location.hash = ${JSON.stringify(address)}`);
    await sleep(250);
    const extra = await page.run("document.documentElement.scrollWidth - innerWidth");
    if (extra <= 0) continue;
    const culprit = await page.run(`(() => {
      const wide = [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).at(-1);
      return wide ? wide.tagName + "." + wide.className + " " + wide.textContent.slice(0, 40) : "?";
    })()`);
    problems.push(`${address} passa ${extra}px da janela estreita: ${culprit}`);
  }
  await page.shot("21-estreita");
  await page.send("Emulation.clearDeviceMetricsOverride");

  // Both themes, whatever the one in Windows.
  await page.run(`location.hash = "/"`);
  for (const theme of ["light", "dark"]) {
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
    await page.shot(`22-${theme}`);
  }

  // Claude reads the same numbers through MCP, with the window open.
  const talk = [
    { id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "e2e", version: "1" } } },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/call", params: { name: "get_budgets", arguments: {} } },
  ];
  const mcp = spawnSync(exe, ["--mcp"], { env, input: talk.map((m) => JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n").join(""), encoding: "utf8", timeout: 15_000 });
  if (!mcp.stdout?.includes("3.100,50")) problems.push(`o MCP não mostra o orçamento criado na janela: ${mcp.stderr || mcp.stdout}`);

  // Closed and opened again: the data is there, and nothing on disk is readable.
  await stop();
  const file = readFileSync(path.join(profile, "finance.db"));
  if (file.includes("SQLite format 3") || file.includes("exemplo")) problems.push("o banco está legível em disco");
  page = await start();
  await page.go("/orcamentos", "Orçamentos");
  await page.see("3.100,50");

  // Lost keys: the app explains, and starts over without deleting the old file.
  await stop();
  rmSync(path.join(profile, "keys.dpapi"));
  page = await start();
  await page.see("Não consegui abrir seus dados");
  await page.shot("23-chave-perdida");
  await page.click("Começar vazio e restaurar um backup");
  await page.click("Começar vazio");
  await page.see("Só conhecer");
  if (!readdirSync(profile).some((name) => name.startsWith("inacessivel-"))) problems.push("o banco antigo não foi guardado");
} catch (error) {
  problems.push(error.message);
  if (current) {
    await current.shot("99-falha").catch(() => {});
    problems.push(`na tela: ${await current.run("document.body.innerText.slice(0, 600)").catch(() => "(sem resposta)")}`);
  }
} finally {
  if (app?.exitCode === null) await stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
if (problems.length) {
  console.error(problems.map((p) => `✖ ${p}`).join("\n"));
  process.exitCode = 1;
} else console.log("✔ janela conferida");
