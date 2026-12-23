import { describe, expect, it } from "vitest";
import { openDatabase } from "@/db/client";
import { accounts, transactions } from "@/db/schema";
import { createManualAccount } from "./accounts";
import { createRule } from "./rules";
import { exportTransactions, importTransactions } from "./statement-transfer";

const bytes = (text: string) => Buffer.from(text);
const table = (rows: string) => bytes("data;descricao;valor;id;notas\r\n" + rows);

describe("extratos offline", () => {
  it("importa CSV com centavos exatos, preserva saldo registrado e deduplica linhas idênticas por ocorrência", () => {
    const db = openDatabase(":memory:");
    try {
      const id = createManualAccount(db, { name: "Conta fictícia", type: "BANK", balanceCents: 10000 });
      const record = '2026-05-31;"Mercado; bolos";-12,05;;"texto\r\nem duas linhas"\r\n';
      expect(importTransactions(db, id, "csv", table(record + record))).toEqual({ inserted: 2, skipped: 0 });
      expect(importTransactions(db, id, "csv", table(record + record))).toEqual({ inserted: 0, skipped: 2 });
      expect(db.select().from(transactions).all()).toEqual(Array.from({ length: 2 }, () => expect.objectContaining({
        date: "2026-05-31", amountCents: -1205, description: "Mercado; bolos", notes: "texto\r\nem duas linhas", needsReview: true,
      })));
      expect(db.select().from(accounts).get()?.balanceCents).toBe(10000);
    } finally { db.$client.close(); }
  });

  it("usa FITID por conta de origem no OFX e mantém correções do usuário", () => {
    const db = openDatabase(":memory:");
    try {
      const id = createManualAccount(db, { name: "Conta fictícia", type: "CASH" });
      const bank = (account: string, amount: string) => bytes(`OFXHEADER:100\r\n\r\n<OFX><CURDEF>BRL\n<BANKID>123\n<ACCTID>${account}\n<BANKTRANLIST>
<STMTTRN><DTPOSTED>20261231235959[-3:BRT]
<TRNAMT>${amount}
<FITID>ref-1
<NAME>Padaria &amp; Café
<MEMO>Compra
</STMTTRN></BANKTRANLIST></OFX>`);
      expect(importTransactions(db, id, "ofx", bank("01", "-8.75"))).toEqual({ inserted: 1, skipped: 0 });
      db.update(transactions).set({ description: "Correção do usuário", isExcluded: true }).run();
      expect(importTransactions(db, id, "ofx", bank("01", "-8.77"))).toEqual({ inserted: 0, skipped: 1 });
      expect(importTransactions(db, id, "ofx", bank("02", "-8.77"))).toEqual({ inserted: 1, skipped: 0 });
      expect(db.select().from(transactions).all()).toEqual([
        expect.objectContaining({ description: "Correção do usuário", amountCents: -875, isExcluded: true, date: "2026-12-31" }),
        expect.objectContaining({ description: "Padaria & Café", amountCents: -877, notes: "Compra" }),
      ]);
    } finally { db.$client.close(); }
  });

  it("recusa datas, frações de centavo e conflitos de conta sem importar uma parte do arquivo", () => {
    const db = openDatabase(":memory:");
    try {
      const first = createManualAccount(db, { name: "Conta 1", type: "CASH" });
      const second = createManualAccount(db, { name: "Conta 2", type: "CASH" });
      expect(() => importTransactions(db, first, "csv", table("2026-02-28;Válido;10,50;;\n2026-02-29;Inválido;1,00;;")))
        .toThrow("Registro 2");
      expect(() => importTransactions(db, first, "csv", table("2026-02-28;Inválido;10,501;;"))).toThrow("centavo");
      expect(db.select().from(transactions).all()).toHaveLength(0);

      importTransactions(db, first, "csv", table("2026-01-01;Original;1,00;ref-1;"));
      const csv = exportTransactions(db, first);
      expect(() => importTransactions(db, second, "csv", bytes(csv))).toThrow("outra conta");
      expect(db.select().from(transactions).all()).toHaveLength(1);
    } finally { db.$client.close(); }
  });

  it("reimporta o CSV do app em outro perfil preservando IDs, review, categorias, horas e textos", () => {
    const source = openDatabase(":memory:");
    const target = openDatabase(":memory:");
    try {
      const originAccount = createManualAccount(source, { name: "Origem", type: "CASH" });
      const targetAccount = createManualAccount(target, { name: "Destino", type: "CASH" });
      importTransactions(source, originAccount, "csv", table("2026-02-28;=1+2;5,55;chave;~nota"));
      source.update(transactions).set({ categoryId: "mercado", needsReview: false, descriptionRaw: "", isExcluded: true }).run();
      const before = source.select().from(transactions).get();
      const csv = exportTransactions(source, originAccount);
      expect(csv).toContain("\"'=1+2\"");
      expect(importTransactions(target, targetAccount, "csv", bytes(csv))).toEqual({ inserted: 1, skipped: 0 });
      expect(target.select().from(transactions).get()).toEqual({ ...before, accountId: targetAccount });
      expect(importTransactions(target, targetAccount, "csv", bytes(csv))).toEqual({ inserted: 0, skipped: 1 });
    } finally {
      source.$client.close();
      target.$client.close();
    }
  });

  describe("arquivos de bancos brasileiros", () => {
    const load = (csv: string, setup?: (db: ReturnType<typeof openDatabase>) => void) => {
      const db = openDatabase(":memory:");
      try {
        setup?.(db);
        const id = createManualAccount(db, { name: "Conta fictícia", type: "BANK" });
        const report = importTransactions(db, id, "csv", bytes(csv));
        return { report, rows: db.select().from(transactions).all() };
      } finally { db.$client.close(); }
    };

    it("aplica as regras do usuário e o pagamento de fatura como em uma sincronização", () => {
      const { rows } = load("data;descricao;valor\n2026-12-01;IFOOD PEDIDO;-50,00\n2026-12-02;Pagamento de fatura;-300,00\n2026-12-03;Algo novo;-1,00\n", (db) =>
        createRule(db, { name: "ifood", pattern: "ifood", setCategoryId: "restaurantes" }));
      expect(rows.map((r) => [r.categoryId, r.categorySource, r.needsReview])).toEqual([
        ["restaurantes", "rule", false], ["pagamento-fatura", "default", false], ["outros", "default", true],
      ]);
    });
    it("lê data DD/MM/AAAA, milhar e linhas de cabeçalho do banco", () => {
      const { rows } = load("Extrato Conta Corrente\nPeríodo ;01/12/2026 a 31/12/2026\n\nData Lançamento;Histórico;Valor;Saldo\n01/12/2026;Aluguel;-1.234,56;10.000,00\n31/12/2026;Salário;R$ 5.000,00;15.000,00\n");
      expect(rows.map((r) => [r.date, r.description, r.amountCents])).toEqual([["2026-12-01", "Aluguel", -1_234_56], ["2026-12-31", "Salário", 5_000_00]]);
    });
    it("lê ponto decimal com vírgula como separador de colunas e usa o identificador", () => {
      const { rows } = load("Data,Valor,Identificador,Descrição\n01/12/2026,-50.00,abc,Mercado\n");
      expect(rows[0]).toMatchObject({ date: "2026-12-01", amountCents: -50_00, importReference: "id:abc" });
    });
    it("inverte o sinal da fatura de cartão exportada com compras positivas", () => {
      const { rows } = load("date,title,amount\n2026-12-01,Padaria,12.50\n2026-12-05,Pagamento recebido,-300.00\n");
      expect(rows.map((r) => r.amountCents)).toEqual([-12_50, 300_00]);
    });
    it("prefere recusar a adivinhar um valor ambíguo", () => {
      expect(() => load("data;descricao;valor\n2026-12-01;X;1.234\n")).toThrow("ambíguos");
      expect(() => load("data;descricao;valor\n2026-12-01;X;1,50\n2026-12-01;Y;1.50\n")).toThrow("mistura");
      expect(() => load("data;descricao;valor\n31/02/2026;X;1,00\n")).toThrow("Registro 1");
      expect(() => load("nome;idade\nA;1\n")).toThrow("colunas");
    });
  });
});
