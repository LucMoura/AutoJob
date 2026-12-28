# ADR-0002 — Banco de Dados, ORM e Migrations

## Status
Aceita

## Data
2026-12-28

## Contexto
O AutoJob usa **PostgreSQL** como banco único (entidades: profile, resume_original, skills, experiences, education, projects, certifications, languages, job_source, job, job_analysis, tailored_resume, application, application_event, automation_log, task_run, settings, platform_session). Precisa de:

- ORM/query builder para TypeScript com bom suporte a migrations, tipos e produtividade.
- Localização das migrations no monorepo (ver ADR-0001: `packages/db`).
- Estratégia de ambiente local (Docker disponível: v29) e seeds.
- Convenções de nomes.

Rastreabilidade total e integridade referencial são requisitos de produto (vaga ↔ análise ↔ currículo ↔ candidatura ↔ evidências).

## Decisão

### 1. ORM: **Prisma**

Justificativa:
- **Tipos gerados do schema**: client 100% tipado sem codegen manual — encaixa no princípio determinístico do produto (schema é a fonte única de verdade).
- **Migrations first-class**: `prisma migrate dev`/`migrate deploy` geram SQL versionado em arquivos, com histórico aplicável em qualquer ambiente — atende rastreabilidade de mudanças de schema.
- **Produtividade**: API declarativa cobre ~95% dos acessos (CRUD, relações, transações `$transaction`, includes).
- **Controle SQL preservado**: `$queryRaw`/`$executeRaw` tipados para casos complexos (relatórios do dashboard, dedupe por similaridade, consultas agregadas).
- Funciona bem em monorepo npm workspaces: schema e client ficam em `packages/db`, exportados para `api` e `worker`.

### 2. Localização e estrutura em `packages/db`

```
packages/db/
├── prisma/
│   ├── schema.prisma        # fonte única do schema
│   ├── migrations/          # SQL versionado (commit obrigatório)
│   └── seed.ts              # seed determinístico (dados fictícios)
├── src/
│   ├── client.ts            # singleton PrismaClient (exportado)
│   └── repositories/        # repositórios por entidade (camada fina sobre o client)
└── package.json             # exports: client, repositories, tipos
```

- `api` e `worker` importam **apenas** o client/repositórios de `packages/db` — nunca instanciam PrismaClient próprio.
- Regra: lógica de negócio não vive em repositórios; repositórios só encapsulam acesso a dados.

### 3. Ambiente local: **Docker Compose**

- `docker-compose.yml` na raiz com serviço `postgres:16-alpine`, volume nomeado `pgdata`, porta `5432`, healthcheck `pg_isready`.
- `DATABASE_URL` via `.env` (nunca commitado; `.env.example` na raiz com valor padrão local).
- `npm run db:up`, `db:migrate`, `db:seed`, `db:studio` como scripts na raiz.
- Mesmo compose estendido depois para Redis (ADR-0003) e apps.

### 4. Seeds

- `prisma/seed.ts` com **dados fictícios explícitos** (profile de exemplo, vagas fake, 1 job_source) — nunca dados reais de currículo (política de privacidade do projeto).
- Seed é idempotente (upserts por chave natural), executável em dev/test sem corromper estado.
- Tests de integração usam banco efêmero (Compose) + migrations + seed próprio, nunca o banco de dev.

### 5. Convenções de nomes

- Tabelas: `snake_case`, singular (`job`, `job_analysis`, `application_event`).
- Colunas: `snake_case`; PKs `id` (uuid ou bigserial conforme entidade — uuid para entidades expostas a referências externas, bigserial para logs/eventos de alto volume).
- FKs: `<tabela_singular>_id` (`job_id`, `application_id`).
- Timestamps: `created_at`, `updated_at` (obrigatórios em todas as tabelas); soft delete apenas onde houver requisito (`deleted_at`).
- Índices: `idx_<tabela>_<colunas>`; uniques: `uq_<tabela>_<colunas>`; constraints: `ck_<tabela>_<descricao>`.
- Enums do Prisma: `PascalCase` no schema; no código TS usar os enums gerados (nunca strings soltas).

## Alternativas consideradas
1. **Knex (query builder)** — controle SQL total e leveza; rejeitado por exigir escrita manual de tipos/DTOs de retorno e não ter migration com diff automático de schema, aumentando custo para um time pequeno.
2. **Drizzle** — tipagem excelente e SQL-first, próximo do Knex em filosofia; rejeitado porque o ecossistema de tooling (studio, migrate CLI, geração de tipos) é mais jovem e Prisma já era o default sugerido em `ARCHITECTURE.md`; migração futura é viável se `$queryRaw` se tornar predominante.
3. **TypeORM** — rejeitado: histórico de inconsistências de API, tipagem mais fraca e DX inferior às opções acima.
4. **SQL puro (pg driver)** — rejeitado: custo alto de manutenção de tipos e migrations manuais.

## Consequências
- Positivas: schema versionado e auditável; tipos gerados eliminam classes de erro em runtime; repos únicos de acesso a dados; setup local com 1 comando.
- Negativas/riscos: Prisma Client adiciona peso de engine binária (~tamanho de instalação) — aceitável; consultas muito complexas exigem `$queryRaw` (manter no repositório, testar); upgrades de versão do Prisma podem gerar migrations de schema — pinar versão exata no `package.json` do `packages/db`.
- Migrações destrutivas exigem ADR/comentário no PR e backup do volume em produção.
