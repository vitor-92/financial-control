import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const scripts = resolve("scripts/release");
let workspace: string;

function git(...args: string[]) {
  execFileSync("git", ["-c", "user.name=Finanças Test", "-c", "user.email=release@example.invalid", "-c", "commit.gpgsign=false", "-c", "tag.gpgSign=false", ...args], {
    cwd: workspace,
    stdio: "pipe",
  });
}

function run(script: string, ...args: string[]) {
  return execFileSync(process.execPath, [join(scripts, script), ...args], {
    cwd: workspace,
    encoding: "utf8",
  }).trim();
}

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "financas-release-"));
  mkdirSync(join(workspace, "src-tauri"));
  writeFileSync(join(workspace, "src-tauri/tauri.conf.json"), '{ "version": "0.1.0" }');
});

afterEach(() => rmSync(workspace, { force: true, recursive: true }));

describe("release Windows", () => {
  it("usa a versão inicial e incrementa a maior tag estável em ordem numérica", () => {
    git("init", "--quiet");
    git("commit", "--allow-empty", "--quiet", "-m", "fixture");
    expect(run("version.mjs", "patch")).toBe("0.1.0");
    expect(run("version.mjs", "auto")).toBe("0.1.0");
    for (const tag of ["app-v0.9.9", "app-v0.10.2", "app-v99.0.0-preview"]) git("tag", tag);
    expect(run("version.mjs", "auto")).toBe("0.10.3");
    git("commit", "--allow-empty", "--quiet", "-m", "feat(desktop): aviso de atualização");
    expect(run("version.mjs", "auto")).toBe("0.11.0");
    git("commit", "--allow-empty", "--quiet", "-m", "fix!: troca de formato");
    expect(run("version.mjs", "auto")).toBe("1.0.0");
    expect(run("version.mjs", "minor")).toBe("0.11.0");
    expect(run("version.mjs", "major")).toBe("1.0.0");
    expect(run("version.mjs", "patch", "--apply")).toBe("0.10.3");
    expect(JSON.parse(readFileSync(join(workspace, "src-tauri/tauri.conf.json"), "utf8"))).toEqual({ version: "0.10.3" });
  }, 20_000);

  it("liga o instalador e sua assinatura à versão exata no manifesto", () => {
    mkdirSync(join(workspace, "nsis"));
    writeFileSync(join(workspace, "nsis/install.exe"), "fixture");
    writeFileSync(join(workspace, "nsis/install.exe.sig"), "fixture-signature\n");
    run("manifest.mjs", "0.10.3", "example/financas", "nsis");
    const dir = join(workspace, "dist/release");
    expect(readFileSync(join(dir, "Financas_0.10.3_x64-setup.exe"), "utf8")).toBe("fixture");
    expect(JSON.parse(readFileSync(join(dir, "latest.json"), "utf8"))).toEqual({
      version: "0.10.3",
      platforms: {
        "windows-x86_64": {
          signature: "fixture-signature",
          url: "https://github.com/example/financas/releases/download/app-v0.10.3/Financas_0.10.3_x64-setup.exe",
        },
      },
    });
  });
});
