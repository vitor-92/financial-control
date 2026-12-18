import type { Account as PluggyAccount, Item as PluggyItem, Transaction as PluggyTransaction } from "pluggy-sdk";
import { toLocalDate } from "@/core/dates";
import { toCents } from "@/core/money";
import { prettifyDescription } from "@/core/text";
import type { NewTransaction } from "@/db/schema";

/**
 * Pure translation layer Pluggy → local schema. Keeping it IO-free makes the
 * trickiest part of the integration (signs, dates, credit cards) unit-testable.
 */

export function mapItem(item: PluggyItem) {
  return {
    id: item.id,
    connectorId: item.connector.id,
    connectorName: item.connector.name,
    connectorImageUrl: item.connector.imageUrl ?? null,
    primaryColor: item.connector.primaryColor ? `#${item.connector.primaryColor.replace(/^#/, "")}` : null,
    isSandbox: Boolean(item.connector.isSandbox),
    status: item.status,
    executionStatus: item.executionStatus ?? null,
    errorMessage: item.error?.message ?? null,
    lastUpdatedAt: item.lastUpdatedAt ? new Date(item.lastUpdatedAt).toISOString() : null,
    consentExpiresAt: item.consentExpiresAt ? new Date(item.consentExpiresAt).toISOString() : null,
  };
}

export function mapAccount(account: PluggyAccount) {
  const isCredit = account.type === "CREDIT";
  return {
    id: account.id,
    connectionId: account.itemId,
    source: "pluggy" as const,
    type: account.type,
    subtype: account.subtype ?? null,
    name: account.marketingName || account.name,
    number: account.number || null,
    currency: account.currencyCode || "BRL",
    // Pluggy reports a credit card's balance as the (positive) amount owed.
    balanceCents: toCents(account.balance ?? 0),
    creditLimitCents: isCredit && account.creditData?.creditLimit != null ? toCents(account.creditData.creditLimit) : null,
  };
}

/**
 * Sign convention: negative = money leaving the user. Pluggy's `amount` sign
 * differs between bank and credit-card accounts, but `type` (DEBIT/CREDIT) is
 * consistent, so we derive the sign from `type` and the magnitude from `amount`.
 */
export function signedAmountCents(tx: Pick<PluggyTransaction, "amount" | "type">): number {
  const magnitude = Math.abs(toCents(tx.amount));
  return tx.type === "DEBIT" ? -magnitude : magnitude;
}

/** Every provider-owned column, all required (so nothing is silently left undefined). */
export type MappedTransaction = Required<
  Pick<
    NewTransaction,
    | "id" | "accountId" | "date" | "description" | "descriptionRaw" | "merchantName" | "amountCents" | "currency"
    | "status" | "pluggyCategoryId" | "pluggyCategory" | "installmentNumber" | "totalInstallments"
  >
>;

export function mapTransaction(tx: PluggyTransaction): MappedTransaction {
  const merchant = tx.merchant?.name || tx.merchant?.businessName || null;
  // For card purchases the purchase date is what the user remembers, not the posting date.
  const when = tx.creditCardMetadata?.purchaseDate ?? tx.date;
  return {
    id: tx.id,
    accountId: tx.accountId,
    date: toLocalDate(when),
    description: prettifyDescription(tx.description || tx.descriptionRaw || "Sem descrição"),
    descriptionRaw: tx.descriptionRaw ?? tx.description ?? null,
    merchantName: merchant ? prettifyDescription(merchant) : null,
    amountCents: signedAmountCents(tx),
    currency: tx.currencyCode || "BRL",
    status: tx.status === "PENDING" ? "PENDING" : "POSTED",
    pluggyCategoryId: tx.categoryId ?? null,
    pluggyCategory: tx.category ?? null,
    installmentNumber: tx.creditCardMetadata?.installmentNumber ?? null,
    totalInstallments: tx.creditCardMetadata?.totalInstallments ?? null,
  };
}
