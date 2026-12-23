import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "@/db/client";
import { accounts, transactions } from "@/db/schema";
import { createManualAccount } from "@/server/accounts";
import { createManualTransaction } from "@/server/transactions";
// @ts-expect-error The portable maintenance runtime also runs without TypeScript.
import { backup, migrateLegacy, restore, verifyBackup } from "../../scripts/desktop/backup.mjs";

let root: string;
let database: string;
let destination: string;
let key: Buffer;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "orca-backup-test-"));
  database = path.join(root, "source", "finance.db");
  destination = path.join(root, "dest");
  mkdirSync(destination);
  key = randomBytes(32);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function fixtures() {
  const db = openDatabase(database);
  const accountId = createManualAccount(db, { name: "Carteira fictícia", type: "CASH", balanceCents: 26459 });
  const transactionId = createManualTransaction(db, {
    accountId, date: "2026-04-03", description: "Mercado fictício", amountCents: -1205, categoryId: null,
  });
  return {
    db,
    account: db.select().from(accounts).where(eq(accounts.id, accountId)).get(),
    transaction: db.select().from(transactions).where(eq(transactions.id, transactionId)).get(),
  };
}

describe("desktop backup", () => {
  it("preserva o saldo, IDs, vínculos e lançamentos em WAL ao restaurar em um perfil limpo", async () => {
    const { db, account, transaction } = fixtures();
    try {
      const { file } = backup(database, destination, key);
      expect(readFileSync(file).includes(Buffer.from("Mercado fictício"))).toBe(false);
      verifyBackup(file, key);

      const restoredFile = path.join(root, "clean", "finance.db");
      await restore(file, restoredFile, key);
      const restored = openDatabase(restoredFile);
      try {
        expect(restored.select().from(accounts).all()).toEqual([account]);
        expect(restored.select().from(transactions).all()).toEqual([transaction]);
      } finally {
        restored.$client.close();
      }
    } finally {
      db.$client.close();
    }
  });

  it("substitui o perfil existente somente com uma copia valida e confirmacao explicita", async () => {
    const { db, account } = fixtures();
    db.$client.close();
    const { file } = backup(database, destination, key);
    const target = openDatabase(path.join(root, "replace", "finance.db"));
    const targetFile = target.$client.name;
    createManualAccount(target, { name: "Conta anterior", type: "BANK", balanceCents: 1 });
    target.$client.close();

    await restore(file, targetFile, key, true);
    const restored = openDatabase(targetFile);
    try {
      expect(restored.select().from(accounts).all()).toEqual([account]);
    } finally {
      restored.$client.close();
    }
  });

  it("aceita SQLite migrado por checkout com terminadores CRLF", async () => {
    mkdirSync(path.dirname(database));
    const source = new Database(database);
    const { entries } = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as {
      entries: { tag: string; when: number }[];
    };
    try {
      source.exec("create table __drizzle_migrations (id serial primary key, hash text not null, created_at numeric)");
      const record = source.prepare("insert into __drizzle_migrations (hash, created_at) values (?, ?)");
      for (const entry of entries.slice(0, 2)) {
        const sql = readFileSync(path.join("drizzle", entry.tag + ".sql"), "utf8").replace(/\r?\n/g, "\r\n");
        source.exec(sql);
        record.run(createHash("sha256").update(sql).digest("hex"), entry.when);
      }
      source.exec(`
        insert into accounts (id, source, type, name, balance_cents)
        values ('legacy-account', 'manual', 'BANK', 'Fictitious legacy account', 26459);
        insert into transactions (id, account_id, date, description, amount_cents)
        values ('legacy-tx', 'legacy-account', '2026-04-03', 'Fictitious transaction', -1205);
      `);
    } finally {
      source.close();
    }

    const profile = path.join(root, "crlf", "finance.db");
    await migrateLegacy(database, profile);
    const migrated = openDatabase(profile);
    try {
      expect(migrated.select().from(accounts).get()).toMatchObject({ id: "legacy-account", balanceCents: 26459 });
      expect(migrated.select().from(transactions).get()).toMatchObject({
        id: "legacy-tx", accountId: "legacy-account", amountCents: -1205,
        importFormat: null, importReference: null,
      });
    } finally {
      migrated.$client.close();
    }
  });

  it("protege dados existentes contra chave incorreta, corrupção, versão desconhecida e restauração sem confirmação", async () => {
    fixtures().db.$client.close();
    const { file } = backup(database, destination, key);
    const previous = readFileSync(database);
    await expect(restore(file, database, randomBytes(32), true)).rejects.toThrow("Chave");
    await expect(restore(file, database, key)).rejects.toThrow("Replace");

    const bytes = readFileSync(file);
    const unsupported = path.join(root, "unsupported.orcabackup");
    bytes[7] = 127;
    writeFileSync(unsupported, bytes);
    await expect(restore(unsupported, database, key, true)).rejects.toThrow("Versao");

    bytes[7] = 1;
    bytes.writeUInt8(bytes.readUInt8(20) ^ 1, 20);
    writeFileSync(unsupported, bytes);
    await expect(restore(unsupported, database, key, true)).rejects.toThrow("Chave");
    expect(readFileSync(database)).toEqual(previous);
  });

  it("preserva a última cópia válida se o destino desaparecer ou a escrita parar", () => {
    fixtures().db.$client.close();
    const { file } = backup(database, destination, key);
    const original = readFileSync(file);
    const status = path.join(root, "source", "last-backup.json");
    const savedStatus = readFileSync(status, "utf8");

    expect(() => backup(database, path.join(root, "removed-usb"), key)).toThrow();
    const unavailableShare = process.platform === "win32"
      ? "\\\\127.0.0.1\\orca-test-share-" + randomBytes(8).toString("hex")
      : path.join(root, "unavailable-share");
    expect(() => backup(database, unavailableShare, key)).toThrow();

    expect(() => backup(database, destination, key, (fd: number, content: Buffer) => {
      writeFileSync(fd, content.subarray(0, 64));
      throw new Error("simulated interruption");
    })).toThrow("simulated interruption");

    expect(readFileSync(file)).toEqual(original);
    expect(readFileSync(status, "utf8")).toEqual(savedStatus);
    expect(readdirSync(destination)).toEqual([path.basename(file)]);
    verifyBackup(file, key);
  });

  it("importa um banco preexistente preservando os registros e recusando sobrescrever o perfil", async () => {
    const { db, account, transaction } = fixtures();
    try {
      const migratedFile = path.join(root, "migrated", "finance.db");
      await migrateLegacy(database, migratedFile);
      await expect(migrateLegacy(database, migratedFile)).rejects.toThrow("Replace");
      const migrated = openDatabase(migratedFile);
      try {
        expect(migrated.select().from(accounts).all()).toEqual([account]);
        expect(migrated.select().from(transactions).all()).toEqual([transaction]);
      } finally {
        migrated.$client.close();
      }
    } finally {
      db.$client.close();
    }
  });
});

