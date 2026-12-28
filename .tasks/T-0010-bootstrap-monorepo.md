# T-0010 — Bootstrap técnico do monorepo

- Status: REVIEW (QA APROVADO, AUDITOR APROVADO com ressalvas)
- Prioridade: P0
- Dono: backend (implementação) / qa (validação) / auditor (auditoria)

## Objetivo
Criar estrutura base do monorepo (npm workspaces, TS strict ESM, ESLint 9, Prettier, Vitest, infra Docker) sem lógica de produto.

## Evidências
- Backend: build/test/lint/format/docker-compose config passando; 7 workspaces com smoke tests.
- QA (ses_d4215ddaaff...): APROVADO. Comandos verificados: `npm install`, `npm run build`, `npm test --workspaces` (7/7), `npm run lint`, `npm run format:check`, `docker compose -f infra/docker-compose.yml config`. Sem deps prematuras; sem sensíveis; `CurriculoLucasMoura.pdf` ignorado.
- Auditor (ses_d4213feeaff...): APROVADO (sem bloqueantes). Achados: M1 `.gitignore` ignorava `*.sql` conflitando com migrations Prisma (CORRIGIDO nesta sessão: negação `!packages/db/prisma/migrations/**/*.sql` adicionada); M2 vulns dev-only vitest@3.x (T-0019); B1-B5 melhorias menores.

## Pendências
- T-0019: bump vitest para 4/5 (dev-only).
- Commit do bootstrap via GIT-MANAGER após autorização.
- Ajustes menores (tseslint type-checked em módulos críticos quando houver código real; remover --passWithNoTests do web quando tiver testes).