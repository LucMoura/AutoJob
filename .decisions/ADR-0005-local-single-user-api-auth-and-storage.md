# ADR-0005 — Autenticação local single-user, storage privado e rascunho de revisão de CV

## Status
Aceita (revisada em 2026-12-28 após auditoria dos contratos da Fase 1 — ver "Nota de revisão")

## Data
2026-12-28

## Contexto
O AutoJob é um app **local single-user** (sem cadastro/multi-tenant). A Fase 1 (T-0015/T-0016) traz a primeira superfície HTTP real: upload de currículo, revisão manual, settings, health e SSE. Decisões necessárias:

1. Proteger a API local contra acesso de páginas web de terceiros no mesmo navegador (CSRF/DNS rebinding) sem login multi-usuário.
2. Armazenar currículos originais/texto extraído com privacidade, fora do git, com localização determinística.
3. Persistir a **proposta** de `ParsedResume` + edições de revisão até a confirmação, já que as tabelas canônicas representam apenas dados confirmados (SPEC-core-resume §2.2/§3).
4. Definir se o parsing no upload é síncrono ou via fila.
5. Definir contrato de escrita de settings, erros de configuração vs. validação, versionamento de schema e streaming autenticado.

## Decisão

### 1. Execução local e single-profile
- **Bind loopback por default (M4):** a API faz `server.listen(port, host)` com `API_HOST` default **`127.0.0.1`** e `API_PORT` default `3000`. `API_HOST`/`API_PORT` inválidos falham o boot com `CONFIG_INVALID`; exposição em rede exige override explícito do operador. `main.ts` DEVE usar `listen(port, host)` (não somente `listen(port)`).
- Sem contas/roles/sessões. Existe um único `profile` lógico no MVP (`resolveSingleProfile()`): se houver linhas, usa deterministicamente a mais antiga (`created_at asc, id asc` — o seed cria 1); se vazia, cria registro sentinela (`fullName: 'Perfil local'`, `email: 'local@autojob.invalid'`) para satisfazer FKs. A confirmação da revisão sobrescreve os dados do perfil com os dados reais do CV.
- Sem CRUD de `profile` na Fase 1; leitura canônica fica para a fase de matching/tailoring.

### 2. Autenticação local por token compartilhado (header somente)
- Token estático `AUTOJOB_API_TOKEN` (env; **mínimo 32 caracteres imprimíveis sem whitespace**, regex `^[\x21-\x7e]{32,}$`; sem default/segredo hardcoded). API falha no boot com `CONFIG_INVALID` (`details.reason`: `TOKEN_MISSING`/`TOKEN_TOO_SHORT`/`TOKEN_INVALID_CHARS`) sem logar o valor; em `NODE_ENV=test`, `createApp({ authToken })` permite injeção.
- Toda rota `/api/v1/*` exige `Authorization: Bearer <token>` ou `X-Api-Token: <token>` (se ambos, `Authorization` tem precedência), exceto `GET /api/v1/health` (sem dados sensíveis). Ausência ⇒ `401 UNAUTHORIZED {reason:'MISSING_TOKEN'}`; presente inválido/malformado ⇒ `401 UNAUTHORIZED {reason:'INVALID_TOKEN'}`.
- **SSE (M7):** `GET /api/v1/events` exige o token **apenas por header** (`Authorization`/`X-Api-Token`). Token em query string (`?token=...`) é **ignorado e nunca aceito**. Consequência: `EventSource` (que não envia headers) não é usado na Fase 1; a UI não consome SSE (usa REST/refetch) e testes usam `fetch` stream. Se no futuro for necessário `EventSource`, exigirá ADR (cookie same-origin ou outro mecanismo) — não reabrir `?token`.
- **Comparação em tempo constante (L2):** `crypto.timingSafeEqual` sobre `sha256(utf8(token))` dos dois lados (32 bytes iguais) — evita vazamento de comprimento e erro de tamanho do `timingSafeEqual`. Sem cookies/sessão. Sem CORS (same-origin via proxy Vite em dev; headers CORS não são emitidos). Token/headers de auth/query strings/cookies nunca são logados.
- Justificativa: token impede que sites arbitrários no navegador local chamem a API (CSRF/DNS rebinding), sem complexidade de login. O segredo vive em `.env` local (gitignored) e `VITE_API_TOKEN` apenas no dev server local.
- **Cache:** todas as respostas `/api/v1/*` enviam `Cache-Control: no-store` e `Pragma: no-cache` (SSE: `Cache-Control: no-cache, no-transform`), evitando cache de dados de CV/token no browser/proxies.

### 3. Storage local privado (root determinístico, paths POSIX relativos)
- **Root determinístico (M3):** `resolveStorageRoot({ envDir, repoRoot })`:
  - `repoRoot` = diretório do `package.json` raiz com campo `workspaces` (descoberto subindo a partir do módulo da API; em testes, `createApp({ storageDir })` injeta root absoluto);
  - `AUTOJOB_STORAGE_DIR` ausente/vazio ⇒ `<repoRoot>/storage`; absoluto ⇒ normalizado; relativo ⇒ resolvido **contra `repoRoot`** (nunca contra `process.cwd()`);
  - resultado inválido ⇒ boot falha `CONFIG_INVALID {reason:'STORAGE_DIR_INVALID'}`.
- **Layout relativo ao root, sempre POSIX (`/`):** `resumes/original/<resumeOriginalId>.<pdf|docx>` (arquivo imutável) e `resumes/raw/<resumeOriginalId>.txt` (texto extraído UTF-8). É exatamente esse caminho relativo (sem prefixo `storage/`) que vai em `resume_original.file_path`/`raw_text_path`; `ResumeOriginalDto.fileName` = `path.posix.basename(file_path)` (`<id>.<ext>`), nunca o nome enviado.
- **Contenção:** `resolveStoredPath(rel, root)` rejeita NUL/`\`/caminho absoluto/segmentos `.`/`..`; remove **um** prefixo legado `storage/` (compatibilidade de leitura); resolve com `path.resolve` e exige ficar estritamente sob `root`; violação ⇒ `CONFIG_INVALID {reason:'STORAGE_PATH_INVALID'}` (sem expor caminho absoluto). Gravações novas nunca usam prefixo `storage/`.
- Escrita atômica (`.tmp` no mesmo diretório + `rename`), permissões restritivas (dir `0700`, arquivo `0600`). Em falha de validação/parse/DB após gravação, arquivos criados na requisição são removidos (best-effort).
- Nunca logar bytes/conteúdo do CV, texto extraído, excertos, contato, nome do arquivo enviado ou `parsed_data`; apenas IDs, tamanho, MIME, hash (hex/prefixo) e códigos de erro. Logger estruturado (pino) é injetável em `createApp` com redaction (M8).

### 4. Parsing síncrono no upload (Fase 1)
- `POST /api/v1/resumes` recebe multipart em memória (campo único `file`), limite fixo **`MAX_RESUME_FILE_BYTES = 5 * 1024 * 1024` (5.242.880 bytes)** — **sem override por env na Fase 1** (M5; constante em `@autojob/shared`; erro `413 RESUME_FILE_TOO_LARGE details.maxBytes`; UI mostra o mesmo valor). Exceder/arquivo vazio/campos extras seguem `SPEC-api-profile-resume` §4.4.
- Valida formato por **extensão + MIME exato + magic bytes** (`%PDF-`; DOCX = ZIP com `word/document.xml`). TXT não é aceito na Fase 1.
- **Guarda DOCX (M11):** antes de extrair, inspecionar o diretório central do ZIP sem descompactar: máx. 500 entradas, 10 MiB por entrada descompactada, 50 MiB total, razão de compressão ≤ 100, sem ZIP64, exige `word/document.xml`; exceder limites ⇒ `422 RESUME_PARSE_FAILED {reason:'DOCX_LIMIT_EXCEEDED'}`. PDF: máx. 200 páginas; protegido por senha/inválido ⇒ `422 RESUME_PARSE_FAILED` (`PDF_ENCRYPTED`/`PDF_TOO_MANY_PAGES`/`PDF_INVALID`); texto vazio ⇒ `422 RESUME_EMPTY`; mensagens cruas de libs nunca são expostas.
- Calcula SHA-256; duplicata por hash ⇒ `409 CONFLICT {reason:'RESUME_DUPLICATE', existingResumeOriginalId}`. Extrai texto (`@autojob/core`), roda parser determinístico e persiste a proposta na mesma requisição. Sem fila BullMQ nesta fase (5 MiB/200 páginas é rápido e CPU-bound; single-user local). Falha de parse não grava arquivo nem linha (retry permitido) e emite `resume.parse_failed` (actor `user`).
- Upload devolve `201` com o detalhe da revisão (`ParsedResume` imutável, `warnings`, `needsReview`, rascunho `review`).

### 5. Rascunho de revisão em `resume_original` (migração aditiva 0002)
- As tabelas canônicas (`skill`, `experience`, ...) continuam exclusivas de dados **confirmados**.
- Nova migração `0002_resume_review` adiciona colunas a `resume_original`:
  - `parsed_data Json?` — `ResumeDraftData` `{ schemaVersion: '1.0.0', parsedResume (ParsedResume imutável), review (estado editável) }`;
  - `review_revision Int NOT NULL DEFAULT 0` (+ CHECK `review_revision >= 0`) — concorrência otimista para `PATCH /review` e `POST /confirm`.
- **Semântica de revisão (B5):** `PATCH /review` incrementa `review_revision` (`expected → expected+1`); `confirm` **não incrementa** `review_revision`. Ambos usam `UPDATE ... WHERE id AND review_revision = expected [AND status IN ('parsed','needs_review')]`. Confirm é idempotente: repetir com `expectedRevision === review_revision` em currículo `confirmed` ⇒ `200` sem efeitos; revisão diferente ⇒ `409 REVIEW_REVISION_CONFLICT`. PATCH após confirmado ⇒ `409 RESUME_ALREADY_CONFIRMED`.
- `resume_original.status='confirmed'` indica confirmação; a confirmação roda em transação interativa (rollback total em erro), substitui o conjunto canônico anterior do perfil (delete + insert; sem soft delete no MVP) e mantém o snapshot em `parsed_data`.
- **Dados legados na 0002 (idempotente):** (a) remove prefixo `storage/` de `file_path`/`raw_text_path`; (b) normaliza `settings` `matching.weights` **e** `tailoring.config` de linhas `updated_by='system'` para `DEFAULT_MATCHING_WEIGHTS`/`DEFAULT_TAILORING_CONFIG` de `@autojob/shared`; (c) corrige `source_refs` inválidos do seed (skill/language/summary_variant) para `SourceRef[]` válido. `packages/db` passa a depender de `@autojob/shared` para o seed usar `DEFAULT_SETTINGS` (fonte única de defaults — M2) e testes de drift.

### 6. Contratos transversais da Fase 1 (resoluções da auditoria)
- **Settings (B2):** `SettingsInputSchema` em `@autojob/shared` é **estrito, sem defaults**, e é o contrato do body de `PUT /api/v1/settings` (campo ausente/extra/valor inválido ⇒ `400 VALIDATION_ERROR`). `SettingsSchema` existente (com defaults) permanece apenas para leitura/validação de valores persistidos/legado. Defaults vivem só em `DEFAULT_SETTINGS`/`DEFAULT_MATCHING_WEIGHTS`/`DEFAULT_TAILORING_CONFIG`; seed e migration referenciam-nos (teste de drift).
- **Erros (B3):** request inválido ⇒ `400 VALIDATION_ERROR`; configuração/estado persistido inválido (env, settings no DB, rascunho `parsed_data`) ⇒ `500 CONFIG_INVALID`. Exceção documentada: `VALIDATION_ERROR` usa `413` para body acima de 1 MiB (`BODY_TOO_LARGE`). Catálogo `SPEC-shared` emendado.
- **`Actor` (B1):** não existe `'api'` no enum; origem da requisição não é ator. Eventos disparados por requisição autenticada usam `actor: 'user'`; eventos internos futuros usam `'system'` (Fase 1 sem eventos internos).
- **`education.location` (B4):** coluna reservada/não usada na Fase 1; não entra em schema de revisão/confirm e a confirmação não a grava (NULL). Parser não é alterado. Retomada futura exige emenda/ADR.
- **Versionamento de schema (B6):** `parsed_data` persistido corrompido ou com major desconhecido ⇒ `500 CONFIG_INVALID {reason:'DRAFT_INVALID'|'DRAFT_SCHEMA_UNSUPPORTED'}`; valor `ParsedResume` validado como contrato em memória com major desconhecido ⇒ `400 VALIDATION_ERROR` (SPEC-core-resume §10).
- **Links (B7):** `parsedResume.contact.links` mantém o literal extraído + `contact.refs`; `review.profile.links` armazena URLs canônicas normalizadas. Links bare só são aceitos para domínios de perfil reconhecidos (`PROFILE_LINK_DOMAINS`, prefixando `https://`); demais bare ⇒ `400 VALIDATION_ERROR`.
- **Health (L4):** `GET /api/v1/health` com DB indisponível responde `503` com envelope de sucesso `{data: HealthDto}` (`status:'degraded'`), não com envelope de erro.

## Alternativas consideradas
1. **Sem auth, só bind localhost + checagem de Host** — rejeitado: simples POST multipart cross-origin (simple request) chega ao servidor mesmo sem CORS; DNS rebinding pode contornar Host. Token é barato e testável.
2. **Login local com cookie/sessão** — rejeitado: complexidade sem ganho para single-user; SSE/CSRF exigiriam mais superfície.
3. **Token em query string para SSE/EventSource** — rejeitado (M7): vaza em logs/histórico/referrer e é vetor de confusão; a UI da Fase 1 não consome SSE. Header-only com `fetch` stream é suficiente para o endpoint mínimo.
4. **Parsing assíncrono via BullMQ já na Fase 1** — rejeitado: Redis/fila só entram na Fase 2; parsing determinístico e rápido para <=5 MiB; síncrono dá feedback imediato e menos estados.
5. **Gravar rascunho direto nas tabelas canônicas** — rejeitado: mistura dados não confirmados com canônicos (risco de matching/tailoring usarem dado não revisado) e dificulta edição/rejeição de itens.
6. **Nova tabela `resume_draft`** — rejeitado por YAGNI: 1 rascunho por `resume_original`; coluna JSON versionada resolve.
7. **Limite de upload configurável por env** — rejeitado na Fase 1 (M5): constante fixa única (`MAX_RESUME_FILE_BYTES`) evita drift entre API/UI/testes; configurabilidade fica para quando houver necessidade real.

## Consequências
- Positivas: superfície mínima e segura (loopback + token header-only + no-store); privacidade por design (root determinístico, paths relativos POSIX, 0600/0700); rascunho auditável (`parsedResume` original preservado) separado do canônico; confirmação idempotente com concorrência otimista simples; migração aditiva pequena e determinística; defaults em fonte única.
- Negativas/riscos: confirmação de novo CV substitui itens canônicos anteriores (IDs antigos deixam de existir; análises históricas mantêm snapshot textual); `AUTOJOB_API_TOKEN` e `VITE_API_TOKEN` precisam constar em `.env.example`/README (nunca valores reais); UI usa apenas `@autojob/shared` (sem runtime core/logger no browser); SSE exige clientes com `fetch` stream (sem `EventSource`); `API_HOST` diferente de loopback é responsabilidade explícita do operador; `storage/` contém dados pessoais locais (nunca versionar; LGPD fora da Fase 1).

## Nota de revisão (v1.1.0, 2026-12-28)
Revisão pós-auditoria dos contratos da Fase 1: incorpora B1–B7, M1–M12 e L1–L6 conforme decisões do ORCHESTRATOR e `SPEC-api-profile-resume` v1.1.0 (mapa de rastreabilidade em §12 daquela spec). Mudanças principais em relação à versão inicial: autenticação SSE header-only (sem `?token`); storage root/POSIX/legado; confirm não incrementa `review_revision`; migração 0002 ampliada (weights + tailoring + source_refs + paths); `SettingsInputSchema`; tratamento de schema/erros (`CONFIG_INVALID` vs `VALIDATION_ERROR`); `Actor` sem `'api'`; `education.location` reservada; links bare normalizados; logger injetável com redaction; bind loopback e health 503 documentados.
