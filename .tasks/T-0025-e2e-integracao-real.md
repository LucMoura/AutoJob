# T-0025 — E2E integração real Postgres/API/UI

- Status: **BLOCKED** (bug encontrado no fluxo DOCX)
- Data: 2026-12-29
- Dono: orchestrator (execução manual de integração)
- Ambiente: Node v26.15.1, npm 11.12.1, Postgres 16 local em 127.0.0.1:5432 (já rodando; docker.sock sem permissão mas serviço disponível), Redis 127.0.0.1:6379.

## Objetivo
Validar integração real Postgres + API + (UI build/smoke) do fluxo MVP de currículo.

## Execução / Evidências
1. **DB real**: criado DB temporário `autojob_e2e_t0025`; migrations `0001_init` e `0002_resume_review` aplicadas com sucesso via `psql -f` (CLI `prisma migrate deploy` falhou por incompatibilidade `jiti/createJiti` no ambiente; ver achado A1).
2. **Seed**: falhou inicialmente por drift de nome de unique composto no seed (`uq_skill_profile_name`/`uq_language_profile_language`/`uq_job_source_external` vs nomes esperados pelo Prisma Client). Corrigido no seed para `profileId_nameNormalized`, `profileId_languageNormalized`, `jobSourceId_externalId`. Seed reaplicado com sucesso (profile+jobSource+3 jobs+settings defaults).
3. **API real** (`node apps/api/dist/main.js`, DB real, token local, storage `/tmp`): startup OK.
   - `GET /api/v1/health` => 200 `{"status":"ok","db":"ok"}`.
   - `GET /healthz` => 200.
   - `GET /api/v1/settings` (auth) => 200 (defaults).
   - `PUT /api/v1/settings` round-trip => 200.
   - `POST /api/v1/resumes` (PDF sintético `packages/core/src/resume/__fixtures__/sample-resume.pdf`) => **201** (`status=parsed`, `reviewRevision=0`, parsedResume presente).
   - `GET /api/v1/resumes/:id` => 200.
   - `GET /api/v1/resumes` => 200 (2 itens, inclui seed+upload).
   - `GET /api/v1/resumes/current` => 200.
   - `POST /api/v1/resumes/:id/confirm` (`expectedRevision=0`) => **200**, status `confirmed`.
   - Reconfirm => 200 (idempotente no comportamento observado).
   - `PATCH /api/v1/resumes/:id/review` em resume confirmado => **409 `CONFLICT` / `RESUME_ALREADY_CONFIRMED`** (correto).
4. **DB pós-fluxo**: `resume_original` status `confirmed=2`; `settings=10`; `profile=1`. Sem lixo do upload DOCX falho.
5. **DOCX upload (BUG)**: `POST /api/v1/resumes` com `sample-resume.docx` => **500 INTERNAL_ERROR** `reason=PARSED_RESUME_SHAPE_INVALID`.
   - Reprodução local (parser+schema): `ParsedResumeSchema.safeParse(parseResume(docx))` falha com:
     - `experiences.1.company | too_small` (string vazia)
     - `experiences.1.role | too_small` (string vazia)
   - Parser produziu experiência fantasma/ruim (company/role vazios, bullet "Built APIs and services.", needsReview=true). O service rejeita por shape inválido antes de persistir.
6. **UI**: `npm run -s build` (workspace completo, inclui `apps/web`) OK. Smoke E2E navegador contra API real **não executado** (sem Playwright E2E dedicado nesta rodada; foco em API+DB real).

## Achados
- **A1 (ambiente/tooling)**: `prisma migrate deploy`/`prisma --version` quebram com `SyntaxError: Named export 'createJiti' not found` (jiti). Workaround: aplicar SQL das migrations via psql. Requer correção de tooling/versões.
- **A2 (bug código, bloqueante para E2E DOCX)**: parser gera `experience` com `company`/`role` vazios em alguns DOCX; schema shared rejeita (min length 1) => upload DOCX 500. Viola robustez do fluxo de upload. Dono sugerido: `resume` (+ ajuste de contrato se necessário, via `architect`).
- **A3 (seed drift, corrigido)**: seed usava nomes de unique composto do `map` em vez dos nomes do Prisma Client. Corrigido nesta execução (arquivo `packages/db/prisma/seed.ts` modificado, não commitado).
- **A4 (observação)**: reconfirm retornou 200 (idempotente). Confirmar se é comportamento desejado pela spec.

## Critério de aceite T-0025 (avaliação)
- Postgres real + migrations + seed: **OK (com workarounds A1/A3)**.
- API real contra DB real (fluxo principal PDF): **OK**.
- Fluxo DOCX: **FALHOU (A2)**.
- UI integrada E2E (navegador): **PARCIAL** (build ok, sem smoke browser automatizado).

## Próximos passos
1. Corrigir A2 no parser (`packages/core/resume`) para nunca emitir experiência com campos obrigatórios vazios (dropar/normalizar/needsReview sem quebrar schema) + teste de regressão com `sample-resume.docx`.
2. Corrigir A1 (tooling prisma/jiti) ou documentar workaround oficialmente.
3. Revisar A4 contra spec (idempotência de confirm).
4. Reexecutar E2E DOCX + smoke UI (Playwright) com DB real.
5. QA + AUDITOR após correção.
