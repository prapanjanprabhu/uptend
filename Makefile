\
# The root docker-compose.yml (which just includes deploy/docker-compose.yml)
# is used here — and should be used for any manual `docker compose ...` too —
# so Compose's .env auto-discovery finds the real .env at the repo root
# instead of silently defaulting every ${VAR:-fallback} in the compose file.
COMPOSE_FILE := docker-compose.yml
ENV_FILE := .env

.PHONY: help setup setup-dashboard setup-control-plane setup-worker setup-gateway-manager setup-agent \
	format format-dashboard format-python format-agent \
	lint lint-dashboard lint-python lint-agent \
	test test-control-plane test-worker test-agent test-all \
	up down restart logs ps build build-agent agent-version migrate \
	backup restore backup-restore-test release-agent load-test demo

help:
	@echo "Uptend V1 — common tasks"
	@echo "  make setup            Install dependencies for every service"
	@echo "  make format           Format all code (dashboard, python services, agent)"
	@echo "  make lint             Lint all code"
	@echo "  make test             Run all test suites"
	@echo "  make up               Start the local dev stack (docker compose)"
	@echo "  make down             Stop the local dev stack"
	@echo "  make logs             Tail logs for the dev stack"
	@echo "  make demo             End-to-end demo: deploy an app, break it, watch Uptend heal it"
	@echo "  make build-agent      Compile the Go agent binary"
	@echo "  make agent-version    Print the compiled agent's version"
	@echo "  make migrate          Run control-plane database migrations"
	@echo "  make bootstrap-admin  Create the first Administrator account"
	@echo "  make backup           Back up the database to backups/<timestamp>.dump"
	@echo "  make restore FILE=... Restore a dump into a new scratch database"
	@echo "  make backup-restore-test  Automated backup/restore rehearsal (asserts row counts match)"
	@echo "  make load-test        Run the ERP peak-load test against a running stack"

# The agent's source is kept in a private repository. Targets that need it
# run only when agent/go.mod is present, and otherwise say they were skipped.
agent_run = @if [ -f agent/go.mod ]; then cd agent && $(1); else echo "skipping $@: the agent source is not in this repository"; fi

## --- setup ---------------------------------------------------------------

setup: setup-dashboard setup-control-plane setup-worker setup-gateway-manager setup-agent

setup-dashboard:
	cd apps/dashboard && npm install

setup-control-plane:
	cd services/control-plane && pip install -r requirements.txt -r requirements-dev.txt

setup-worker:
	cd services/worker && pip install -r requirements.txt -r requirements-dev.txt

setup-gateway-manager:
	cd services/gateway-manager && pip install -r requirements.txt -r requirements-dev.txt

setup-agent:
	$(call agent_run,go mod download)

## --- format ---------------------------------------------------------------

format: format-dashboard format-python format-agent

format-dashboard:
	cd apps/dashboard && npm run format

format-python:
	cd services/control-plane && black . && ruff check --fix .
	cd services/worker && black . && ruff check --fix .
	cd services/gateway-manager && black . && ruff check --fix .

format-agent:
	$(call agent_run,gofmt -l -w .)

## --- lint -------------------------------------------------------------------

lint: lint-dashboard lint-python lint-agent

lint-dashboard:
	cd apps/dashboard && npm run lint

lint-python:
	cd services/control-plane && ruff check . && black --check .
	cd services/worker && ruff check . && black --check .
	cd services/gateway-manager && ruff check . && black --check .

lint-agent:
	$(call agent_run,go vet ./...)

## --- test -------------------------------------------------------------------

test: test-all

test-all: test-control-plane test-worker test-agent

test-control-plane:
	cd services/control-plane && pytest -q

test-worker:
	cd services/worker && pytest -q

test-agent:
	$(call agent_run,go test ./...)

## --- local stack ------------------------------------------------------------

up:
	docker compose -f $(COMPOSE_FILE) --env-file $(ENV_FILE) up -d --build

down:
	docker compose -f $(COMPOSE_FILE) --env-file $(ENV_FILE) down

restart: down up

logs:
	docker compose -f $(COMPOSE_FILE) --env-file $(ENV_FILE) logs -f

ps:
	docker compose -f $(COMPOSE_FILE) --env-file $(ENV_FILE) ps

build:
	docker compose -f $(COMPOSE_FILE) --env-file $(ENV_FILE) build

migrate:
	cd services/control-plane && alembic upgrade head

bootstrap-admin:
	cd services/control-plane && python -m app.cli.bootstrap_admin

## --- agent --------------------------------------------------------------------

build-agent:
	$(call agent_run,go build -o bin/uptend-agent ./cmd/uptend-agent)

agent-version: build-agent
	./agent/bin/uptend-agent -version

# Cross-compiles the Agent for both V1 target platforms, injecting the real
# release version from ./VERSION (see internal/version/version.go), and
# writes a SHA-256 checksum file alongside each binary — the "signed/
# checksummed" release artifact docs/release.md describes. Real code
# signing (Authenticode/GPG) needs a certificate/key this repo doesn't
# have; the checksum is what an operator verifies a download against.
release-agent:
	@mkdir -p agent/bin
	$(eval VERSION := $(shell cat VERSION))
	cd agent && GOOS=windows GOARCH=amd64 go build -ldflags "-X github.com/uptend-platform/agent/internal/version.Version=$(VERSION)" -o bin/uptend-agent-windows-amd64.exe ./cmd/uptend-agent
	cd agent && GOOS=linux GOARCH=amd64 go build -ldflags "-X github.com/uptend-platform/agent/internal/version.Version=$(VERSION)" -o bin/uptend-agent-linux-amd64 ./cmd/uptend-agent
	cd agent/bin && shasum -a 256 uptend-agent-windows-amd64.exe > uptend-agent-windows-amd64.exe.sha256 2>/dev/null || sha256sum uptend-agent-windows-amd64.exe > uptend-agent-windows-amd64.exe.sha256
	cd agent/bin && shasum -a 256 uptend-agent-linux-amd64 > uptend-agent-linux-amd64.sha256 2>/dev/null || sha256sum uptend-agent-linux-amd64 > uptend-agent-linux-amd64.sha256
	@echo "release $(VERSION) built in agent/bin/"

## --- database backup/restore (docs/backup-and-restore.md) -------------------

backup:
	@mkdir -p backups
	$(eval STAMP := $(shell date +%Y%m%d%H%M%S))
	docker compose -f $(COMPOSE_FILE) --env-file $(ENV_FILE) exec -T postgres \
		pg_dump -U $${POSTGRES_USER:-uptend} -d $${POSTGRES_DB:-uptend} -F c \
		-f /tmp/uptend_backup_$(STAMP).dump
	docker compose -f $(COMPOSE_FILE) --env-file $(ENV_FILE) cp \
		postgres:/tmp/uptend_backup_$(STAMP).dump backups/uptend_backup_$(STAMP).dump
	docker compose -f $(COMPOSE_FILE) --env-file $(ENV_FILE) exec -T postgres \
		rm -f /tmp/uptend_backup_$(STAMP).dump
	@echo "backup written to backups/uptend_backup_$(STAMP).dump"

# Restores FILE into a NEW database named uptend_restore_<timestamp> —
# never over the live `uptend` database — so a restore rehearsal can be run
# safely at any time without risking the running system. Promoting a
# restored copy to be the live database is a deliberate, separate,
# documented step (docs/backup-and-restore.md), not something this target
# does for you.
restore:
	@test -n "$(FILE)" || (echo "usage: make restore FILE=backups/uptend_backup_<timestamp>.dump" && exit 1)
	$(eval STAMP := $(shell date +%Y%m%d%H%M%S))
	docker compose -f $(COMPOSE_FILE) --env-file $(ENV_FILE) cp \
		$(FILE) postgres:/tmp/uptend_restore_$(STAMP).dump
	docker compose -f $(COMPOSE_FILE) --env-file $(ENV_FILE) exec -T postgres \
		createdb -U $${POSTGRES_USER:-uptend} uptend_restore_$(STAMP)
	docker compose -f $(COMPOSE_FILE) --env-file $(ENV_FILE) exec -T postgres \
		pg_restore -U $${POSTGRES_USER:-uptend} -d uptend_restore_$(STAMP) /tmp/uptend_restore_$(STAMP).dump
	docker compose -f $(COMPOSE_FILE) --env-file $(ENV_FILE) exec -T postgres \
		rm -f /tmp/uptend_restore_$(STAMP).dump
	@echo "restored into database uptend_restore_$(STAMP) — inspect it, then drop it when done:"
	@echo "  docker compose exec postgres dropdb -U uptend uptend_restore_$(STAMP)"

# Automated rehearsal: backs up the live DB, restores it into a scratch
# database, asserts every table's row count matches, then drops the scratch
# database and deletes the dump it made. See docs/backup-and-restore.md.
backup-restore-test:
	bash scripts/backup_restore_rehearsal.sh

## --- load testing (docs/load-testing.md) -------------------------------------

# Manual/CI-optional: needs a running stack with a deployed application to
# hit, so it is not part of `make test`. See docs/load-testing.md for args.
load-test:
	bash scripts/load_test_erp.sh

## --- demo (scripts/demo.sh) ---------------------------------------------------

# Starts the stack if needed, connects a Linux server running the released
# agent, deploys an application, stops it and waits for Uptend to heal it.
demo:
	bash scripts/demo.sh
