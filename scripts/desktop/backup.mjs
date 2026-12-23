import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync,
  renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const magic = Buffer.from("ORCAFIN\x01");
const nonceSize = 12;
const tagSize = 16;
const headerSize = magic.length + nonceSize;
const limit = 256 * 1024 * 1024;
const migrationsDir = fileURLToPath(new URL("../../drizzle/", import.meta.url));
const schemaSql = "select type, name, sql from sqlite_schema where name <> '__drizzle_migrations' and tbl_name <> '__drizzle_migrations' order by type, name";
const journalSql = "select hash, created_at from __drizzle_migrations order by created_at";
const sqliteHeader = Buffer.from("SQLite format 3\0");

function assertSqlite(bytes) {
  if (bytes.length < 100 || !bytes.subarray(0, sqliteHeader.length).equals(sqliteHeader)) {
    throw new Error("Formato SQLite invalido.");
  }
}

function schemaDefinition(db) {
  return db.prepare(schemaSql).all().map((row) => ({
    ...row,
    sql: row.sql?.replace(/\r\n/g, "\n"),
  }));
}

function openValidated(bytes) {
  assertSqlite(bytes);
  if (bytes.length > limit || bytes[18] !== 1 || bytes[19] !== 1) {
    throw new Error("Imagem SQLite incompativel.");
  }
  const db = new Database(bytes);
  try {
    db.pragma("trusted_schema = OFF");
    const integrity = db.pragma("integrity_check(1)", { simple: true });
    if (integrity !== "ok" || db.pragma("foreign_key_check").length) {
      throw new Error("Integridade do banco ou dos vinculos invalida.");
    }

    const journal = JSON.parse(readFileSync(path.join(migrationsDir, "meta", "_journal.json"), "utf8"));
    const recorded = db.prepare(journalSql).all();
    if (!recorded.length || recorded.length > journal.entries.length) {
      throw new Error("Versao do banco incompativel.");
    }

    const expected = new Database(":memory:");
    try {
      for (const [index, { tag, when }] of journal.entries.slice(0, recorded.length).entries()) {
        const sql = readFileSync(path.join(migrationsDir, tag + ".sql"), "utf8");
        expected.exec(sql);
        const lf = sql.replace(/\r\n/g, "\n");
        const hashes = [lf, lf.replace(/\n/g, "\r\n")]
          .map((text) => createHash("sha256").update(text).digest("hex"));
        if (recorded[index].created_at !== when || !hashes.includes(recorded[index].hash)) {
          throw new Error("Historico de migracoes incompativel.");
        }
      }
      if (JSON.stringify(schemaDefinition(db)) !== JSON.stringify(schemaDefinition(expected))) {
        throw new Error("Esquema SQLite incompativel.");
      }
    } finally {
      expected.close();
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function snapshot(database) {
  const db = new Database(database, { readonly: true, fileMustExist: true, timeout: 5000 });
  try {
    const pageSize = db.pragma("page_size", { simple: true });
    if (db.pragma("page_count", { simple: true }) * pageSize > limit) {
      throw new Error("Banco excede 256 MiB.");
    }
    const bytes = db.serialize();
    assertSqlite(bytes);
    // SQLite requires rollback format when deserializing a WAL snapshot into memory.
    bytes[18] = bytes[19] = 1;
    return bytes;
  } finally {
    db.close();
  }
}

function seal(bytes, key) {
  const nonce = randomBytes(nonceSize);
  const header = Buffer.concat([magic, nonce]);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(header);
  return Buffer.concat([header, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
}

function openBackup(file, key) {
  const size = statSync(file).size;
  if (size <= headerSize + tagSize || size > limit + headerSize + tagSize) {
    throw new Error("Tamanho de backup invalido.");
  }
  const encrypted = readFileSync(file);
  if (encrypted.length !== size || !encrypted.subarray(0, magic.length).equals(magic)) {
    throw new Error("Versao de backup incompativel.");
  }
  const header = encrypted.subarray(0, headerSize);
  const decipher = createDecipheriv("aes-256-gcm", key, header.subarray(magic.length));
  decipher.setAAD(header);
  decipher.setAuthTag(encrypted.subarray(-tagSize));
  let bytes;
  try {
    bytes = Buffer.concat([decipher.update(encrypted.subarray(headerSize, -tagSize)), decipher.final()]);
  } catch {
    throw new Error("Chave incorreta ou backup alterado.");
  }
  return openValidated(bytes);
}

function publish(file, content, verify, write = writeFileSync) {
  const partial = file + "." + randomUUID() + ".partial";
  const fd = openSync(partial, "wx", 0o600);
  try {
    try {
      write(fd, content);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    verify(partial);
    renameSync(partial, file);
  } finally {
    try {
      rmSync(partial, { force: true });
    } catch {
      // On a disconnected destination the encrypted partial may be inaccessible.
    }
  }
}

export function backup(database, destination, key, write) {
  if (!path.isAbsolute(destination) || !statSync(destination).isDirectory()) {
    throw new Error("Escolha uma pasta existente com caminho absoluto.");
  }
  const bytes = snapshot(database);
  const finishedAt = new Date().toISOString();
  const file = path.join(destination, "financas-" + finishedAt.replace(/[:.]/g, "-") + "-" + randomUUID() + ".orcabackup");
  publish(file, seal(bytes, key), (partial) => openBackup(partial, key).close(), write);
  const status = { finishedAt, file };
  publish(path.join(path.dirname(database), "last-backup.json"), JSON.stringify(status), () => {});
  return status;
}

export function verifyBackup(file, key) {
  openBackup(file, key).close();
}

async function copyValidated(db, destination, replace) {
  try {
    if (!replace && [destination, destination + "-wal", destination + "-shm", destination + "-journal"].some(existsSync)) {
      throw new Error("O perfil ja contem dados. Para restaurar sobre ele, use a opcao Replace.");
    }
    mkdirSync(path.dirname(destination), { recursive: true });
    await db.backup(destination);
  } finally {
    db.close();
  }
}

export async function restore(file, destination, key, replace = false) {
  await copyValidated(openBackup(file, key), destination, replace);
}

export async function migrateLegacy(file, destination) {
  await copyValidated(openValidated(snapshot(file)), destination, false);
}
