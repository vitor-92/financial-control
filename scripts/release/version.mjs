import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const [requested = "auto", mode] = process.argv.slice(2);
const positions = ["major", "minor", "patch"];
if (!["auto", ...positions].includes(requested) || (mode && mode !== "--apply")) {
  throw new Error("Uso: node scripts/release/version.mjs [auto|major|minor|patch] [--apply]");
}

const configPath = "src-tauri/tauri.conf.json";
const config = JSON.parse(readFileSync(configPath, "utf8"));
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const tags = git("tag", "--list", "app-v*", "--sort=-version:refname").trim().split(/\r?\n/);
const stableTag = tags.find((tag) => /^app-v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(tag));
if (!/^\d+\.\d+\.\d+$/.test(config.version)) throw new Error("Versão inicial inválida na configuração Tauri.");

function detectIncrement() {
  if (!stableTag) return "patch";
  git("merge-base", "--is-ancestor", stableTag, "HEAD");
  const history = git("log", `${stableTag}..HEAD`, "--format=%B%x00").split("\0").map((message) => message.trim());
  if (history.some((message) => /^\w+(?:\([^\n]+\))?!:/.test(message) || /^BREAKING[ -]CHANGE:/m.test(message))) return "major";
  if (history.some((message) => /^feat(?:\([^\n]+\))?:/.test(message))) return "minor";
  return "patch";
}

const bump = requested === "auto" ? detectIncrement() : requested;
// For the first release, patch uses the initial version defined in Tauri.
const components = (stableTag?.slice("app-v".length) ?? config.version).split(".").map(Number);
if (stableTag || bump !== "patch") {
  const position = positions.indexOf(bump);
  components[position]++;
  components.fill(0, position + 1);
}
const version = components.join(".");

if (mode === "--apply") {
  config.version = version;
  writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
}
console.log(version);
