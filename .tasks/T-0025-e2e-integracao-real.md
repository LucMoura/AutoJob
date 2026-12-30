# T-0025 — E2E integração real Postgres/API/UI

- Status: **DONE (parcial no escopo UI browser; fluxo API+DB real validado)**
- Data: 2026-12-29
- Dono: orchestrator (execução manual de integração)
- Ambiente: Node v26.15.1, npm 11.12.1, Postgres 16 local em 127.0.0.1:5432 (já rodando; docker.sock sem permissão mas serviço disponível), Redis 127.0.0.1:6379.

## Objetivo
Validar integração real Postgres + API + (UI build/smoke) do fluxo MVP de currículo.

## Execução / Evidências
### Rodada 1 (2026-12-29)
1. **DB real**: criado DB temporário `autojob_e2e_t0025`; migrations `0001_init` e `0002_resume_review` aplicadas com sucesso via `psql -f` (CLI `prisma migrate deploy` falhou por incompatibilidade `jiti/createJiti` — A1).
2. **Seed**: falhou inicialmente por drift de nome de unique composto no seed (`uq_*` vs nomes esperados pelo Prisma Client). Corrigido no seed (`profileId_nameNormalized`, `profileId_languageNormalized`, `jobSourceId_externalId`) — commit `734c5d5`. Seed reaplicado com sucesso.
3. **API real** (DB real, token local, storage `/tmp`): startup OK.
   - `GET /api/v1/health` => 200 `{"status":"ok","db":"ok"}`.
   - `GET /healthz` => 200.
   - `GET/PUT /api/v1/settings` => 200.
   - `POST /api/v1/resumes` (PDF sintético) => **201** (`status=parsed`, `reviewRevision=0`).
   - `GET /api/v1/resumes/:id|list|current` => 200.
   - `POST /api/v1/resumes/:id/confirm` => **200** `confirmed`.
   - Reconfirm => 200 (idempotente; conforme spec §3.3/§5.5 — A4 resolvido).
   - `PATCH /review` em confirmado => **409 CONFLICT / RESUME_ALREADY_CONFIRMED**.
4. **DB pós-fluxo**: `resume_original confirmed=2`; `settings=10`; `profile=1`.
5. **DOCX upload (BUG A2)**: `POST /api/v1/resumes` com `sample-resume.docx` => **500 INTERNAL_ERROR** `reason=PARSED_RESUME_SHAPE_INVALID` (experience com `company`/`role` vazios). Não persistiu lixo.

### Rodada 2 (reteste após correções A1/A2)
1. **A1 validado**: `npm run -w packages/db db:migrate:deploy` OK em DB limpo (`autojob_e2e_t0025`) via Prisma CLI (migrations 0001/0002 aplicadas). `npx prisma --version` OK (6.19.3).
2. **A2 validado (E2E real)**:
   - `POST /api/v1/resumes` DOCX (`sample-resume.docx`) => **201** `status=parsed`, 1 experiência (`Acme Corp` / `Developer`, 1 bullet). `ParsedResumeSchema` válido.
   - `POST /api/v1/resumes` PDF (`sample-resume.pdf`) => **201** `status=parsed`, 1 experiência (`Acme Corp` / `Developer`).
   - `POST /api/v1/resumes/:id/confirm` (DOCX) => **200** `confirmed`.
3. **Build/test**: `npm run -s build` OK; `npm test` OK (workspaces verdes; core 177 passed/2 skipped; api 48; web 17; shared 62; worker 1).
4. **Cleanup**: API parada, storage temp removido, DB temp dropado.

## Achados
- **A1 (tooling, RESOLVIDO)**: conflito `jiti` (c12 exigia ^2.4.2, hoist 1.21.7). Correção: override raiz `"overrides":{"c12":{"jiti":"^2.4.2"}}` em `package.json`. Prisma CLI/migrate deploy/generate/validate OK.
- **A2 (bug parser DOCX, RESOLVIDO)**: `groupEntries` separava header de bullet por linha em branco; parser emitia experience com company/role vazios. Correção: lookahead em `groupEntries` + guarda defensiva em `buildExperiences` (anexa órfão evidente ou descarta com warning; nunca emite item schema-inválido). Teste de regressão adicionado.
- **A3 (seed drift, RESOLVIDO)**: commit `734c5d5`.
- **A4 (idempotência confirm, CONFORME SPEC)**: reconfirm mesma revisão => 200 no-op (spec §3.3/§5.5).

## QA / Auditoria
- QA: **APROVADO** (sem bloqueantes). Build/test/prisma validate verdes; A2 preserva caso real e não inventa dados.
- Auditor: **APROVADO** (sem bloqueantes). Achados residuais não bloqueantes: (Médio) lookahead de `groupEntries` não cobre caso hipotético "header + blank + date-line + bullets" (pré-existente/não regressão); (Baixo) confirmar `npm ci` limpo preserva override; (Baixo) sinal/warning granularidade menor em anexo órfão.

## Critério de aceite T-0025 (avaliação final)
- Postgres real + migrations + seed: **OK**.
- API real + DB real (fluxo PDF): **OK**.
- Fluxo DOCX: **OK** (após correção A2).
- UI integrada E2E navegador (Playwright): **PARCIAL** (build ok; sem smoke browser automatizado nesta rodada).

## Pendências (não bloqueantes)
- Smoke UI browser (Playwright) contra API+DB real.
- Hardening opcional: lookahead para date-line após blank line + teste; guarda equivalente para education/certification/project.
- Migrar `package.json#prisma` para `prisma.config.ts` antes do Prisma 7.
