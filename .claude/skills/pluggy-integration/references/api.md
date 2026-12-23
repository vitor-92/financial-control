# Pluggy — referência usada pelo projeto

Base: `https://api.pluggy.ai` · cabeçalho `X-API-KEY`. Pelo gateway: a base é o endereço dele e o cabeçalho leva o
código de acesso.

| Endpoint | Uso no projeto | No gateway? |
|---|---|---|
| `POST /auth` | chave de 2 h | não: ele mesmo faz |
| `GET /connectors` | catálogo de instituições | sim |
| `POST /connect_token` | token do widget; leva o dono (`clientUserId`) | sim, com o dono do código |
| `GET /v2/items` (cursor) | listar conexões, só com credencial própria | **não** |
| `GET /items/{id}` · `DELETE /items/{id}` | estado / desconectar | sim, só do dono |
| `GET /accounts?itemId=` | contas da conexão | sim, só do dono |
| `GET /v2/transactions` (cursor `after`) | transações | sim, só do dono |
| `GET /bills`, `GET /investments` | (futuro) | não |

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
`onSuccess({item})`, `onError({message, code?})`, `onClose`. Código: `ui/src/components/app/connect-bank-button.tsx`.

## Limites
API key: 2h · connect token: 30 min · auto-sync do lado da Pluggy: configurado por plano (8/12/24h).
Webhooks exigem endereço público: aqui o sync é puxado (botão ou MCP).
