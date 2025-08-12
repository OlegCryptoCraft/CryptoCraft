# Sprint 01

Dates: 2025-08-12 — 2025-08-26

## Goals
- Airdrop v1: unsigned transfer з treasury, безпечні метадані
- PM Docs: створити структуру і перший контент

## Sprint Backlog
- [ ] Env: treasury config у compose (dev)
- [ ] Code: `AirdropService` використовує treasury account + authority
- [ ] Code: `TransactionBuilderService` додає `nonce`/`expiresAt`
- [ ] Docs: PM README, roadmap, backlog, kanban, processes
- [ ] Tests: покрити claim flow з unsigned транзакцією

## Risks
- Відсутня on-chain програма distributor → тимчасово потрібен підпис authority для transfer

## Demo
- Демонстрація створення unsigned claim-транзакції і підпису на фронті
