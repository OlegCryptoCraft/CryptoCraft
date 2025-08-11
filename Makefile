# CryptoCraft API Makefile
# Зручні команди для управління проектом

.PHONY: help install dev build test clean docker logs deploy

# Default target
.DEFAULT_GOAL := help

# Colors for output
RED    := \033[31m
GREEN  := \033[32m
YELLOW := \033[33m
BLUE   := \033[34m
RESET  := \033[0m

## Help command
help: ## Показати доступні команди
	@echo "$(BLUE)CryptoCraft API - Доступні команди:$(RESET)"
	@echo ""
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "$(GREEN)%-20s$(RESET) %s\n", $$1, $$2}'
	@echo ""
	@echo "$(YELLOW)Приклади використання:$(RESET)"
	@echo "  make dev              # Запустити development середовище"
	@echo "  make test             # Запустити всі тести"
	@echo "  make deploy-staging   # Деплой на staging"

## Development Commands
install: ## Встановити залежності
	@echo "$(BLUE)Встановлення залежностей...$(RESET)"
	npm ci
	@echo "$(GREEN)✓ Залежності встановлено$(RESET)"

dev: 
	@echo "$(BLUE)Запуск спрощеного development середовища...$(RESET)"
	docker-compose -f docker-compose.dev.yml up --build -d
	@echo "$(GREEN)✓ Development середовище запущено$(RESET)"
	@echo "API: http://localhost:4000"
	@echo "GraphQL Playground: http://localhost:4000/graphql"
	@echo "Health Check: http://localhost:4000/health"
	@echo "pgAdmin: http://localhost:5050"

dev-logs: ## Показати логи development середовища
	docker-compose -f docker-compose.dev.yml logs -f

dev-stop: ## Зупинити development середовище
	@echo "$(YELLOW)Зупинка development середовища...$(RESET)"
	docker-compose -f docker-compose.dev.yml down
	@echo "$(GREEN)✓ Development середовище зупинено$(RESET)"

dev-clean: ## Очистити всі development дані
	@echo "$(YELLOW)Очистка development даних...$(RESET)"
	docker-compose -f docker-compose.dev.yml down -v --remove-orphans
	docker system prune -f
	@echo "$(GREEN)✓ Development дані очищено$(RESET)"

dev-restart: ## Перезапустити development середовище
	@echo "$(YELLOW)Перезапуск development середовища...$(RESET)"
	docker-compose -f docker-compose.dev.yml down
	docker-compose -f docker-compose.dev.yml up --build -d

test-api: ## Протестувати API endpoints
	@echo "$(BLUE)Тестування API...$(RESET)"
	./scripts/test-api.sh

quick-start: ## Швидкий старт (весь процес)
	@echo "$(BLUE)Швидкий старт CryptoCraft API...$(RESET)"
	./scripts/check-requirements.sh
	./scripts/dev-setup.sh
	@echo "$(GREEN)Очікування 10 секунд для стабілізації...$(RESET)"
	sleep 10
	./scripts/test-api.sh

check: ## Перевірити системні вимоги
	@echo "$(BLUE)Перевірка системних вимог...$(RESET)"
	./scripts/check-requirements.sh
	@echo "$(GREEN)✓ Development середовище перезапущено$(RESET)"

## Database Commands
db-migrate: ## Запустити міграції бази даних
	@echo "$(BLUE)Запуск міграцій бази даних...$(RESET)"
	docker-compose exec api npm run db:migrate
	@echo "$(GREEN)✓ Міграції виконано$(RESET)"

db-seed: ## Заповнити базу даних тестовими даними
	@echo "$(BLUE)Заповнення бази даних тестовими даними...$(RESET)"
	docker-compose exec api npm run db:seed
	@echo "$(GREEN)✓ Тестові дані додано$(RESET)"

db-reset: ## Скинути базу даних та створити заново
	@echo "$(RED)УВАГА: Це видалить всі дані в базі!$(RESET)"
	@read -p "Продовжити? (y/N): " confirm; \
	if [ "$$confirm" = "y" ] || [ "$$confirm" = "Y" ]; then \
		docker-compose exec api npm run db:reset; \
		echo "$(GREEN)✓ База даних скинута$(RESET)"; \
	else \
		echo "Операцію скасовано"; \
	fi

db-backup: ## Створити резервну копію бази даних
	@echo "$(BLUE)Створення резервної копії...$(RESET)"
	docker-compose exec postgres pg_dump -U cryptocraft_user cryptocraft_dev > backup_$(shell date +%Y%m%d_%H%M%S).sql
	@echo "$(GREEN)✓ Резервну копію створено$(RESET)"

## Testing Commands
test: ## Запустити всі тести
	@echo "$(BLUE)Запуск тестів...$(RESET)"
	npm test
	@echo "$(GREEN)✓ Тести завершено$(RESET)"

test-unit: ## Запустити unit тести
	@echo "$(BLUE)Запуск unit тестів...$(RESET)"
	npm run test:unit
	@echo "$(GREEN)✓ Unit тести завершено$(RESET)"

test-integration: ## Запустити integration тести
	@echo "$(BLUE)Запуск integration тестів...$(RESET)"
	npm run test:integration
	@echo "$(GREEN)✓ Integration тести завершено$(RESET)"

test-e2e: ## Запустити e2e тести
	@echo "$(BLUE)Запуск e2e тестів...$(RESET)"
	npm run test:e2e
	@echo "$(GREEN)✓ E2E тести завершено$(RESET)"

test-coverage: ## Запустити тести з покриттям коду
	@echo "$(BLUE)Запуск тестів з покриттям коду...$(RESET)"
	npm run test:coverage
	@echo "$(GREEN)✓ Звіт з покриття згенеровано$(RESET)"

## Build Commands
build: ## Зібрати production build
	@echo "$(BLUE)Збірка production build...$(RESET)"
	npm run build
	@echo "$(GREEN)✓ Build створено$(RESET)"

build-docker: ## Зібрати Docker образи
	@echo "$(BLUE)Збірка Docker образів...$(RESET)"
	docker build -f docker/Dockerfile.production -t cryptocraft/api:latest .
	docker build -f nginx/Dockerfile -t cryptocraft/nginx:latest ./nginx
	@echo "$(GREEN)✓ Docker образи створено$(RESET)"

## Code Quality Commands
lint: ## Перевірити код лінтером
	@echo "$(BLUE)Перевірка коду лінтером...$(RESET)"
	npm run lint
	@echo "$(GREEN)✓ Лінтинг завершено$(RESET)"

lint-fix: ## Виправити помилки лінтера автоматично
	@echo "$(BLUE)Автоматичне виправлення помилок лінтера...$(RESET)"
	npm run lint:fix
	@echo "$(GREEN)✓ Помилки лінтера виправлено$(RESET)"

format: ## Форматувати код
	@echo "$(BLUE)Форматування коду...$(RESET)"
	npm run format
	@echo "$(GREEN)✓ Код відформатовано$(RESET)"

type-check: ## Перевірити типи TypeScript
	@echo "$(BLUE)Перевірка типів TypeScript...$(RESET)"
	npm run type-check
	@echo "$(GREEN)✓ Перевірка типів завершена$(RESET)"

## Deployment Commands
deploy-staging: ## Деплой на staging
	@echo "$(BLUE)Деплой на staging...$(RESET)"
	docker-compose -f docker-compose.staging.yml up --build -d
	@echo "$(GREEN)✓ Деплой на staging завершено$(RESET)"

deploy-production: ## Деплой на production
	@echo "$(RED)УВАГА: Деплой на production!$(RESET)"
	@read -p "Продовжити? (y/N): " confirm; \
	if [ "$$confirm" = "y" ] || [ "$$confirm" = "Y" ]; then \
		docker stack deploy -c docker-compose.production.yml cryptocraft; \
		echo "$(GREEN)✓ Деплой на production завершено$(RESET)"; \
	else \
		echo "Деплой скасовано"; \
	fi

## Monitoring Commands
logs: ## Показати логи всіх сервісів
	docker-compose logs -f

logs-api: ## Показати логи API сервісу
	docker-compose logs -f api

logs-worker: ## Показати логи worker сервісу
	docker-compose logs -f worker

logs-db: ## Показати логи бази даних
	docker-compose logs -f postgres

logs-nginx: ## Показати логи nginx
	docker-compose logs -f nginx

status: ## Показати статус всіх контейнерів
	@echo "$(BLUE)Статус контейнерів:$(RESET)"
	docker-compose ps

health: ## Перевірити здоров'я API
	@echo "$(BLUE)Перевірка здоров'я API...$(RESET)"
	@curl -f http://localhost:3000/health && echo "$(GREEN)✓ API здоровий$(RESET)" || echo "$(RED)✗ API недоступний$(RESET)"

## Utility Commands
clean: ## Очистити тимчасові файли та контейнери
	@echo "$(BLUE)Очищення...$(RESET)"
	docker-compose down -v --remove-orphans
	docker system prune -f
	rm -rf node_modules/.cache
	rm -rf dist
	rm -rf coverage
	@echo "$(GREEN)✓ Очищення завершено$(RESET)"

reset: ## Повний скид проекту (видалить всі дані!)
	@echo "$(RED)УВАГА: Це видалить ВСІ дані та контейнери!$(RESET)"
	@read -p "Ви впевнені? (y/N): " confirm; \
	if [ "$$confirm" = "y" ] || [ "$$confirm" = "Y" ]; then \
		docker-compose down -v --remove-orphans; \
		docker system prune -af; \
		docker volume prune -f; \
		rm -rf node_modules; \
		echo "$(GREEN)✓ Проект скинуто$(RESET)"; \
	else \
		echo "Операцію скасовано"; \
	fi

shell-api: ## Відкрити shell в API контейнері
	docker-compose exec api /bin/bash

shell-db: ## Відкрити psql в базі даних
	docker-compose exec postgres psql -U cryptocraft_user -d cryptocraft_dev

## Security Commands
security-audit: ## Аудит безпеки залежностей
	@echo "$(BLUE)Аудит безпеки...$(RESET)"
	npm audit
	@echo "$(GREEN)✓ Аудит безпеки завершено$(RESET)"

security-fix: ## Виправити вразливості безпеки
	@echo "$(BLUE)Виправлення вразливостей...$(RESET)"
	npm audit fix
	@echo "$(GREEN)✓ Вразливості виправлено$(RESET)"

## Documentation Commands
docs-generate: ## Згенерувати документацію API
	@echo "$(BLUE)Генерація документації API...$(RESET)"
	npm run docs:generate
	@echo "$(GREEN)✓ Документацію згенеровано$(RESET)"

docs-serve: ## Запустити локальний сервер документації
	@echo "$(BLUE)Запуск сервера документації...$(RESET)"
	npm run docs:serve
	@echo "$(GREEN)✓ Документація доступна на http://localhost:8080$(RESET)"

## Quick Commands (legacy - see updated commands above)

quick-test: lint type-check test ## Швидка перевірка коду
	@echo "$(GREEN)✓ Код готовий до коміту!$(RESET)"

## Environment specific commands
env-local: ## Перемкнутись на local середовище
	@echo "$(BLUE)Переключення на local середовище...$(RESET)"
	cp config/local.env .env
	@echo "$(GREEN)✓ Local середовище активовано$(RESET)"

env-staging: ## Перемкнутись на staging середовище
	@echo "$(BLUE)Переключення на staging середовище...$(RESET)"
	cp config/staging.env .env
	@echo "$(GREEN)✓ Staging середовище активовано$(RESET)"

## Blockchain Commands
solana-airdrop: ## Отримати SOL на devnet для тестування
	@echo "$(BLUE)Запит SOL на devnet...$(RESET)"
	solana airdrop 2 --url devnet
	@echo "$(GREEN)✓ SOL отримано$(RESET)"

solana-balance: ## Перевірити баланс SOL
	@echo "$(BLUE)Перевірка балансу SOL...$(RESET)"
	solana balance --url devnet

## Version and Info
version: ## Показати версію проекту
	@echo "$(BLUE)CryptoCraft API$(RESET)"
	@echo "Версія: $(shell jq -r '.version' package.json)"
	@echo "Node.js: $(shell node --version)"
	@echo "npm: $(shell npm --version)"
	@echo "Docker: $(shell docker --version 2>/dev/null || echo 'Не встановлено')"

info: ## Показати інформацію про проект
	@echo "$(BLUE)Інформація про проект:$(RESET)"
	@echo "Назва: CryptoCraft API"
	@echo "Опис: GraphQL/REST API для Solana токенізації"
	@echo "Репозиторій: https://github.com/cryptocraft/api"
	@echo "Документація: docs/"
	@echo ""
	@echo "$(BLUE)Корисні посилання:$(RESET)"
	@echo "• API Health: http://localhost:3000/health"
	@echo "• GraphQL Playground: http://localhost:4000/graphql"
	@echo "• Bull Dashboard: http://localhost:3001"
	@echo "• pgAdmin: http://localhost:5050"