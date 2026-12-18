import type { Account, Item, PluggyClient, Transaction } from "pluggy-sdk";
import { openDatabase, type DB } from "@/db/client";

/** Fresh, fully-migrated in-memory database per test. */
export function testDb(): DB {
  return openDatabase(":memory:");
}

export function pluggyItem(overrides: Partial<Item> = {}): Item {
  return {
    id: "item-1",
    connector: { id: 2, name: "Pluggy Bank", imageUrl: "https://x/y.svg", primaryColor: "ef294b", isSandbox: true } as Item["connector"],
    status: "UPDATED",
    executionStatus: "SUCCESS",
    error: null,
    lastUpdatedAt: new Date("2026-05-20T10:00:00Z"),
    consentExpiresAt: null,
    ...overrides,
  } as Item;
}

export function pluggyAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: "acc-1",
    itemId: "item-1",
    type: "BANK",
    subtype: "CHECKING_ACCOUNT",
    number: "0001/12345-0",
    balance: 1520.35,
    name: "Conta Corrente",
    marketingName: null,
    owner: null,
    taxNumber: null,
    currencyCode: "BRL",
    bankData: null,
    creditData: null,
    ...overrides,
  } as Account;
}

export function pluggyTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: "tx-1",
    accountId: "acc-1",
    date: new Date("2026-05-10T00:00:00.000Z"),
    description: "PAG*IFOOD",
    descriptionRaw: "PAG*IFOOD SAO PAULO",
    type: "DEBIT",
    amount: -45.9,
    amountInAccountCurrency: null,
    balance: 0,
    currencyCode: "BRL",
    category: "Food delivery",
    categoryId: "11020000",
    status: "POSTED",
    creditCardMetadata: null,
    operationType: null,
    operationTypeAdditionalInfo: null,
    providerId: null,
    createdAt: new Date("2026-05-10T12:00:00Z"),
    updatedAt: new Date("2026-05-10T12:00:00Z"),
    ...overrides,
  } as Transaction;
}

/** In-memory stand-in for the parts of PluggyClient the sync uses. */
export function fakePluggy(state: { items: Item[]; accounts: Account[]; transactions: Transaction[] }): PluggyClient {
  return {
    fetchAllItems: async () => state.items,
    fetchItem: async (id: string) => state.items.find((i) => i.id === id)!,
    fetchAccounts: async (itemId: string) => ({ results: state.accounts.filter((a) => a.itemId === itemId), total: 0, totalPages: 1, page: 1 }),
    fetchAllTransactions: async (accountId: string, opts?: { dateFrom?: string }) =>
      state.transactions.filter((t) => t.accountId === accountId && (!opts?.dateFrom || t.date.toISOString().slice(0, 10) >= opts.dateFrom)),
  } as unknown as PluggyClient;
}
