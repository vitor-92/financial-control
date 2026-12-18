# Pluggy — referência usada pelo projeto (pluggy-sdk 0.98)

Base: `https://api.pluggy.ai` · Header `X-API-KEY` (o SDK cuida).

| Método SDK | Endpoint | Uso no projeto |
|---|---|---|
| `fetchAllItems()` | `GET /v2/items` (cursor) | lista todas as conexões da aplicação no sync |
| `fetchItem(id)` | `GET /items/{id}` | sync de um item após o widget |
| `deleteItem(id)` | `DELETE /items/{id}` | desconectar |
| `createConnectToken(itemId?, opts)` | `POST /connect_token` | `/api/pluggy/connect-token` |
| `fetchAccounts(itemId)` | `GET /accounts?itemId=` | contas do item |
| `fetchAllTransactions(accountId, { dateFrom })` | `GET /v2/transactions` (cursor `after`) | transações |
| `fetchCategories()` | `GET /categories` | árvore de categorias |
| `fetchCreditCardBills(accountId)` | `GET /bills` | (futuro) faturas |
| `fetchInvestments(itemId)` | `GET /investments` | (futuro) investimentos |

## Item
`id, connector{id,name,imageUrl,primaryColor,isSandbox,isOpenFinance}, status, executionStatus,
error{code,message}, lastUpdatedAt, nextAutoSyncAt, consentExpiresAt, statusDetail{accounts,transactions,...}`

`status ∈ UPDATED | UPDATING | WAITING_USER_INPUT | WAITING_USER_ACTION | MERGING | LOGIN_ERROR | OUTDATED`

## Account
`id, itemId, type (BANK|CREDIT), subtype (CHECKING_ACCOUNT|SAVINGS_ACCOUNT|CREDIT_CARD), number, name,
marketingName, balance, currencyCode, creditData{creditLimit, availableCreditLimit, balanceCloseDate, balanceDueDate, ...}`
Cartão: `balance` = valor devido (positivo).

## Transaction
`id, accountId, date, description, descriptionRaw, type (DEBIT|CREDIT), amount, currencyCode,
category, categoryId, status (PENDING|POSTED), merchant{name,businessName,cnpj,category},
creditCardMetadata{purchaseDate, installmentNumber, totalInstallments, billId, ...},
paymentData{payer, receiver, paymentMethod, ...}, operationType, createdAt, updatedAt`

## Connect widget (`react-pluggy-connect`)
Props usadas: `connectToken`, `includeSandbox`, `updateItem`, `language="pt"`, `countries={["BR"]}`,
`onSuccess({item})`, `onError({message, code?})`, `onClose`. Código: `src/components/app/connect-bank-button.tsx`.

## Limites
API key: 2h · connect token: 30 min · auto-sync do lado da Pluggy: configurado por plano (8/12/24h).
Webhooks exigem URL pública — este app é local; o sync é puxado (botão, CLI ou MCP).
