# Kanban (Text Board)

## To Do
- Airdrop: використовувати `AIRDROP_TREASURY_TOKEN_ACCOUNT`/`AIRDROP_TREASURY_AUTHORITY_PUBKEY` у всіх шляхах
- Додати `expiresAt`/`nonce` в metadata (зроблено частково)
- Документація Project Management (ця папка)

## In Progress
- Оновлення `AirdropService`/`TransactionBuilderService` для treasury + TTL/nonce

## Review
- `docker-compose.dev.yml` env для airdrop treasury

## Done
- GraphQL wired до реальних `typeDefs`/`resolvers`
- Виправлено валідацію реєстрації `/api/auth/register`
