import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { setTimeout } from "node:timers/promises";

const [profile, requestedPort] = process.argv.slice(2);
const host = "127.0.0.1";
const socket = net.createServer();
await new Promise((resolve, reject) => {
  socket.once("error", reject);
  socket.listen(Number(requestedPort || 0), host, resolve);
});
const port = String(socket.address().port);
await new Promise((resolve, reject) => socket.close((error) => error ? reject(error) : resolve()));

const env = {
  ...process.env,
  HOSTNAME: host,
  PORT: port,
  DATABASE_PATH: path.join(profile, "finance.db"),
  FINANCE_DESKTOP: "1",
  FINANCE_DESKTOP_ORIGIN: "http://" + host + ":" + port,
  NEXT_TELEMETRY_DISABLED: "1",
};
for (const name of ["PLUGGY_CLIENT_ID", "PLUGGY_CLIENT_SECRET", "ANTHROPIC_API_KEY"]) delete env[name];
const server = spawn(process.execPath, ["server.js"], { env, stdio: "inherit" });
const exited = new Promise((resolve, reject) => {
  server.once("exit", resolve);
  server.once("error", reject);
});
function stop() {
  server.kill();
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
try {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (server.exitCode !== null) throw new Error("Servidor local encerrou.");
    const ready = await fetch(env.FINANCE_DESKTOP_ORIGIN + "/api/health", {
      signal: AbortSignal.timeout(1000),
    }).then((response) => response.ok, () => false);
    if (ready) {
      console.log("APP_URL=" + env.FINANCE_DESKTOP_ORIGIN);
      if (!process.env.FINANCE_DESKTOP_NO_BROWSER) {
        await new Promise((resolve, reject) => {
          const browser = spawn("rundll32.exe", ["url.dll,FileProtocolHandler", env.FINANCE_DESKTOP_ORIGIN], {
            windowsHide: true,
            stdio: "ignore",
          });
          browser.once("error", reject);
          browser.once("exit", (code) => code === 0 ? resolve() : reject(new Error("Falha ao abrir o navegador.")));
        });
      }
      process.exitCode = (await exited) ?? 0;
      break;
    }
    if (attempt === 79) throw new Error("Servidor local nao respondeu.");
    await setTimeout(250);
  }
} finally {
  stop();
}
