# SPEC-api-profile-resume — API de perfil/CV (upload, parsing, revisão manual, settings, health, SSE)

- **Spec-Version:** 1.1.0 (revisão pós-auditoria)
- **Status:** Aprovada (base para T-0015; contrato UI em `SPEC-ui-profile-resume` v1.1.0)
- **Owner:** architect
- **Módulos:** `apps/api` (rotas/serviços), `packages/shared` (DTOs/schemas/erros/constantes/logger — adições aditivas), `packages/core` (extração/parser — reuso + re-export de tipos), `packages/db` (migração aditiva 0002 + seed)
- **Depende de:** `SPEC-shared-types-and-events` v1.1.0, `SPEC-core-resume` v1.1.0, `SPEC-db-schema-initial` v1.1.0, ADR-0001/0002/0004, **ADR-0005**
- **Regra de ouro:** sem IA/LLM; 100% determinístico; nunca inventar dados de currículo; nunca logar conteúdo de CV.

## 0. Escopo, não-escopo e emenda

**Escopo (T-0015):** upload multipart de CV PDF/DOCX + parsing determinístico síncrono + rascunho persistido; consulta do currículo atual/versões/por id; revisão manual com concorrência otimista; confirmação materializando o perfil canônico; `GET/PUT /api/v1/settings`; `GET /api/v1/health`; `GET /api/v1/events` (SSE header-auth); auth local single-user; storage local privado.

**Não-escopo (Fase 1):** tailoring/geração, matching, descoberta, filas/Redis, automação, CRUD multi-perfil/usuário, exclusão/LGPD, CORS, rate limiting, upload TXT, download do arquivo original, SSE na UI (T-0016 não consome SSE; usa refetch/polling), token em query string.

**Nota de emenda (v1.1.0, 2026-12-28):** resolve a auditoria (B1–B7, M1–M12, L1–L6). Mapa de rastreabilidade em §12. Nenhum contrato existente é removido/renomeado; todas as adições são minor/aditivas.

## 1. Modelo de execução, autenticação, storage e logging

### 1.1 Processo, bind e perfil único
- A API faz `server.listen(port, host)` com `host = resolveApiHost(process.env.API_HOST)` (default **`127.0.0.1`**) e `port = resolveApiPort(process.env.API_PORT)` (default `3000`). Bind default é **loopback**; qualquer outro host exige `API_HOST` explícito do operador.
- Validação no boot: `API_HOST` string não vazia sem espaços/controle; `API_PORT` inteiro `1..65535`; inválidos ⇒ `CONFIG_INVALID` (sem logar segredos). `main.ts` DEVE chamar `listen(port, host)` (não apenas `listen(port)`); teste de integração verifica `server.address()` em `127.0.0.1`.
- Sem login/contas/roles/sessões. `resolveSingleProfile(db)`:
  1. `findFirst({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })`;
  2. se não existir, cria `profile` sentinela `{ fullName: 'Perfil local', email: 'local@autojob.invalid' }` (apenas para satisfazer FKs; sobrescrito na confirmação).
- Sem CRUD de perfil na Fase 1; perfil canônico só é alterado por `POST /api/v1/resumes/:id/confirm`.

### 1.2 Autenticação (header somente, `Actor` sem `'api'`)
| Item | Contrato |
|---|---|
| Segredo | `AUTOJOB_API_TOKEN` (env). String com **>= 32 caracteres** e **sem whitespace/controle** (regex `^[\x21-\x7e]{32,}$`). Sem default no código. Boot falha com `CONFIG_INVALID` (`details.reason`: `TOKEN_MISSING`/`TOKEN_TOO_SHORT`/`TOKEN_INVALID_CHARS`) sem logar valor. Em `NODE_ENV=test`, `createApp({ authToken })` injeta o token. |
| Transporte | `Authorization: Bearer <token>` (scheme case-insensitive, um espaço) **ou** `X-Api-Token: <token>` em **todas** as rotas `/api/v1/*` (incluindo SSE). Se ambos existirem, `Authorization` tem precedência. **Token em query string (`?token=...`) é ignorado e nunca aceito.** |
| Exceção | `GET /api/v1/health` é a única rota sem autenticação. |
| Falha | Nenhum header de credencial presente ⇒ `401 UNAUTHORIZED` `details:{reason:'MISSING_TOKEN'}`; header presente mas malformado/vazio/token divergente ⇒ `401 UNAUTHORIZED` `details:{reason:'INVALID_TOKEN'}`. |
| Comparação | `sha256(utf8(token))` para ambos os lados (32 bytes iguais) + `crypto.timingSafeEqual`. Nunca logar token, headers de auth, query strings ou cookies. |
| CORS | Nenhum header CORS emitido. Front consome same-origin via proxy Vite (`/api` → `http://127.0.0.1:3000`) em dev (`SPEC-ui-profile-resume`). |
| Cookies | Não usados. SSE exige header (`Authorization`/`X-Api-Token`); `EventSource` (que não envia headers) não é usado na Fase 1. |

### 1.3 Variáveis de ambiente (API)
| Env | Default | Validação/uso |
|---|---|---|
| `API_HOST` | `127.0.0.1` | host de bind (loopback default); string não vazia |
| `API_PORT` | `3000` | inteiro 1..65535 |
| `AUTOJOB_API_TOKEN` | — (obrigatório) | >=32 chars imprimíveis sem espaço; falha boot `CONFIG_INVALID` |
| `AUTOJOB_STORAGE_DIR` | `<repo-root>/storage` | ver §1.4 (resolução determinística); se definido, string não vazia |
| `DATABASE_URL` | — (obrigatório) | Postgres (ADR-0002) |
| `NODE_ENV` | `development` | `test` habilita injeção de dependências em testes |

- `MAX_RESUME_FILE_BYTES` **não é variável de ambiente na Fase 1**: é constante fixa `5 * 1024 * 1024` em `@autojob/shared/src/constants.ts` (§1.6). Nenhum override por env é lido; a constante aparece em `details.maxBytes` do erro 413 e na UI.
- `AUTOJOB_API_TOKEN`/`AUTOJOB_STORAGE_DIR` nunca aparecem em respostas/erros/logs (token jamais).

### 1.4 Storage local privado (determinístico)
- **Root determinístico:** `resolveStorageRoot({ envDir, repoRoot })`:
  1. `repoRoot` = diretório do `package.json` raiz com campo `workspaces`, encontrado subindo a partir do módulo (`apps/api/src`/`dist`); em testes, `createApp({ storageDir })` injeta root absoluto e dispensa a busca.
  2. `envDir = envDir ?? process.env.AUTOJOB_STORAGE_DIR`.
  3. Se `envDir` ausente/vazio ⇒ `path.resolve(repoRoot, 'storage')`.
  4. Se `envDir` absoluto ⇒ `path.resolve(envDir)`.
  5. Se `envDir` relativo ⇒ `path.resolve(repoRoot, envDir)` (nunca contra `process.cwd()`).
  6. Resultado normalizado deve ser absoluto e não vazio; caso contrário boot falha `CONFIG_INVALID` (`STORAGE_DIR_INVALID`).
- Layout relativo ao root, **sempre POSIX (`/`)** e é o valor gravado em `resume_original.file_path`/`raw_text_path`:
  - `resumes/original/<resumeOriginalId>.<pdf|docx>`
  - `resumes/raw/<resumeOriginalId>.txt`
- Diretórios criados `0700`; arquivos `0600`; escrita atômica (`.tmp` no mesmo diretório + `rename`). Verificação explícita com `chmod`/`mode` em teste.
- O nome enviado no multipart nunca compõe caminho; apenas a extensão validada define `<ext>`. `fileName` do `ResumeOriginalDto` = basename canônico `<resumeOriginalId>.<ext>` (derivado de `path.posix.basename(file_path)`).
- **Contenção (`resolveStoredPath(rel, root)`):**
  1. `rel` deve ser string não vazia, sem `\0` e sem `\` (barra invertida rejeitada).
  2. Remover um único prefixo legado `storage/` (compatibilidade de leitura com linhas antigas); gravações novas nunca o usam.
  3. Rejeitar caminho absoluto (`rel.startsWith('/')`) e qualquer segmento `..` ou `.`.
  4. Resolver `resolved = path.resolve(root, relPosix)`; exigir `resolved !== root` e `resolved.startsWith(root + path.sep)`.
  5. Violação ⇒ `ConfigError` `CONFIG_INVALID` 500 `details:{reason:'STORAGE_PATH_INVALID'}` (sem expor caminho absoluto).
- **Legado:** linhas antigas com prefixo `storage/` continuam legíveis via passo 2; a migração 0002 remove o prefixo das linhas existentes (§3.1 PR-4) e o seed novo grava sem prefixo.
- **Cleanup:** em falha de validação/parse/DB após a gravação do arquivo, remove arquivos criados na requisição (best-effort, sem mascarar o erro original) e não persiste linha `resume_original`.

### 1.5 Privacidade, logging e injeção
- `apps/api` recebe `createApp({ db, authToken, storageDir?, logger?, clock?, idFactory?, eventIdFactory?, version? })`; todos opcionais exceto `db`/`authToken` (defaults de produção em `main.ts`; testes injetam `storageDir`/`logger`/`clock`/`idFactory`/`eventIdFactory`/`version`). `logger` default = `createLogger('api')` (PR-2); `storageDir` default = `resolveStorageRoot` (§1.4).
- **Proibido logar:** bytes/arquivo, texto extraído, `ParsedResume`/`rawExcerpt`/`raw_text`, contato (nome/email/telefone/links), nome original do arquivo, `parsed_data`, token/senha, header `Authorization`/`X-Api-Token`, cookies, query strings.
- **Permitido logar (metadados):** `requestId`, método, path sem query, status HTTP, duração, `resumeOriginalId`, `mimeType`, `sizeBytes`, `fileHash` (hex completo ou prefixo 12), `parserVersion`, códigos/`reason` de erro, `reviewRevision`.
- Mensagens/`details` de erro: nunca conteúdo integral ou parcial do CV, nunca mensagem crua de driver/exceção, nunca stack; apenas IDs, códigos, enums fixos, contagens, paths de campos zod e `issues` (sem valores). Em `RESUME_PARSE_FAILED`/`RESUME_EMPTY` nunca incluir texto/excerpt.
- Redaction do logger (pino): paths `req.headers.authorization`, `req.headers['x-api-token']`, `req.headers.cookie`, `*.token`, `*.rawExcerpt`, `*.parsedResume`, `*.parsedData`, `*.text` (quando em logs de erro). Testes usam sink em memória injetado (AC-20).

### 1.6 Constantes fixas da Fase 1 (`@autojob/shared/src/constants.ts`, aditivas)
| Constante | Valor | Uso |
|---|---|---|
| `MAX_RESUME_FILE_BYTES` | `5 * 1024 * 1024` (5.242.880) | limite fixo de upload (sem override) |
| `MAX_JSON_BODY_BYTES` | `1 * 1024 * 1024` (1.048.576) | limite de body JSON |
| `MAX_RESUME_PDF_PAGES` | `200` | passado a `extractPdfText({ maxPdfPages })` |
| `MAX_DOCX_ENTRIES` | `500` | proteção zip (DOCX) |
| `MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES` | `10 * 1024 * 1024` | proteção zip bomb (entrada) |
| `MAX_DOCX_TOTAL_UNCOMPRESSED_BYTES` | `50 * 1024 * 1024` | proteção zip bomb (total) |
| `MAX_DOCX_COMPRESSION_RATIO` | `100` | uncompressed/compressed máximo por entrada |
| `MAX_REVIEW_OPERATIONS` | `100` | operações por PATCH |
| `SSE_BUFFER_SIZE` | `500` | anel de eventos SSE |
| `RESUME_DRAFT_SCHEMA_VERSION` | `'1.0.0'` | versão do envelope `ResumeDraftData` em `parsed_data` |
| `ALLOWED_RESUME_MIME_TYPES` | `{ pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }` | validação MIME |
| `PROFILE_LINK_DOMAINS` | `['linkedin.com','github.com','gitlab.com','bitbucket.org','medium.com','dev.to','behance.net','stackoverflow.com','x.com','twitter.com']` | normalização de links bare (§3.4) |

## 2. Convenções HTTP

- Base `/api/v1`; respostas JSON `application/json; charset=utf-8`, exceto SSE (`text/event-stream; charset=utf-8`).
- Envelopes (SPEC-shared §3.1):
  - Sucesso: `{ "data": T }`; lista: `{ "data": T[], "meta": { page, pageSize, total } }`.
  - Erro: `{ "error": { code, message, details?, requestId } }`.
  - **Exceção única:** `GET /api/v1/health` com DB indisponível responde `503` com envelope de sucesso `{ "data": HealthDto }` (`status:'degraded'`), não com envelope de erro.
- `requestId`: gerado `req_<uuid v4>`; se `X-Request-Id` presente e casar `^[A-Za-z0-9_-]{1,64}$`, é usado; senão ignorado e gerado. Sempre ecoado em `X-Request-Id` e em `error.requestId`.
- **Cache:** middlewares globais de `/api/v1` definem `Cache-Control: no-store` e `Pragma: no-cache` em **toda** resposta (sucesso, erro, 401, health, 404, 413 etc.). Exceção: SSE define `Cache-Control: no-cache, no-transform` (sem `no-store`). Valores nunca sobrescritos por handlers.
- Bodies JSON: limite `MAX_JSON_BODY_BYTES`; exceder ⇒ HTTP **413** com `code:'VALIDATION_ERROR'`, `details:{ reason:'BODY_TOO_LARGE', maxBytes:1048576 }` (única exceção ao status 400 de `VALIDATION_ERROR`; registrado em SPEC-shared §6). JSON malformado ⇒ 400 `VALIDATION_ERROR` `details:{ reason:'INVALID_JSON' }`.
- Datas/horas: ISO-8601 UTC (`toISOString()`); IDs: UUID v4 string; campos opcionais ausentes são **omitidos** do JSON de resposta (nunca `null`).
- Paginação: `page` (int >=1 default 1), `pageSize` (int 1..100 default 20) via `PaginationQuerySchema` (strict); query desconhecida/inválida ⇒ 400 `VALIDATION_ERROR` `details.issues`.
- **Semântica de patch (`null` vs ausente vs `''`):**
  - chave ausente = campo inalterado;
  - `null` só é aceito em campos **opcionais**: string opcional `null` remove; data opcional `null` remove; enum opcional `null` remove; array opcional (`links`, `skillsMentioned`) `null` → `[]`;
  - string opcional `''` (ou só whitespace após N-5) equivale a `null` (remove); string obrigatória `''` após N-5 ⇒ `VALIDATION_ERROR`;
  - `fullName`/`email` no perfil são strings (nunca `null`); `''` permitido durante revisão (bloqueado no confirm);
  - dates (`PartialDate`) são valores atômicos: chave presente substitui o objeto completo (não há merge parcial de `year`/`month`/`day`/`precision`/`raw`);
  - campos server-owned (`id`, `refs`, `sourceRefs`, `origin`, `needsReview`, `decision`, `editedByUser`, `nameNormalized`, `languageNormalized`, `canonicalName`) nunca são aceitos em patch/add ⇒ chave desconhecida rejeitada pelo schema strict (`VALIDATION_ERROR`).
- **Precedência global de erros (matriz determinística):**
  1. `401 UNAUTHORIZED` (auth antes de qualquer validação);
  2. body JSON > limite (`413 VALIDATION_ERROR BODY_TOO_LARGE`) ou JSON malformado (`400`);
  3. rota/param/query/shape do body via zod (`400 VALIDATION_ERROR`);
  4. existência do recurso raiz (`404 NOT_FOUND`);
  5. estado/conflito de estado (`409`): `RESUME_ALREADY_CONFIRMED` / `RESUME_STATE_INVALID` / `REVIEW_REVISION_CONFLICT` / `RESUME_DUPLICATE`;
  6. operações de negócio (por operação, em ordem): item inexistente (`404`), validação semântica (`400`), `SUMMARY_EXISTS` (`409`);
  7. persistência (`409` unique mapeado; `500 CONFIG_INVALID`/`DB_ERROR`/`INTERNAL_ERROR`).
  - Exceções documentadas por endpoint: upload tem ordem própria (§4.4); confirm avalia status `confirmed` antes de revisão (§4.9).
- Validação zod com `safeParse`; falha ⇒ `VALIDATION_ERROR` 400 `details:{ issues: [{ path, code, message }] }` (sem valores de campo). Middleware de erro único: `AppError` → status/code/message/details/requestId; não-`AppError` → log `error` (sem body) + `INTERNAL_ERROR` 500 sem stack; Prisma `P2002` mapeado no serviço (`CONFLICT`); demais erros Prisma ⇒ `DbError` `DB_ERROR` 500 `retryable:true`.
- **Relógio/ID determinísticos:** `clock.now()` (default `new Date()`), `idFactory()` (default `randomUUID`) e `eventIdFactory()` (default ULID monotônico) injetáveis via `createApp` para testes; `parsedAt` = `clock.now().toISOString()` na importação.

## 3. Contratos, adições aditivas e pré-requisitos

### 3.1 Pré-requisitos de implementação (para delegação pelo ORCHESTRATOR)
| ID | Workspace | Entrega (aditiva) |
|---|---|---|
| **PR-1** | `packages/shared` | Contratos compartilhados: `resume.ts` (tipos + zod do CV), `links.ts` (normalização de links), `review.ts` (schemas/estado/operações/DTO de revisão), `SettingsInputSchema`/`SettingsInput` em `schemas.ts`, `HealthDto`/`HealthDtoSchema`, `ErrorCode.RESUME_FILE_TOO_LARGE` e descrição de `CONFIG_INVALID` em `errors.ts`, constantes §1.6 em `constants.ts`, exports no `index.ts`. Sem importar `@autojob/core` e sem dependências Node-only no barrel raiz (browser-safe). |
| **PR-2** | `packages/shared` | `logger.ts` com `createLogger(component, bindings?)` usando `pino` com redaction (§1.5); dependência `pino`; export via subpath **`@autojob/shared/logger`** (adicionar `"./logger"` em `package.json#exports`); **não** re-exportar no `index.ts` raiz (evita pino no bundle web). |
| **PR-3** | `packages/core` | `packages/core/src/resume/parser/types.ts` passa a re-exportar os tipos de `@autojob/shared` (`resume.ts`) em vez de declará-los; `parser/index.ts` e `resume/index.ts` mantêm exatamente os mesmos nomes/exports públicos (sem mudança de runtime/lógica). |
| **PR-4** | `packages/db` | Migration `0002_resume_review` (§3.7) + `schema.prisma` (`parsedData`, `reviewRevision`) + seed atualizado (DEFAULT_SETTINGS, `SourceRef[]` válido, paths POSIX sem `storage/`) + testes de drift seed/migração/defaults e contrato de `source_refs`; adicionar `@autojob/shared` como dependência do workspace para importar defaults. |
| **PR-5** | `apps/api` | Dependências `@autojob/shared`, `@autojob/core`, `@autojob/db` (ou `@prisma/client`), parser multipart (`multer` ou `busboy`) e `supertest` (dev); `createApp(deps)` injetável; `main.ts` com `listen(port, host)` e validação de env; rotas/serviços desta spec. |
| **PR-6** | `apps/web` | Scaffold React+TS+Vite+Tailwind e contrato T-0016 (`SPEC-ui-profile-resume` v1.1.0). |

Nenhuma alteração em `packages/shared`/`core` pode quebrar exports/builds atuais: `npm run build` e `npm test` em todos os workspaces são critério de aceite dos PRs.

### 3.2 Tipos movidos para `@autojob/shared` e localização dos schemas (M1)
Para permitir que API e UI consumam os contratos sem inverter camadas (`core` → `shared`), os **tipos type-only** hoje em `packages/core/src/resume/parser/types.ts` passam a viver em **`packages/shared/src/resume.ts`**, exportados pelo barrel `@autojob/shared`; `core` apenas re-exporta (PR-3). Lista completa:
`PartialDate`, `SourceRef`, `SpecParseWarningCode`, `ExtendedParseWarningCode`, `ParseWarningCode`, `ParseWarning`, `ParsedSkill`, `ParsedExperience`, `ParsedEducation`, `ParsedCertification`, `ParsedLanguage`, `ParsedProject`, `ParsedContactLink`, `ParsedContact`, `ResumeLanguage`, `ResumeMimeType`, `ParsedResumeSourceFile`, `ParsedResume`, `SkillDictionaryEntry`, `ParseResumeInput`, `ParseResumeOptions`.
- `PARSER_VERSION`/`RESUME_SCHEMA_VERSION` continuam constantes runtime em `@autojob/core` (parser); `ParsedResumeSchema` apenas valida `schemaVersion: string` (semver) e não duplica constantes.
- `packages/shared/src/resume.ts` também exporta zod:
  - `SourceRefSchema` (objeto strict: `resumeOriginalId` uuid, `section` enum `ResumeSection` (inclui `'other'`), `rawExcerpt` string 1..2000, `charStart?`/`charEnd?` int >=0, `confidence` enum `Confidence`; exige `charEnd >= charStart` quando ambos).
  - `PartialDateSchema` (forma armazenada: `year` int 1900..9999 validado estruturalmente, `month?` 1..12, `day?` 1..31, `precision` enum `DatePrecision`, `raw` string 1..100; regras de calendário/precision de §3.4; limite `year <= ano UTC atual + 1` é verificado no serviço com `clock`) e `PartialDateInputSchema` (`raw` opcional; normalizada por `normalizePartialDate`).
  - `ParseWarningSchema`, `ParsedSkillSchema`, `ParsedExperienceSchema`, `ParsedEducationSchema`, `ParsedCertificationSchema`, `ParsedLanguageSchema`, `ParsedProjectSchema`, `ParsedContactSchema`, `ParsedResumeSchema` — validam os campos obrigatórios/tipos e usam `.passthrough()` em objetos (forward-compat SPEC-core §10); `ParsedResumeSchema` exige os campos de topo de `ParsedResume` (`schemaVersion`, `parserVersion`, `sourceFile`, `parsedAt`, `language`, `contact`, arrays das 6 seções, `warnings`, `needsReview`, `stats`).
  - `normalizePartialDate(input: PartialDateInput): PartialDate` (§5.4) e `validatePartialDateCalendar(date): boolean`.
- `packages/shared/src/links.ts` exporta `tryNormalizeProfileLinkUrl(raw): string | null` e `normalizeProfileLinkUrl(raw): string` (§3.4).
- `packages/shared/src/review.ts` exporta todos os schemas/tipos de revisão (§3.3/§3.4).
- `packages/shared/src/types.ts` adiciona `HealthDto` e ajusta `SettingsDto = SettingsInput & { updatedAt: string }` (mesmo shape JSON atual). `packages/shared/src/schemas.ts` adiciona `HealthDtoSchema`, `SettingsInputSchema` e variantes de entrada (§3.4). `packages/shared/src/index.ts` exporta `resume`, `links`, `review` e os novos de `schemas`/`types` (nunca `logger`).

### 3.3 DTOs e estado de revisão (tipos em `packages/shared/src/review.ts`)
```ts
type ResumeReviewSection = 'summary' | 'skills' | 'experiences' | 'educations'
  | 'certifications' | 'languages' | 'projects';
type ReviewDecision = 'pending' | 'accepted' | 'rejected';
type ReviewOrigin = 'parsed' | 'user_provided';

/** Dados do item sem procedência/flags (procedência fica no ReviewItem). */
type ReviewItemData<T> = Omit<T, 'refs' | 'needsReview'>;
// nameNormalized/languageNormalized/canonicalName permanecem no data quando existirem,
// mas são server-owned (recalculados/rejeitados em patch/add — §3.4).

interface ReviewItem<T> {
  id: string;                       // uuid estável do item no rascunho
  data: ReviewItemData<T>;
  sourceRefs: SourceRef[];          // refs do parser; [] para user_provided
  origin: ReviewOrigin;
  editedByUser: boolean;
  needsReview: boolean;             // imutável após criação (indica necessidade de decisão)
  decision: ReviewDecision;
}

interface ReviewProfile {
  fullName: string;                 // '' se ausente no parse
  email: string;                    // '' se ausente no parse
  phone?: string;
  location?: string;
  headline?: string;
  authorizationStatus?: string;      // texto declarado pelo usuário (matching R-AUTH)
  links: { label?: string; url: string }[]; // URLs canônicas normalizadas (§3.4)
  editedByUser: boolean;
  needsReview: boolean;             // imutável após criação
  decision: 'pending' | 'accepted'; // perfil não é "rejeitado"
}

interface ResumeReviewState {
  profile: ReviewProfile;
  summary?: ReviewItem<{ text: string }>;
  skills: ReviewItem<ParsedSkill>[];
  experiences: ReviewItem<ParsedExperience>[];
  educations: ReviewItem<ParsedEducation>[];
  certifications: ReviewItem<ParsedCertification>[];
  languages: ReviewItem<ParsedLanguage>[];
  projects: ReviewItem<ParsedProject>[];
  warningsAcknowledged: boolean;
}

/** Conteúdo persistido em resume_original.parsed_data. */
interface ResumeDraftData {
  schemaVersion: string;            // RESUME_DRAFT_SCHEMA_VERSION ('1.0.0')
  parsedResume: ParsedResume;       // saída imutável do parser (auditoria/procedência)
  review: ResumeReviewState;        // estado editável da revisão
}

/** Resposta de POST /resumes, GET /resumes/:id e GET /resumes/current. */
interface ResumeReviewDto {
  resume: ResumeOriginalDto;        // DTO shared; fileName = basename canônico
  sizeBytes: number;
  parserVersion?: string;
  reviewRevision: number;           // coluna review_revision
  parsedResume?: ParsedResume;      // ausente apenas em linhas legadas sem parsed_data
  review?: ResumeReviewState;
  error?: { code: string; message: string }; // presente se status='failed'
}

interface HealthDto {
  status: 'ok' | 'degraded';
  version: string;                  // injetado; default versão de apps/api/package.json
  db: 'ok' | 'error';
  timestamp: string;                // ISO UTC
}
```
- Schemas zod exportados em `review.ts`: `ResumeReviewSectionSchema`, `ReviewDecisionSchema`, `ReviewOriginSchema`, `ReviewProfileSchema`, `ReviewProfilePatchSchema`, `ReviewItemSchema` (factory: `reviewItemSchema(dataSchema)`), `ResumeReviewStateSchema`, `ResumeDraftDataSchema`, `ResumeReviewPatchRequestSchema`, `ReviewOperationSchema`, `ConfirmResumeRequestSchema`, por seção: `Summary|Skill|Experience|Education|Certification|Language|Project` + sufixos `ItemDataSchema`, `ItemPatchSchema`, `ItemInputSchema` (§3.4). `ResumeDraftDataSchema` valida `schemaVersion` string semver, `parsedResume` via `ParsedResumeSchema` e `review` via `ResumeReviewStateSchema`.
- `HealthDtoSchema` em `schemas.ts`: `{ status: enum ['ok','degraded'], version: string, db: enum ['ok','error'], timestamp: string }` strict.

### 3.4 Regras e schemas de revisão
**Normalização de texto (N-5):** todo texto recebido em patch/add sofre trim, colapso de espaços e remoção de caracteres de controle por função determinística equivalente a N-5 no servidor (sem reescrever conteúdo interno). Comprimentos abaixo são medidos **após** N-5.

**Links de perfil (`links.ts` — decisão B7):**
1. `normalizeProfileLinkUrl(raw)`: aplica trim; se string vazia ⇒ inválido.
2. Se começa com `http://` ou `https://` (case-insensitive): validar com `new URL`; rejeitar credenciais (`username`/`password` presentes) e protocolos ≠ http/https; retornar `new URL(input).toString()` (host/scheme lowercase, porta padrão removida, path normalizado). Comprimento final <= 2048.
3. Caso contrário (bare, sem esquema): extrair host = segmento antes da primeira `/` (ou string inteira se não houver `/`), lowercase; remover `www.` inicial para checagem. Aceitar **somente** se `host === d` ou `host.endsWith('.' + d)` para algum `d` em `PROFILE_LINK_DOMAINS` (`linkedin.com`, `github.com`, `gitlab.com`, `bitbucket.org`, `medium.com`, `dev.to`, `behance.net`, `stackoverflow.com`, `x.com`, `twitter.com`). Se aceito: prefixar `https://` ao texto original (preservando caminho/query/hash) e reaplicar o passo 2; se rejeitado ⇒ inválido (`VALIDATION_ERROR`, path do link).
4. Qualquer outro input (outro esquema como `mailto:`, sem host, domínio bare não reconhecido) ⇒ inválido.
- `review.profile.links` armazena URLs canônicas (saída do passo 2); `parsedResume.contact.links` permanece **literal** e imutável (com `contact.refs`), nunca reescrito. Na inicialização do rascunho (§5.2), cada link do parser é normalizado; links que não normalizarem são omitidos de `review.profile.links` (permanecem no `parsedResume`).
- `ProfileLinkInputSchema` = `z.object({ label: z.string().trim().min(1).max(100).optional(), url: z.string().trim().min(1).max(2048).transform((v, ctx) => { const n = tryNormalizeProfileLinkUrl(v); if (n === null) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'URL de link inválida', path: [] }); return z.NEVER; } return n; }) }).strict()`.
- `ProfileLinkSchema` (estado armazenado) = mesmo objeto strict sem transform, `url` deve ser URL `http(s)` absoluta canônica.

**PartialDate (`resume.ts`):** estrutura `{ year, month?, day?, precision, raw }`.
- Regras: `year` inteiro 1900..(ano UTC atual + 1) — limite de ano verificado no serviço com `clock.now().getUTCFullYear() + 1` (violação ⇒ `VALIDATION_ERROR` path `year`); `precision='day'` ⇒ `month` e `day` presentes; `precision='month'` ⇒ `month` presente, `day` ausente; `precision='year'` ⇒ `month` e `day` ausentes; data calendário válida em UTC (`month`/`day` existem no ano, considerando bissexto).
- Entrada (`PartialDateInputSchema`): `raw` opcional. `normalizePartialDate` preenche `raw` ausente/vazio deterministicamente: `day` → `YYYY-MM-DD`; `month` → `YYYY-MM`; `year` → `YYYY` (zero-padded). `raw` fornecido é trim + 1..100. Estado armazenado usa `PartialDateSchema` (`raw` obrigatório).
- Em patch/add, a chave `startDate`/`endDate`/`issuedAt`/`expiresAt`/`summary` etc. é atômica: `null` remove; objeto substitui integralmente.

**Schemas por seção (`review.ts`):** campos editáveis (patch) e de entrada (add). `*ItemPatchSchema` são `.strict()` com todos os campos opcionais, **sem defaults**, exigindo ao menos 1 chave; `*ItemInputSchema` são `.strict()`, campos obrigatórios exigidos, opcionais com defaults indicados. Chaves server-owned (`id`, `refs`, `sourceRefs`, `origin`, `needsReview`, `decision`, `editedByUser`, `nameNormalized`, `languageNormalized`, `canonicalName`) não existem nos schemas ⇒ rejeitadas como `unrecognized_keys` (`VALIDATION_ERROR`). `null`/`''` seguem a semântica de §2.

| Seção | Obrigatórios | Opcionais (limites após N-5) | Regras/derivados |
|---|---|---|---|
| `summary` | `text` 1..4000 | — | `update-item` usa `SummaryItemPatchSchema` |
| `skills` | `name` 1..200 | `level?` enum `SkillLevel` (`null`/ausente remove) | servidor recalcula `nameNormalized = comparisonNormalize(name)`; `canonicalName` ausente na Fase 1 |
| `experiences` | `company` 1..300, `role` 1..300, `bullets: string[]` (add default `[]`) | `location?` 1..200, `startDate?`, `endDate?`, `isCurrent` bool (add default `false`), `skillsMentioned?: string[]` (add default `[]`) | `bullets`: max 100 itens, cada 1..2000 (trim); `skillsMentioned`: max 100, cada 1..200; `isCurrent=true` ⇒ `endDate` ausente (patch deve enviar `endDate:null` se necessário, senão 400); `startDate`+`endDate` ⇒ `endDate >= startDate` (instantes UTC §5.4); `isCurrent=false` sem `endDate` permitido |
| `educations` | `institution` 1..300 | `degree?` 1..200, `fieldOfStudy?` 1..200, `startDate?`, `endDate?` | `endDate >= startDate`; **sem `location`** (coluna reservada, §3.7/B4); chave `location` rejeitada |
| `certifications` | `name` 1..300 | `issuer?` 1..200, `issuedAt?`, `expiresAt?`, `credentialId?` 1..200 | `expiresAt >= issuedAt` |
| `languages` | `language` 1..100 | `proficiency?` enum `LanguageProficiency` | servidor recalcula `languageNormalized = comparisonNormalize(language)` |
| `projects` | `name` 1..300 | `description?` 1..2000, `url?` 1..2048 URL http/https absoluta (normalizada por `new URL`, sem credenciais), `startDate?`, `endDate?` (coerentes), `skillsMentioned?` (max 100, 1..200) | — |

**Perfil (`ReviewProfilePatchSchema`):** `.strict()`, sem defaults, ao menos 1 chave:
- `fullName?: string` 0..200 (trim; `''` permitido; `null` rejeitado);
- `email?: string` 0..254 (trim; `''` permitido; quando não vazio deve casar `^[^\s@]+@[^\s@]+\.[^\s@]+$`);
- `phone?: string|null` 1..50; `location?: string|null` 1..200; `headline?: string|null` 1..200; `authorizationStatus?: string|null` 1..200;
- `links?: ProfileLinkInputSchema[] | null` (array max 20; `null` → `[]`);
- `label` de link opcional 1..100.

**Operações e requests (`review.ts`):**
```ts
const ReviewOperationSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('update-profile'), patch: ReviewProfilePatchSchema }).strict(),
  z.object({ op: z.literal('decide-profile'), decision: z.literal('accepted') }).strict(),
  z.object({ op: z.literal('acknowledge-warnings') }).strict(),
  z.object({ op: z.literal('update-item'), section: ResumeReviewSectionSchema, itemId: z.string().uuid(), patch: z.record(z.unknown()) }).strict(),
  z.object({ op: z.literal('decide-item'), section: ResumeReviewSectionSchema, itemId: z.string().uuid(), decision: z.enum(['accepted','rejected']) }).strict(),
  z.object({ op: z.literal('add-item'), section: ResumeReviewSectionSchema, value: z.record(z.unknown()) }).strict(),
  z.object({ op: z.literal('remove-item'), section: ResumeReviewSectionSchema, itemId: z.string().uuid() }).strict(),
]);
// `update-item.patch` e `add-item.value` são validados pelo patch/input schema da seção
// antes de qualquer mutação (shape do lote validado primeiro; semântica por operação depois).
const ResumeReviewPatchRequestSchema = z.object({
  expectedRevision: z.number().int().min(0),
  operations: z.array(ReviewOperationSchema).min(1).max(MAX_REVIEW_OPERATIONS),
}).strict();
const ConfirmResumeRequestSchema = z.object({ expectedRevision: z.number().int().min(0) }).strict();
```
- Ordem de validação do PATCH: (a) shape do request/operations (400); (b) estado/revisão (§4.8); (c) para cada operação em ordem, validar `patch`/`value` com o schema da seção (400), localizar item (404), aplicar (409 `SUMMARY_EXISTS`); qualquer falha aborta o lote inteiro sem persistir.

**Settings (`packages/shared/src/schemas.ts`):**
- `SettingsInputSchema` **estrito, sem nenhum `.default()`**, todos os campos obrigatórios (body completo; campo ausente/extra ⇒ erro zod ⇒ 400):
  - `killSwitch: z.boolean()` (sem default);
  - `discovery: DiscoverySettingsInputSchema` strict `{ enabled: z.boolean(), intervalMinutes: z.number().int().min(5).max(1440) }`;
  - `matching: MatchingSettingsInputSchema` strict `{ weights: MatchingWeightsSchema, eligibleThreshold: z.number().int().min(0).max(100), reviewThreshold: z.number().int().min(0).max(100) }` com `superRefine(reviewThreshold <= eligibleThreshold)`;
  - `apply: ApplySettingsInputSchema` strict `{ mode: ApplicationModeSchema, dailyLimit: z.number().int().min(1).max(200), pausedQueues: z.array(QueueNameSchema) }`;
  - `tailoring: TailoringConfigInputSchema` strict `{ maxExperiences int 1..20, maxBulletsPerExperience int 1..20, maxSkillsListed int 1..100, includeProjects boolean, includeCertifications boolean, orderExperiencesBy enum ['recency','relevance'] }` (todos sem default).
  - `SettingsInput = z.infer<typeof SettingsInputSchema>`.
- `SettingsSchema` (existente, com defaults) permanece **apenas** para leitura/validação de valores persistidos e legado; não é usado no body de `PUT`.
- Fonte única de defaults: `DEFAULT_SETTINGS`, `DEFAULT_MATCHING_WEIGHTS`, `DEFAULT_TAILORING_CONFIG` em `schemas.ts` (valores atuais: `maxExperiences=4`, `maxBulletsPerExperience=4`, `maxSkillsListed=20`, `includeProjects=true`, `includeCertifications=true`, `orderExperiencesBy='relevance'`; pesos `required_skills=0.4`, `preferred_skills=0.1`, `experience_years=0.15`, `education=0.1`, `languages=0.1`, `location_workmode=0.1`, `certifications=0.05`; `discovery.intervalMinutes=60`; thresholds `70/50`; `apply.mode='approved'`, `dailyLimit=10`, `pausedQueues=[]`; `killSwitch=false`).

### 3.5 Mapa `settings` (DB ↔ `SettingsInput`) e leitura/escrita
| Chave DB (`settings.key`) | Campo `SettingsInput` | Tipo do `value` JSON | Default (`DEFAULT_SETTINGS`) |
|---|---|---|---|
| `kill_switch` | `killSwitch` | boolean | `false` |
| `discovery.enabled` | `discovery.enabled` | boolean | `true` |
| `discovery.interval_minutes` | `discovery.intervalMinutes` | int 5..1440 | `60` |
| `matching.weights` | `matching.weights` | objeto 7 pesos | `DEFAULT_MATCHING_WEIGHTS` |
| `matching.eligible_threshold` | `matching.eligibleThreshold` | int 0..100 | `70` |
| `matching.review_threshold` | `matching.reviewThreshold` | int 0..100 | `50` |
| `apply.mode` | `apply.mode` | `'manual'\|'approved'\|'auto'` | `'approved'` |
| `apply.daily_limit` | `apply.dailyLimit` | int 1..200 | `10` |
| `apply.paused_queues` | `apply.pausedQueues` | array `QueueName` | `[]` |
| `tailoring.config` | `tailoring` | objeto 6 campos | `DEFAULT_TAILORING_CONFIG` |

- Leitura (`GET`): chave ausente ⇒ default de `DEFAULT_SETTINGS`; chave presente é validada pelo schema específico (ex.: `MatchingWeightsSchema`, `DiscoverySettingsSchema`); linha presente inválida ⇒ `CONFIG_INVALID` 500 `{ invalidKeys: [key], issues }`. Chaves desconhecidas no DB são ignoradas. `updatedAt` = maior `updated_at` entre as 10 linhas canônicas existentes; se nenhuma existir, `clock.now().toISOString()` (sem escrever no DB).
- Escrita (`PUT`): body completo `SettingsInputSchema`; compara cada um dos 10 campos com o valor efetivo atual (deep equality determinística sobre JSON canônico com chaves ordenadas); persiste **somente** as chaves alteradas via upsert `{ value, updatedBy: 'user' }` na mesma transação. Chaves inalteradas não têm `updated_at`/`updated_by` tocados. Nenhuma mudança ⇒ 200 sem escrita/evento. Valores persistidos seguem os tipos da tabela acima.
- `updatedBy` DB usa `Actor` existente (`'system'` no seed, `'user'` no PUT; nunca `'api'`).

### 3.6 Versionamento do rascunho e de `ParsedResume` (decisão B6)
- `ResumeDraftData.schemaVersion` = `RESUME_DRAFT_SCHEMA_VERSION` (`'1.0.0'`), major suportado = `1`.
- `parseDraftData(raw, resumeOriginalId)` (API): valida `ResumeDraftDataSchema`. JSON malformado, shape inválido ou `ResumeDraftData.schemaVersion` com major ≠ 1 ⇒ `CONFIG_INVALID` **500** `details:{ reason:'DRAFT_INVALID' | 'DRAFT_SCHEMA_UNSUPPORTED', resumeOriginalId }` (sem incluir conteúdo). Se `parsedResume.schemaVersion` embutido tiver major ≠ 1 no rascunho **persistido**, também ⇒ `CONFIG_INVALID` 500 `{ reason:'DRAFT_SCHEMA_UNSUPPORTED', resumeOriginalId }`.
- `assertSupportedParsedResumeSchemaVersion(schemaVersion)` (contrato SPEC-core-resume §10): usada ao validar um valor `ParsedResume` em memória (ex.: contrato de saída do parser no upload e testes); `schemaVersion` fora do formato semver ou major ≠ 1 ⇒ `ResumeError` `VALIDATION_ERROR` **400** `details:{ schemaVersion, supportedMajor: 1 }`. O parser atual emite `1.1.0` (major 1), portanto o upload normal nunca dispara; teste unitário cobre `'2.0.0'`.
- Regra resumida: **estado persistido corrompido/incompatível ⇒ `CONFIG_INVALID` 500; valor `ParsedResume` validado como contrato ⇒ `VALIDATION_ERROR` 400** (SPEC-core-resume §10 emendada).

### 3.7 Migração aditiva `0002_resume_review` e seed (PR-4)
**Schema (aditivo em `resume_original`; espelhar em `schema.prisma`):**
| Coluna | Tipo | Null/default | Uso |
|---|---|---|---|
| `parsed_data` | `JsonB` / `Json?` (`@map("parsed_data")`) | nullable | `ResumeDraftData` (rascunho: `parsedResume` imutável + `review` editável) |
| `review_revision` | `Int` (`@map("review_revision")`) | `NOT NULL DEFAULT 0` | concorrência otimista (PATCH incrementa; confirm não incrementa) |

- CHECK manual na migration: `ck_resume_original_review_revision CHECK (review_revision >= 0)` (espelhar em comentário no `schema.prisma`).
- `education.location` permanece na tabela como **reservada/não usada na Fase 1** (B4): a confirmação não a grava (`location = NULL`) e o schema de revisão de `educations` não aceita `location`. Nenhuma alteração no parser é feita agora.
- **Normalização determinística de dados legados (SQL manual na 0002, idempotente):**
  1. **Paths:** `UPDATE resume_original SET file_path = regexp_replace(file_path, '^storage/', ''), raw_text_path = CASE WHEN raw_text_path IS NULL THEN NULL ELSE regexp_replace(raw_text_path, '^storage/', '') END WHERE file_path LIKE 'storage/%' OR raw_text_path LIKE 'storage/%';`
  2. **Settings de seed (`updated_by='system'`):** substituir `matching.weights` por `DEFAULT_MATCHING_WEIGHTS` e `tailoring.config` por `DEFAULT_TAILORING_CONFIG` (JSON literais exatos de §3.4) quando `value IS DISTINCT FROM` o default. Linhas `updated_by <> 'system'` não são tocadas.
  3. **`source_refs` inválidos de seed (M12):** em `skill`, `language`, `summary_variant` (e demais tabelas canônicas com `source_refs`), linhas cujo `source_refs` não seja `SourceRef[]` válido (não-array, elemento sem `resumeOriginalId`/`section`/`rawExcerpt`/`confidence`, ou com chave legada `evidence`) são reescritas deterministicamente: com `resume_original_id NOT NULL` ⇒ `[{ resumeOriginalId: resume_original_id, section: <seção canônica>, rawExcerpt: <campo literal primário>, confidence: 'high' }]` (seção `skills`/`language`/`summary`/`experience`/`education`/`certification`/`project`; campo primário `name`/`language`/`text`/`company`/`institution`/`name`/`name`); com `resume_original_id IS NULL` ⇒ `[]` e `edited_by_user = true`. Arrays já válidos são preservados.
- **Seed (`packages/db/prisma/seed.ts`):**
  - importa `DEFAULT_SETTINGS` de `@autojob/shared` e deriva os 10 valores das chaves §3.5; insere apenas chaves ausentes (`createMany({ skipDuplicates: true })` ou upsert com `update: {}`) com `updatedBy: 'system'` — nunca sobrescreve `updated_by='user'`.
  - `filePath = 'resumes/original/fixture-resume-original-0001.pdf'`; `rawTextPath = 'resumes/raw/fixture-resume-original-0001.txt'` (POSIX relativo ao root, sem `storage/`).
  - `sourceRefs` válidos usando `resumeOriginal.id` obtido no upsert: skill `[{ resumeOriginalId: resumeOriginal.id, section: 'skills', rawExcerpt: 'TypeScript', confidence: 'high' }]`; language `rawExcerpt: 'Inglês'`, `section: 'language'`; summary `rawExcerpt: 'Resumo fictício confirmado pelo usuário.'`, `section: 'summary'`.
  - `resume_original` do seed permanece sem `parsed_data` (legado tolerado: GET retorna `resume` sem `parsedResume`/`review`, `reviewRevision: 0`, status `confirmed`).
- **Testes de contrato/drift (PR-4):** (a) cada chave do seed e cada literal SQL da migration são deep-equal ao default correspondente de `@autojob/shared`; (b) `SourceRef[]` do seed valida em `SourceRefSchema`; (c) paths do seed passam em `resolveStoredPath` e não têm prefixo `storage/`; (d) migration aplicada em DB com seed legado corrige weights/tailoring/source_refs/paths e é idempotente.

## 4. Endpoints REST

Resumo (todas exigem token via header, exceto `GET /health`):

| Método | Path | Sucesso | Descrição |
|---|---|---|---|
| GET | `/api/v1/health` | 200 (503 degradado) | liveness + ping DB |
| GET | `/api/v1/settings` | 200 | settings efetivos |
| PUT | `/api/v1/settings` | 200 | substitui settings (transação) |
| POST | `/api/v1/resumes` | 201 | upload + parse síncrono |
| GET | `/api/v1/resumes` | 200 | lista paginada de versões |
| GET | `/api/v1/resumes/current` | 200 | versão mais recente + revisão |
| GET | `/api/v1/resumes/:id` | 200 | versão específica + revisão |
| PATCH | `/api/v1/resumes/:id/review` | 200 | aplica operações de revisão |
| POST | `/api/v1/resumes/:id/confirm` | 200 | confirma e materializa perfil |
| GET | `/api/v1/events` | 200 (stream) | SSE (auth por header) |

### 4.1 `GET /api/v1/health`
- Auth: **nenhuma**. Query desconhecida ⇒ 400 `VALIDATION_ERROR`; body é ignorado (GET sem corpo).
- Executa `SELECT 1` no Postgres com timeout de 1s (via `db.$queryRaw`/`Promise.race`), sem Redis na Fase 1.
- DB ok ⇒ `200` `{ "data": HealthDto }` com `status:'ok'`, `db:'ok'`, `version` (injetado; default versão de `apps/api/package.json`), `timestamp` ISO UTC.
- DB indisponível/timeout ⇒ `503` com **envelope de sucesso** `{ "data": { status:'degraded', version, db:'error', timestamp } }`; nenhuma mensagem do driver é exposta/logada (apenas `error.name`/`code`).
- Headers `Cache-Control: no-store`, `Pragma: no-cache`, `X-Request-Id`.
- `/healthz` pode permanecer como alias legado não-contratual (sem auth); clientes usam `/api/v1/health`.

### 4.2 `GET /api/v1/settings`
- Auth: header. Sem query/body (query desconhecida ⇒ 400).
- Monta `SettingsInput` a partir das 10 linhas §3.5 (ausente ⇒ `DEFAULT_SETTINGS`; presente ⇒ validada pelo schema da chave). Linha inválida ⇒ `CONFIG_INVALID` 500 `details:{ invalidKeys:[key], issues }` (sem fallback silencioso).
- `200` `{ "data": SettingsDto }` = `{ ...SettingsInput, updatedAt }` (`updatedAt` conforme §3.5). Erros: 400 (query), 401, 500 (`CONFIG_INVALID`, `DB_ERROR`, `INTERNAL_ERROR`).

### 4.3 `PUT /api/v1/settings`
- Auth: header. Body JSON: `SettingsInput` **completo** validado por `SettingsInputSchema` (sem defaults; ausente/extra/valor inválido ⇒ `400 VALIDATION_ERROR details.issues`; JSON >1 MiB/JSON malformado conforme §2).
- Transação única: compara com settings efetivos (leitura §4.2); para cada chave alterada faz upsert `{ value, updatedBy:'user' }` (valores §3.5); se nenhuma mudou ⇒ `200` sem escrita/evento. `updatedAt` retornado = maior `updated_at` das 10 linhas após commit (ou `clock.now()` se nenhuma linha existir).
- Pós-commit: publica SSE `settings.updated` com `payload:{ keys }` (`keys` = chaves DB alteradas em ordem alfabética ascendente); se `killSwitch` mudou, publica em seguida `system.kill_switch` com `payload:{ enabled, by:'user' }`. Falha ao publicar SSE não falha o PUT (log `warn` sem dados sensíveis).
- `200` `{ "data": SettingsDto }`. Last-write-wins (single-user; sem ETag). `apply.pausedQueues` é apenas persistido (sem efeito em filas na Fase 1).
- Erros: 400 (`VALIDATION_ERROR`), 401, 413 (`VALIDATION_ERROR` `BODY_TOO_LARGE`), 500 (`DB_ERROR`, `INTERNAL_ERROR`).

### 4.4 `POST /api/v1/resumes` (upload + parse síncrono)
- Auth: header. `Content-Type: multipart/form-data; boundary=...`; ausente/outro ⇒ `400 VALIDATION_ERROR details:{reason:'INVALID_CONTENT_TYPE'}`.
- Multipart em memória (`multer.memoryStorage`/equivalente): campo único `file`; limite de arquivo `MAX_RESUME_FILE_BYTES`; 1 arquivo; nenhum campo extra. Erros de parsing multipart:
  - excedeu tamanho ⇒ `413 RESUME_FILE_TOO_LARGE details:{ maxBytes:5242880 }`;
  - campo não-`file`, campo de texto ou >1 arquivo ⇒ `400 VALIDATION_ERROR details:{reason:'UNEXPECTED_FIELD'|'FILE_COUNT'}`;
  - arquivo ausente ⇒ `400 VALIDATION_ERROR details:{reason:'FILE_REQUIRED'}`;
  - 0 bytes ⇒ `400 VALIDATION_ERROR details:{reason:'EMPTY_FILE'}`.
- Validação de formato (nesta ordem; qualquer falha ⇒ `415 RESUME_UNSUPPORTED_FORMAT` com `details:{reason}` e nenhum arquivo/linha persistido):
  1. `EXTENSION`: extensão do `originalname` (case-insensitive) ∈ `{.pdf,.docx}`.
  2. `MIME`: `mimetype` da parte = `ALLOWED_RESUME_MIME_TYPES[ext]` (comparação exata); divergente/ausente ⇒ falha. (`application/octet-stream` é rejeitado.)
  3. `MAGIC_BYTES`: conteúdo coerente: PDF começa com `%PDF-` (5 bytes); DOCX é ZIP (`PK\x03\x04`), central directory válido e contém `word/document.xml`. O `originalname` é usado apenas para extensão; nunca é persistido nem logado.
- **Guarda DOCX (proteção zip bomb, antes de `extractDocxText`):** inspecionar apenas o diretório central do ZIP (sem descompactar): rejeitar se entradas > `MAX_DOCX_ENTRIES` (500), tamanho descompactado por entrada > `MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES` (10 MiB), soma dos tamanhos descompactados > `MAX_DOCX_TOTAL_UNCOMPRESSED_BYTES` (50 MiB), `compressedSize=0` com `uncompressedSize>0`, razão `uncompressedSize > compressedSize * MAX_DOCX_COMPRESSION_RATIO` (100), ou ZIP64. Violação ⇒ `422 RESUME_PARSE_FAILED details:{reason:'DOCX_LIMIT_EXCEEDED'}`. ZIP inválido/sem `word/document.xml` já foi rejeitado em `MAGIC_BYTES` (415).
- **Duplicidade:** calcula `hash = sha256(buffer)` hex (64 chars); `resume_original.findUnique({ where:{ fileHash: hash } })` existente ⇒ `409 CONFLICT details:{ reason:'RESUME_DUPLICATE', existingResumeOriginalId: existing.id }` (nada gravado). Checagem ocorre após validação de formato e antes de extrair/gravar.
- **Pipeline de extração/parse (síncrono, em memória; `resumeId = idFactory()`):**
  1. Extrair texto: PDF via `extractPdfText(buffer, { maxPdfPages: MAX_RESUME_PDF_PAGES })` (guarda `pageCount`); DOCX via guarda acima + `extractDocxText(buffer)`.
  2. Mapear falha de extração (nunca expor mensagem/cause): PDF senha/criptografia ⇒ `422 RESUME_PARSE_FAILED {reason:'PDF_ENCRYPTED'}`; limite de páginas (>200) ⇒ `{reason:'PDF_TOO_MANY_PAGES'}`; PDF inválido ⇒ `{reason:'PDF_INVALID'}`; DOCX corrompido/leitura falhou ⇒ `{reason:'DOCX_INVALID'}`; outra falha de extração ⇒ `{reason:'EXTRACTION_FAILED'}`.
  3. Texto extraído vazio (após N-5) ⇒ `422 RESUME_EMPTY {reason:'NO_TEXT'}`.
  4. `rawText = normalizeExtractedText(extracted.text)`; `parsed = parseResume({ text: rawText, sourceFile: { path: 'resumes/original/<resumeId>.<ext>', hash, mimeType, sizeBytes: buffer.byteLength }, resumeOriginalId: resumeId, ...(pageCount !== undefined ? { pageCount } : {}) }, { normalizeInput: false })` — **sem** `skillDictionary` (taxonomia fora da Fase 1; `canonicalName`/`skillsMentioned` vazios). Validação de contrato: `assertSupportedParsedResumeSchemaVersion(parsed.schemaVersion)` (major ≠ 1 ⇒ `400 VALIDATION_ERROR`); `ParsedResumeSchema.safeParse(parsed)` falhando ⇒ `500 INTERNAL_ERROR` (log sem conteúdo). Falha do parser ⇒ `422 RESUME_PARSE_FAILED {reason:'PARSER_FAILED'}` (salvo `RESUME_EMPTY` já mapeado).
  5. Em falha de extração/parse (passos 1–4): **nenhum arquivo é gravado e nenhuma linha é criada**; publicar SSE `resume.parse_failed` `{ code: 'RESUME_PARSE_FAILED'|'RESUME_EMPTY' }` (actor `user`, refs `{}`); responder o erro correspondente.
  6. Construir `ResumeDraftData` inicial (§5.2) com `schemaVersion: RESUME_DRAFT_SCHEMA_VERSION`, `parsedResume: parsed`, `review`.
  7. Gravar arquivos (atômico, dirs `0700`, arquivos `0600`): `resumes/original/<resumeId>.<ext>` (buffer) e `resumes/raw/<resumeId>.txt` (`rawText` UTF-8).
  8. Inserir `resume_original`: `{ id: resumeId, profileId, filePath: 'resumes/original/<resumeId>.<ext>', fileHash: hash, mimeType, sizeBytes, parserVersion: parsed.parserVersion, parsedAt: new Date(parsed.parsedAt), rawTextPath: 'resumes/raw/<resumeId>.txt', status: parsed.needsReview ? 'needs_review' : 'parsed', warnings: parsed.warnings, error: null, parsedData: draft, reviewRevision: 0 }`.
     - Conflito de unicidade concorrente (`P2002` em `file_hash`): remover os dois arquivos desta requisição, consultar a linha existente e responder `409 CONFLICT { reason:'RESUME_DUPLICATE', existingResumeOriginalId }`.
     - Outra falha de DB: remover arquivos (best-effort) e responder `DB_ERROR` 500.
  9. Pós-commit: publicar SSE `resume.imported` `{ fileName: '<resumeId>.<ext>', status }` (actor `user`, refs `{ resumeOriginalId: resumeId }`, payload `{ fileName, status }`).
- Sucesso: `201 Created`, header `Location: /api/v1/resumes/<resumeId>`, body `{ "data": ResumeReviewDto }` (`reviewRevision: 0`, `parsedResume` completo com `warnings`, `needsReview`, `sourceFile.path` relativo `resumes/original/<id>.<ext>` e `sourceFile.hash` = sha256; `review` inicial §5.2).
- Erros possíveis: 400 (`VALIDATION_ERROR`), 401, 409 (`RESUME_DUPLICATE`), 413 (`RESUME_FILE_TOO_LARGE`, `VALIDATION_ERROR` body), 415 (`RESUME_UNSUPPORTED_FORMAT`), 422 (`RESUME_PARSE_FAILED`, `RESUME_EMPTY`), 500 (`DB_ERROR`, `INTERNAL_ERROR`, `CONFIG_INVALID`).

### 4.5 `GET /api/v1/resumes` (lista de versões)
- Auth: header. Query: `PaginationQuerySchema` strict (`page`, `pageSize`); query extra/inválida ⇒ 400 `VALIDATION_ERROR`.
- Filtra pelo perfil único (`resolveSingleProfile`); ordenação `created_at DESC, id DESC`; `total` = count; `findMany` com `skip=(page-1)*pageSize`, `take=pageSize`.
- `200` `{ "data": ResumeOriginalDto[], "meta": { page, pageSize, total } }`:
  - `fileName` = `path.posix.basename(filePath)` (linhas legadas com `storage/` geram o mesmo basename);
  - `warningsCount` = `Array.isArray(warnings) ? warnings.length : 0`;
  - `parsedAt` omitido se null; nunca inclui `parsed_data`/texto/revisão.
- Erros: 400, 401, 500 (`DB_ERROR`, `INTERNAL_ERROR`).

### 4.6 `GET /api/v1/resumes/current`
- Auth: header. Sem query.
- "Atual" = `resume_original` mais recente do perfil único (`created_at DESC, id DESC`), qualquer status.
- Nenhum currículo ⇒ `404 NOT_FOUND details:{ reason:'NO_RESUME' }`.
- `200` `{ "data": ResumeReviewDto }` montado por `toResumeReviewDto(row)`:
  - `parsedData` null (linha legada/seed) ⇒ `parsedResume` e `review` omitidos; `reviewRevision` = `review_revision` (0 no legado);
  - `parsedData` presente ⇒ `parseDraftData` (§3.6; corrupção/major desconhecido ⇒ `CONFIG_INVALID` 500);
  - `error` incluído somente se `row.error` objeto `{ code, message }` (status `failed`); `parserVersion`/`parsedAt` omitidos se null.
- Erros: 401, 404, 500 (`DB_ERROR`, `CONFIG_INVALID`, `INTERNAL_ERROR`).

### 4.7 `GET /api/v1/resumes/:id`
- Auth: header. `:id` validado por `UuidSchema`; inválido ⇒ `400 VALIDATION_ERROR` sem consultar DB.
- Não encontrado (ou de outro perfil) ⇒ `404 NOT_FOUND details:{ reason:'RESUME_NOT_FOUND', id }`.
- `200` `{ "data": ResumeReviewDto }` idêntico a §4.6. Erros: 400, 401, 404, 500 (`DB_ERROR`, `CONFIG_INVALID`, `INTERNAL_ERROR`).

### 4.8 `PATCH /api/v1/resumes/:id/review`
- Auth: header. `:id` UUID; body `ResumeReviewPatchRequestSchema` (strict; `expectedRevision` int ≥0; `operations` 1..100). JSON >1 MiB ⇒ 413 `VALIDATION_ERROR BODY_TOO_LARGE`; JSON malformado ⇒ 400 `INVALID_JSON`.
- Ordem de verificação:
  1. UUID do parâmetro e shape do body ⇒ 400 `VALIDATION_ERROR` (`details.issues` com path iniciando em `operations[i]` ou campo do body).
  2. Linha inexistente/de outro perfil ⇒ 404 `NOT_FOUND` `{reason:'RESUME_NOT_FOUND', id}`.
  3. `status='confirmed'` ⇒ 409 `CONFLICT` `{reason:'RESUME_ALREADY_CONFIRMED'}`; `status` ∉ `{parsed, needs_review}` ⇒ 409 `RESUME_STATE_INVALID` `{status}`; `parsed_data` null ⇒ 409 `RESUME_STATE_INVALID` `{status, reason:'DRAFT_MISSING'}`.
  4. `row.review_revision !== expectedRevision` ⇒ 409 `CONFLICT` `{reason:'REVIEW_REVISION_CONFLICT', currentRevision}`.
  5. `parseDraftData` ⇒ `CONFIG_INVALID` 500 se corrompido/incompatível (§3.6).
  6. Aplica as operações em ordem sobre cópia profunda do `review` (§4.8.1). Qualquer erro aborta o lote inteiro; nada persiste e `review_revision` não muda.
- Persistência (atômica):
  ```
  updateMany({
    where: { id, reviewRevision: expectedRevision, status: { in: ['parsed','needs_review'] } },
    data: { parsedData: draftAtualizado, reviewRevision: expectedRevision + 1 }
  })
  ```
  Se `count === 0`: reler a linha; `status==='confirmed'` ⇒ 409 `RESUME_ALREADY_CONFIRMED`; senão ⇒ 409 `REVIEW_REVISION_CONFLICT { currentRevision }`.
- Resposta `200` `{ "data": ResumeReviewDto }` com `reviewRevision = expectedRevision + 1` (cliente substitui o estado local). PATCH **não** altera `status` (`parsed`/`needs_review` permanecem) e **não** emite eventos SSE (não há tipo de evento de revisão na Fase 1).
- `parsedResume` é imutável (nunca sofre patch); `needsReview` de perfil e itens é imutável após a criação.

#### 4.8.1 Semântica das operações
Todas as validações de schema usam o schema strict da seção (§3.4); erros ⇒ `VALIDATION_ERROR` 400 com `details.issues` (paths relativos à operação, ex.: `operations[2].patch.url`). Operações são aplicadas sequencialmente na ordem recebida.
| `op` | Contrato |
|---|---|
| `update-profile` | `patch` validado por `ReviewProfilePatchSchema` (≥1 chave). Aplica campos presentes: `fullName`/`email` trim (`''` permitido; email não vazio precisa casar regex); opcionais `null`/`''` removem; `links: null` ⇒ `[]`; array de links ≤20, cada URL normalizada por `normalizeProfileLinkUrl` (inválida ⇒ 400). `decision` e `needsReview` não mudam. Se o perfil efetivo mudou (comparação profunda antes/depois) ⇒ `editedByUser=true`. |
| `decide-profile` | `{ op:'decide-profile', decision:'accepted' }`; define `profile.decision='accepted'` (idempotente). |
| `acknowledge-warnings` | Define `warningsAcknowledged=true` (idempotente; permitido mesmo sem warnings). |
| `update-item` | `section` + `itemId`; item inexistente ⇒ 404 `NOT_FOUND` `{reason:'REVIEW_ITEM_NOT_FOUND', section, itemId}`. `patch` validado pelo `*ItemPatchSchema` da seção (≥1 chave). Aplica merge com semântica de `null`/`''` (§2); datas substituem o objeto inteiro; valida o item resultante contra `*ItemDataSchema` (regras §3.4, inclusive `isCurrent`/datas) ⇒ inválido 400. Recalcula derivados (`nameNormalized`/`languageNormalized` via `comparisonNormalize` de `@autojob/core`). Se `data` mudou ⇒ `editedByUser=true`. Preserva `id`, `sourceRefs`, `origin`, `needsReview`, `decision`. Para `summary`: `SummaryItemPatchSchema` (`text`); resultado deve ter `text` não vazio. |
| `decide-item` | `section` + `itemId`; item inexistente ⇒ 404 `REVIEW_ITEM_NOT_FOUND`; define `decision` (`accepted`/`rejected`), idempotente; permitido em qualquer item existente (inclusive `summary`). |
| `add-item` | `section='summary'`: se `review.summary` existe ⇒ 409 `CONFLICT` `{reason:'SUMMARY_EXISTS', itemId}`; senão valida `SummaryItemInputSchema` e cria `summary`. Demais seções: valida `*ItemInputSchema` (obrigatórios presentes; opcionais ausentes recebem defaults da §3.4; `null` rejeitado em campos obrigatórios; opcionais `null`/`''` ⇒ ausentes/`[]`), recalcula derivados e **acrescenta ao final** do array. Item criado: `{ id: idFactory(), data, sourceRefs: [], origin:'user_provided', editedByUser:true, needsReview:false, decision:'accepted' }`. |
| `remove-item` | `section` + `itemId`; inexistente ⇒ 404 `REVIEW_ITEM_NOT_FOUND`; remove o item (`summary` ⇒ `review.summary` ausente; array ⇒ splice). Não exige decisão prévia. |

### 4.9 `POST /api/v1/resumes/:id/confirm`
- Auth: header. `:id` UUID; body `ConfirmResumeRequestSchema` strict `{ expectedRevision: int ≥ 0 }`.
- Ordem de verificação (determinística):
  1. UUID/body ⇒ 400 `VALIDATION_ERROR`.
  2. Linha inexistente ⇒ 404 `NOT_FOUND` `{reason:'RESUME_NOT_FOUND', id}`.
  3. **Se `status='confirmed'`:** `review_revision === expectedRevision` ⇒ **200 idempotente** `{ "data": ResumeReviewDto }` sem escritas/eventos (retry do confirm bem-sucedido); `review_revision !== expectedRevision` ⇒ 409 `CONFLICT` `{reason:'REVIEW_REVISION_CONFLICT', currentRevision}`.
  4. `status` ∉ `{parsed, needs_review}` ⇒ 409 `RESUME_STATE_INVALID` `{status}`; `parsed_data` null ⇒ 409 `RESUME_STATE_INVALID` `{status, reason:'DRAFT_MISSING'}`.
  5. `review_revision !== expectedRevision` ⇒ 409 `CONFLICT` `{reason:'REVIEW_REVISION_CONFLICT', currentRevision}`.
  6. `parseDraftData` ⇒ `CONFIG_INVALID` 500 se corrompido/incompatível.
  7. **Completude** — se houver qualquer pendência ⇒ 409 `CONFLICT` `{ reason:'REVIEW_INCOMPLETE', ... }` com apenas os blocos aplicáveis:
     - `profilePending: true` se `review.profile.decision === 'pending'`;
     - `pendingItems: [{ section, itemId }]` para todo item com `decision === 'pending'` (ordem: seções summary, skills, experiences, educations, certifications, languages, projects; ordem do array; summary usa `{section:'summary', itemId}`);
     - `warningsUnacknowledged: true` se `parsedResume.warnings.length > 0 && !review.warningsAcknowledged`;
     - `issues: [{ path, code, message }]` da validação final de campos (sem valores de CV): perfil — `fullName` não vazio, `email` formato válido (regex §3.4), links válidos; itens com `decision='accepted'` — revalidação por `*ItemDataSchema` (obrigatórios, datas coerentes, `isCurrent`/`endDate`, URLs, limites) e derivados presentes (`nameNormalized`/`languageNormalized` recalculados se necessário apenas na leitura; divergência não bloqueia). Paths ex.: `profile.email`, `skills[2].name`.
  8. **Duplicatas canônicas:** entre itens `accepted`, duplicatas após `comparisonNormalize` em `skills` (`nameNormalized`) e `languages` (`languageNormalized`) ⇒ 409 `CONFLICT` `{ reason:'DUPLICATE_CANONICAL_ITEM', section, normalized, itemIds }` (primeira duplicata na ordem: seção `skills` antes de `languages`; itens na ordem do array; `itemIds` na ordem do array). Certificações/experiências/formações/projetos não têm dedupe obrigatório na Fase 1 (sem unique no DB; todos os aceitos são inseridos).
  9. **Email do perfil:** `resolveSingleProfile`; se outro `profile` já usa o `email` (findFirst `email = profile.email AND id <> profile.id`) ⇒ 409 `CONFLICT` `{ reason:'PROFILE_EMAIL_CONFLICT', conflictingProfileId }`.
  10. **Transação interativa (rollback total em erro):**
      - `updateMany` guardado primeiro: `where: { id, reviewRevision: expectedRevision, status: { in:['parsed','needs_review'] } }`, `data: { status:'confirmed' }`. **`review_revision` NÃO é incrementado** e `parsed_data` permanece o rascunho já persistido. Se `count === 0`: reler; `status==='confirmed' && reviewRevision===expectedRevision` ⇒ retornar 200 DTO atual (corrida idempotente); senão ⇒ 409 `REVIEW_REVISION_CONFLICT { currentRevision }`.
      - `profile` (resolveSingleProfile dentro da tx): atualiza `fullName`, `email`, `phone` (null se ausente), `location`, `headline`, `authorizationStatus`, `links` (array JSON normalizado; `[]` se vazio), `summaryText` (texto do summary aceito ou `null`). `P2002` em `profile.email` ⇒ rollback + 409 `PROFILE_EMAIL_CONFLICT { conflictingProfileId }` (buscar id conflitante).
      - **Substitui** o conjunto canônico anterior do perfil: `deleteMany` em `skill`, `experience`, `education`, `project`, `certification`, `language`, `summaryVariant` com `profileId`.
      - Insere os itens `accepted` (rejeitados/removidos/ausentes não são inseridos), na ordem: `skill`, `experience`, `education`, `certification`, `language`, `project`, e `summaryVariant` se houver summary aceito:
        - procedência: `origin='parsed'` ⇒ `resumeOriginalId = resumeId`, `sourceRefs = item.sourceRefs`, `editedByUser = item.editedByUser`; `origin='user_provided'` ⇒ `resumeOriginalId = NULL`, `sourceRefs = []`, `editedByUser = true`;
        - `skill`: `name`, `nameNormalized = comparisonNormalize(name)`, `canonicalName ?? null`, `level ?? null`;
        - `language`: `language`, `languageNormalized = comparisonNormalize(language)`, `proficiency ?? null`;
        - `experience`: `company`, `role`, `location ?? null`, `startDate`/`endDate` (DateTime UTC §5.4), `startPrecision`/`endPrecision` (precision da data ou null), `isCurrent`, `bullets` (string[]), `skillsMentioned ?? []`;
        - `education`: `institution`, `degree ?? null`, `fieldOfStudy ?? null`, `startDate`/`endDate` (UTC); **`location` NÃO é gravado** (coluna reservada; permanece NULL — B4);
        - `certification`: `name`, `issuer ?? null`, `issuedAt`/`expiresAt` (UTC), `credentialId ?? null`;
        - `project`: `name`, `description ?? null`, `url ?? null`, `startDate`/`endDate` (UTC), `skillsMentioned ?? []`;
        - `summary`: cria `summaryVariant { profileId, resumeOriginalId (parsed ? resumeId : null), text, isPrimary:true, editedByUser, sourceRefs }`; `profile.summaryText = text`.
  11. Commit ⇒ `200` `{ "data": ResumeReviewDto }` com `status:'confirmed'`, `reviewRevision` inalterado (= `expectedRevision`), `parsedResume`/`review` atuais. **Nenhum evento SSE** é emitido no confirm (não há tipo de evento correspondente na Fase 1).
- Idempotência: ver passo 3 (mesmo `expectedRevision` ⇒ 200 no-op; revisão diferente ⇒ 409). Confirm não altera revisão; PATCH posterior em confirmado sempre ⇒ 409 `RESUME_ALREADY_CONFIRMED`.
- Erros: 400, 401, 404, 409 (`REVIEW_REVISION_CONFLICT`, `RESUME_STATE_INVALID`, `REVIEW_INCOMPLETE`, `DUPLICATE_CANONICAL_ITEM`, `PROFILE_EMAIL_CONFLICT`), 500 (`DB_ERROR`, `CONFIG_INVALID`, `INTERNAL_ERROR`).

### 4.10 `GET /api/v1/events` (SSE mínimo da Fase 1)
- **Auth:** header obrigatório (`Authorization: Bearer` ou `X-Api-Token`); `?token` é ignorado e não autentica (sem header válido ⇒ 401 antes de abrir o stream). Token/query nunca logados.
- **Query:** apenas `since` opcional; query desconhecida ⇒ 400 `VALIDATION_ERROR`. `since` deve casar ULID `^[0-9A-HJKMNP-TV-Z]{26}$`; inválido ⇒ 400 `VALIDATION_ERROR` `{reason:'INVALID_SINCE'}`. `Last-Event-ID` (header) com ULID válido tem precedência sobre `since`; `Last-Event-ID` malformado é ignorado (fallback para `since`).
- **Resposta:** status 200; headers:
  - `Content-Type: text/event-stream; charset=utf-8`
  - `Cache-Control: no-cache, no-transform` (exceção ao `no-store` global)
  - `Connection: keep-alive`, `X-Accel-Buffering: no`, `X-Request-Id`.
- **Wire format** (uma linha por campo, terminador `\n\n`; `data` é JSON em linha única sem `\n`):
  ```
  id: <event.id>
  event: <event.type>
  data: <ActivityEvent JSON>
  <linha vazia>
  ```
- **Replay:** buffer em memória (anel de `SSE_BUFFER_SIZE=500` eventos, ordem de emissão). Com `since`/`Last-Event-ID` válido, ao conectar envia os eventos do buffer com `id > since` (comparação lexicográfica ULID) em ordem; se `since` for anterior ao mais antigo do buffer, envia o buffer inteiro; se não houver `since`, **não** envia snapshot (cliente reconcilia via REST). Sem histórico durável; entrega at-least-once/melhor-esforço.
- **Heartbeat:** comentário `: ping\n\n` a cada 15s (timer limpo no fechamento da conexão; `unref()`); streams encerrados no shutdown gracioso do servidor.
- **IDs:** `ActivityEvent.id` = ULID monotônico gerado pelo hub (`eventIdFactory` injetável em testes; nunca reutiliza id). `occurredAt = clock.now().toISOString()`.
- **Eventos emitidos na Fase 1** (todos com `actor` de `Actor` existente; **nunca `'api'`**): regra de ator — eventos disparados por requisição autenticada do usuário usam `actor:'user'`; eventos internos sem requisição usam `actor:'system'` (nenhum na Fase 1; futuros workers podem usar `worker`/`automation`). Todos os 4 eventos abaixo usam `actor:'user'`.
  | type | actor | refs | payload | quando |
  |---|---|---|---|---|
  | `resume.imported` | `user` | `{ resumeOriginalId }` | `{ fileName, status }` | após `POST /resumes` persistir (status `parsed`/`needs_review`) |
  | `resume.parse_failed` | `user` | `{}` | `{ code }` (`RESUME_PARSE_FAILED`/`RESUME_EMPTY`) | após falha de extração/parse no upload; nenhuma linha/arquivo persistido |
  | `settings.updated` | `user` | `{}` | `{ keys: string[] }` (chaves DB alteradas, ordem alfabética) | após `PUT /settings` com mudanças |
  | `system.kill_switch` | `user` | `{}` | `{ enabled: boolean, by: 'user' }` | após `PUT /settings` quando `killSwitch` muda (publicado depois de `settings.updated`) |
- Eventos nunca contêm conteúdo de CV, contato, `rawExcerpt`, `parsed_data` ou tokens. Falha de publicação SSE é logada (`warn`, sem dados sensíveis) e nunca falha a requisição REST. Sem outros eventos na Fase 1 (sem `*` de task/job/application); UI da Fase 1 não consome SSE.

## 5. Regras de negócio, validação e integridade

### 5.1 Máquina de estados de `resume_original.status` (Fase 1)
```
upload válido + parse
   ├─ parsed.needsReview=false ⇒ 'parsed'
   └─ parsed.needsReview=true  ⇒ 'needs_review'
'parsed' | 'needs_review' --confirm (completo)--> 'confirmed'   (review_revision inalterado)
'confirmed' --confirm (mesma revision)--> 'confirmed' (200 no-op idempotente)
falha de upload/parse ⇒ nenhuma linha/arquivo persistido
'parsing' e 'failed' permanecem no enum para fases futuras/legado; GET tolera.
```
- PATCH review permitido apenas em `parsed`/`needs_review` com `parsed_data` presente; confirm permitido em `parsed`/`needs_review` (e `confirmed` no caminho idempotente). Demais transições ⇒ `409 CONFLICT { reason:'RESUME_STATE_INVALID', status, reason? }`.

### 5.2 Inicialização do rascunho no upload
Dado `parsed: ParsedResume` (imutável no rascunho):
- **Perfil (`review.profile`):**
  - `fullName = N-5(parsed.contact.fullName ?? '')`; `email = N-5(parsed.contact.email ?? '')`; `phone = parsed.contact.phone` (N-5, ausente se vazio); `location = parsed.contact.location`; `headline` ausente; `authorizationStatus` ausente; `editedByUser=false`;
  - `links`: para cada item de `parsed.contact.links` (literal preservado em `parsedResume`), normalizar por `normalizeProfileLinkUrl`; incluir `{ label?, url }` somente se normalizar (links não normalizáveis são omitidos — `parsedResume.contact.links` permanece fonte literal auditável);
  - `contactWarnings = parsed.warnings.some(w => w.section === 'contact')`; `needsReview = parsed.contact.refs.some(r => r.confidence === 'low') || contactWarnings || fullName === '' || email === ''`; `decision = needsReview ? 'pending' : 'accepted'`.
- **Summary** (se `parsed.summary`): `ReviewItem` com `id = idFactory()`, `data = { text: N-5(parsed.summary.text) }`, `sourceRefs = [parsed.summary.ref]`, `origin='parsed'`, `editedByUser=false`, `needsReview = parsed.summary.ref.confidence === 'low'`, `decision = needsReview ? 'pending' : 'accepted'`.
- **Arrays** (`skills`, `experiences`, `educations`, `certifications`, `languages`, `projects`), na ordem emitida pelo parser (experiências/formação já ordenadas por N-4): para cada item:
  - `id = idFactory()`;
  - `data` = cópia profunda do item removendo `refs` e `needsReview`; preserva `nameNormalized`/`languageNormalized` emitidos pelo parser (quando presentes) e demais campos; `canonicalName`/`skillsMentioned` refletem o parser sem dicionário (ausentes/`[]`);
  - `sourceRefs = item.refs` (cópia);
  - `origin='parsed'`, `editedByUser=false`;
  - `needsReview = item.needsReview === true || item.refs.some(r => r.confidence === 'low')`;
  - `decision = needsReview ? 'pending' : 'accepted'`.
- `warningsAcknowledged = false` (só bloqueia confirm se `parsed.warnings.length > 0`).
- `parsedResume` armazenado no rascunho é exatamente a saída do parser (nunca muda).

### 5.3 Revisão manual — anti-invenção e procedência
- **Editar item/campo extraído:** atualiza `data`, marca `editedByUser=true`, **preserva `sourceRefs`**, `origin='parsed'`, `needsReview`, `decision`, `id`.
- **Aceitar/rejeitar item ou perfil `needsReview`:** exige `decide-item`/`decide-profile`; confirm bloqueia `pending` (`REVIEW_INCOMPLETE`). Item rejeitado permanece no rascunho (`decision='rejected'`) para auditoria e não é materializado.
- **Adicionar item/editar perfil sem origem no CV:** `add-item` cria `origin='user_provided'`, `editedByUser=true`, `sourceRefs=[]`, `needsReview=false`, `decision='accepted'`; na materialização `resume_original_id=NULL`, `source_refs=[]`, `edited_by_user=true`. Edições de perfil não têm `sourceRefs` próprio; a procedência original do contato permanece em `parsedResume.contact.refs`.
- **Remover item:** remove do rascunho; não materializa; o `parsedResume` imutável mantém a versão original para auditoria.
- **Anti-invenção:** o servidor nunca cria/edita conteúdo além de derivados determinísticos (`nameNormalized`/`languageNormalized` por `comparisonNormalize` e `PartialDate.raw` padrão). Nenhuma sugestão/geração de texto.
- Toda mutação valida schema da seção no PATCH (400 imediato) e o confirm revalida os itens aceitos (409 `REVIEW_INCOMPLETE` com `issues`).

### 5.4 Datas (determinístico)
- `PartialDate.raw` default (§3.4): `day`→`YYYY-MM-DD`, `month`→`YYYY-MM`, `year`→`YYYY`; `raw` fornecido é preservado (trim, 1..100).
- **Conversão para instante UTC (comparação e persistência):** `day` ⇒ `YYYY-MM-DDT00:00:00.000Z`; `month` ⇒ `YYYY-MM-01T00:00:00.000Z`; `year` ⇒ `YYYY-01-01T00:00:00.000Z`.
- Coerência: se `startDate` e `endDate` presentes, instante(`endDate`) >= instante(`startDate`); `isCurrent=true` ⇒ `endDate` ausente; `expiresAt` >= `issuedAt`; violações ⇒ 400 no PATCH/add (paths do campo) ou `REVIEW_INCOMPLETE.issues` no confirm (defesa).
- Persistência canônica: `experience` grava `start_date`/`end_date` (timestamptz) + `start_precision`/`end_precision`; `education`/`project` gravam apenas datas; `certification` grava `issued_at`/`expires_at`; `raw` e precision não têm coluna canônica fora de `experience` — permanecem no snapshot `parsed_data`.

### 5.5 Confirmação, concorrência e idempotência
- `confirm` é a única operação que altera `profile` e tabelas canônicas; roda em transação interativa com rollback total em erro; substitui o conjunto canônico anterior do perfil (`deleteMany` + insert — ADR-0005).
- **Concorrência otimista (B5):** `PATCH` incrementa `review_revision` (`expectedRevision → expectedRevision+1`); `confirm` **não** incrementa (`review_revision` permanece `expectedRevision`). Ambos usam `updateMany` com filtro `WHERE id AND review_revision = expectedRevision [AND status IN ('parsed','needs_review')]`; `count=0` ⇒ relê: `confirmed` ⇒ `RESUME_ALREADY_CONFIRMED` (PATCH) ou conflito de revisão/retry idempotente (confirm, §4.9); caso contrário `REVIEW_REVISION_CONFLICT { currentRevision }`.
- **Idempotência:** upload do mesmo arquivo (mesmo sha256) ⇒ 409 `RESUME_DUPLICATE` com `existingResumeOriginalId`; confirm repetido com `expectedRevision === review_revision` de currículo confirmado ⇒ 200 sem efeitos; revisão diferente ⇒ 409 `REVIEW_REVISION_CONFLICT`. PATCH não é idempotente por natureza (incrementa revisão).
- Duas confirmações concorrentes de currículos diferentes do mesmo perfil: a última transação vence a substituição canônica (single-user local; aceito, documentado em ADR-0005). A linha `resume_original` antiga permanece `confirmed` com seu snapshot.
- Constraints: `skill(profile_id, name_normalized)` e `language(profile_id, language_normalized)` protegidas por dedupe prévio (`DUPLICATE_CANONICAL_ITEM`); `summary_variant` primary única (só um summary aceito); `resume_original.file_hash` única (409); `profile.email` única (`PROFILE_EMAIL_CONFLICT`); `ck_experience_end_after_start`/`ck_experience_current_open`/`ck_education_end_after_start`/`ck_certification_expires_after_issued` respeitados pela validação prévia.

### 5.6 Resumo de validação de upload e mapeamento de erros de extração
- Formatos aceitos: somente PDF (`%PDF-`, `application/pdf`, `.pdf`) e DOCX (`PK\x03\x04` + `word/document.xml`, MIME OOXML, `.docx`). TXT e demais ⇒ `415 RESUME_UNSUPPORTED_FORMAT`.
- Tamanho: `0 < bytes <= 5.242.880`; 0 ⇒ 400 `VALIDATION_ERROR EMPTY_FILE`; excedido ⇒ 413 `RESUME_FILE_TOO_LARGE { maxBytes: 5242880 }`.
- Mapeamento fixo de falhas de extração/parser (nunca retornar/logar mensagem crua da lib):
  | Situação | code | status | `details.reason` |
  |---|---|---|---|
  | PDF criptografado/senha (`PasswordException`) | `RESUME_PARSE_FAILED` | 422 | `PDF_ENCRYPTED` |
  | PDF com >200 páginas | `RESUME_PARSE_FAILED` | 422 | `PDF_TOO_MANY_PAGES` |
  | PDF inválido/abertura falhou | `RESUME_PARSE_FAILED` | 422 | `PDF_INVALID` |
  | DOCX corrompido/leitura falhou | `RESUME_PARSE_FAILED` | 422 | `DOCX_INVALID` |
  | DOCX excede limites zip (§4.4) | `RESUME_PARSE_FAILED` | 422 | `DOCX_LIMIT_EXCEEDED` |
  | Outra falha de extração | `RESUME_PARSE_FAILED` | 422 | `EXTRACTION_FAILED` |
  | Falha do parser | `RESUME_PARSE_FAILED` | 422 | `PARSER_FAILED` |
  | Texto extraído vazio (N-5) | `RESUME_EMPTY` | 422 | `NO_TEXT` |
- Em falha de extração/parse: nenhum arquivo/linha persistido; SSE `resume.parse_failed { code }`.

## 6. Erros, códigos e matriz

### 6.1 Códigos usados (catálogo SPEC-shared §6 + adição `RESUME_FILE_TOO_LARGE`)
| code | status | retryable | uso na API |
|---|---|---|---|
| `VALIDATION_ERROR` | 400 (413 em `BODY_TOO_LARGE`) | false | shape/query/params/operações inválidas; `details.issues` e/ou `details.reason` |
| `UNAUTHORIZED` | 401 | false | token ausente/inválido |
| `NOT_FOUND` | 404 | false | currículo/item/current inexistente |
| `CONFLICT` | 409 | false | reasons §6.2 |
| `RESUME_FILE_TOO_LARGE` **(NOVO, aditivo)** | 413 | false | upload > `MAX_RESUME_FILE_BYTES` |
| `RESUME_UNSUPPORTED_FORMAT` | 415 | false | extensão/MIME/magic/DOCX inválido |
| `RESUME_PARSE_FAILED` | 422 | false | falha de extração/parser |
| `RESUME_EMPTY` | 422 | false | sem texto extraído |
| `CONFIG_INVALID` | 500 | false | env/settings persistidos/rascunho persistido/path inválidos (**nunca** body de request) |
| `DB_ERROR` | 500 | true | falha de banco inesperada |
| `INTERNAL_ERROR` | 500 | false | bug não mapeado (sem stack) |

`RESUME_NOT_CONFIRMED`, `MATCHING_*`, `TAILORING_*`, `TEMPLATE_*`, `KILL_SWITCH_ACTIVE`, `RESUME_INTEGRITY_VIOLATION`, `QUEUE_*`, `FORBIDDEN` não são usados pela API na Fase 1. `VALIDATION_ERROR` com 413 é a única exceção de status do catálogo (SPEC-shared §6 emendada). `message` em PT-BR curto, sem dados de CV; `details` sempre objeto estruturado; `details.issues` = `[{ path, code, message }]` (sem valores).

### 6.2 `CONFLICT` (409) — reasons e `details`
| reason | endpoint | `details` extras |
|---|---|---|
| `RESUME_DUPLICATE` | POST /resumes | `{ existingResumeOriginalId }` |
| `REVIEW_REVISION_CONFLICT` | PATCH review, POST confirm | `{ currentRevision }` |
| `RESUME_ALREADY_CONFIRMED` | PATCH review | `{}` |
| `RESUME_STATE_INVALID` | PATCH review, POST confirm | `{ status }` ou `{ status, reason:'DRAFT_MISSING' }` |
| `REVIEW_INCOMPLETE` | POST confirm | subconjunto de `{ profilePending:true, pendingItems:[{section,itemId}], warningsUnacknowledged:true, issues:[...] }` |
| `SUMMARY_EXISTS` | PATCH review (`add-item summary`) | `{ itemId }` |
| `DUPLICATE_CANONICAL_ITEM` | POST confirm | `{ section:'skills'\|'languages', normalized, itemIds:[...] }` |
| `PROFILE_EMAIL_CONFLICT` | POST confirm | `{ conflictingProfileId }` |

### 6.3 `NOT_FOUND` (404) e `VALIDATION_ERROR` (400/413) — reasons
| code | reason | endpoint | details |
|---|---|---|---|
| `NOT_FOUND` | `NO_RESUME` | GET /resumes/current | `{ reason }` |
| `NOT_FOUND` | `RESUME_NOT_FOUND` | GET /resumes/:id, PATCH review, POST confirm | `{ reason, id }` |
| `NOT_FOUND` | `REVIEW_ITEM_NOT_FOUND` | PATCH review | `{ reason, section, itemId }` |
| `VALIDATION_ERROR` | `BODY_TOO_LARGE` (413) | PUT settings, PATCH review, POST confirm (JSON) | `{ reason, maxBytes:1048576 }` |
| `VALIDATION_ERROR` | `INVALID_JSON` | endpoints JSON | `{ reason }` |
| `VALIDATION_ERROR` | `INVALID_CONTENT_TYPE`, `FILE_REQUIRED`, `EMPTY_FILE`, `UNEXPECTED_FIELD`, `FILE_COUNT` | POST /resumes | `{ reason }` |
| `VALIDATION_ERROR` | `INVALID_SINCE` | GET /events | `{ reason }` |
| `VALIDATION_ERROR` | (schema) | qualquer | `{ issues:[{path,code,message}] }` |

### 6.4 Matriz endpoint × erros
| Endpoint | 400 | 401 | 404 | 409 | 413 | 415 | 422 | 500 | 503 |
|---|---|---|---|---|---|---|---|---|---|
| GET /health | query inválida | — | — | — | — | — | — | interno | DB fora (envelope `data`) |
| GET /settings | query inválida | X | — | — | — | — | — | `CONFIG_INVALID`, `DB_ERROR`, `INTERNAL_ERROR` | — |
| PUT /settings | `VALIDATION_ERROR` | X | — | — | `BODY_TOO_LARGE` | — | — | `DB_ERROR`, `INTERNAL_ERROR` | — |
| POST /resumes | `VALIDATION_ERROR` | X | — | `RESUME_DUPLICATE` | `RESUME_FILE_TOO_LARGE` | `RESUME_UNSUPPORTED_FORMAT` | `RESUME_PARSE_FAILED`, `RESUME_EMPTY` | `DB_ERROR`, `INTERNAL_ERROR`, `CONFIG_INVALID` | — |
| GET /resumes | `VALIDATION_ERROR` (query) | X | — | — | — | — | — | `DB_ERROR`, `INTERNAL_ERROR` | — |
| GET /resumes/current | — | X | `NO_RESUME` | — | — | — | — | `DB_ERROR`, `CONFIG_INVALID`, `INTERNAL_ERROR` | — |
| GET /resumes/:id | UUID inválido | X | `RESUME_NOT_FOUND` | — | — | — | — | `DB_ERROR`, `CONFIG_INVALID`, `INTERNAL_ERROR` | — |
| PATCH /resumes/:id/review | `VALIDATION_ERROR` | X | `RESUME_NOT_FOUND`, `REVIEW_ITEM_NOT_FOUND` | `REVIEW_REVISION_CONFLICT`, `RESUME_ALREADY_CONFIRMED`, `RESUME_STATE_INVALID`, `SUMMARY_EXISTS` | `BODY_TOO_LARGE` | — | — | `DB_ERROR`, `CONFIG_INVALID`, `INTERNAL_ERROR` | — |
| POST /resumes/:id/confirm | `VALIDATION_ERROR` | X | `RESUME_NOT_FOUND` | `REVIEW_REVISION_CONFLICT`, `RESUME_STATE_INVALID`, `REVIEW_INCOMPLETE`, `DUPLICATE_CANONICAL_ITEM`, `PROFILE_EMAIL_CONFLICT` | `BODY_TOO_LARGE` | — | — | `DB_ERROR`, `CONFIG_INVALID`, `INTERNAL_ERROR` | — |
| GET /events | `INVALID_SINCE`/query | X | — | — | — | — | — | interno antes do stream | — |

## 7. Critérios de aceite testáveis — T-0015

- [ ] **AC-01 (auth):** todas as rotas `/api/v1/*` exceto `GET /api/v1/health` retornam `401 UNAUTHORIZED` sem credencial (`reason:'MISSING_TOKEN'`) ou com token inválido/malformado (`reason:'INVALID_TOKEN'`); aceitam `Authorization: Bearer` e `X-Api-Token` (Authorization tem precedência); `?token=<válido>` sem header ⇒ 401; comparação por SHA-256 + `timingSafeEqual`; token com <32 chars/whitespace falha boot com `CONFIG_INVALID` sem logar o valor. `Actor` não ganha `'api'`.
- [ ] **AC-02 (bind/loopback e env):** com env default, `main.ts` chama `listen(port, '127.0.0.1')`; teste verifica `server.address().address === '127.0.0.1'` e conexão via loopback; `API_HOST`/`API_PORT` inválidos ⇒ `CONFIG_INVALID` no boot.
- [ ] **AC-03 (health):** `GET /api/v1/health` sem auth retorna 200 `{data:{status:'ok',db:'ok',version,timestamp}}` com DB ok; com DB indisponível/timeout retorna **503 com envelope de sucesso** `{data:{status:'degraded',db:'error',version,timestamp}}` sem mensagem do driver; `Cache-Control: no-store` e `Pragma: no-cache` presentes.
- [ ] **AC-04 (settings GET):** monta `SettingsInput` das 10 chaves §3.5; chaves ausentes usam `DEFAULT_SETTINGS`; `updatedAt` = maior `updated_at` (ou `now` se nenhuma linha); linha persistida inválida (ex.: `matching.weights` soma ≠1 ou chave legada faltando) ⇒ `CONFIG_INVALID` 500 `{invalidKeys, issues}` sem fallback.
- [ ] **AC-05 (settings PUT):** usa `SettingsInputSchema` estrito sem defaults: campo de topo ou aninhado ausente, chave extra, peso soma ≠1, `reviewThreshold > eligibleThreshold`, `intervalMinutes` fora 5..1440, `apply.mode` inválido ⇒ 400 `VALIDATION_ERROR` com `issues`; body >1 MiB ⇒ 413 `BODY_TOO_LARGE`; sucesso valida em transação gravando só chaves alteradas com `updated_by='user'`, retorna `SettingsDto`, emite `settings.updated {keys}` (ordem alfabética) e `system.kill_switch {enabled,by:'user'}` apenas quando `killSwitch` muda (nessa ordem); PUT idêntico ao atual ⇒ 200 sem escrita/evento.
- [ ] **AC-06 (upload feliz PDF e DOCX):** `POST /api/v1/resumes` (multipart, campo `file`) retorna 201 `Location:/api/v1/resumes/<id>` e `ResumeReviewDto` com `reviewRevision:0`, `parsedResume` (`sourceFile.path` = `resumes/original/<id>.<ext>`, `sourceFile.hash` = sha256 hex, `warnings`, `needsReview`), `review` inicial (§5.2), status `parsed`/`needs_review` conforme `parsedResume.needsReview`; linha em `resume_original` com `parsed_data` (`schemaVersion:'1.0.0'`), `raw_text_path`, `warnings`, `parser_version`, `parsed_at`; arquivos em `resumes/original/<id>.<ext>` e `resumes/raw/<id>.txt` com dirs `0700`/arquivos `0600`; `file_path`/`raw_text_path` POSIX relativos ao root (sem `storage/`); `fileName` = basename canônico; SSE `resume.imported` (actor `user`, refs `{resumeOriginalId}`, payload `{fileName,status}`).
- [ ] **AC-07 (upload validações):** sem `Content-Type` multipart/arquivo ausente/0 bytes/campo extra/2 arquivos ⇒ 400 `VALIDATION_ERROR` com `reason` correspondente; extensão (`txt`/sem extensão), MIME divergente/`application/octet-stream`, magic bytes errados (`.pdf` com ZIP, `.docx` com texto/zip sem `word/document.xml`) ⇒ 415 `RESUME_UNSUPPORTED_FORMAT {reason: EXTENSION|MIME|MAGIC_BYTES}`; >5 MiB ⇒ 413 `RESUME_FILE_TOO_LARGE {maxBytes:5242880}`; PDF protegido por senha ⇒ 422 `RESUME_PARSE_FAILED {reason:'PDF_ENCRYPTED'}`; PDF >200 páginas ⇒ `PDF_TOO_MANY_PAGES`; DOCX corrompido ⇒ `DOCX_INVALID`; DOCX excedendo entradas/tamanho/razão/ZIP64 ⇒ `DOCX_LIMIT_EXCEEDED`; PDF só imagem/sem texto ⇒ 422 `RESUME_EMPTY {reason:'NO_TEXT'}`; em todos: nenhuma linha criada, nenhum arquivo residual em storage, SSE `resume.parse_failed {code}` e nenhuma mensagem crua de lib/driver na resposta/log.
- [ ] **AC-08 (duplicata):** reenviar mesmo conteúdo (mesmo sha256, mesmo ou diferente nome) ⇒ 409 `CONFLICT {reason:'RESUME_DUPLICATE', existingResumeOriginalId}` sem gravar arquivo/linha; corrida concorrente (P2002 em `file_hash`) ⇒ um 201 e outro 409 duplicate com cleanup dos arquivos da requisição perdedora.
- [ ] **AC-09 (listagem/atual/por id):** `GET /api/v1/resumes?page&pageSize` retorna `ResumeOriginalDto[]` + `meta`, ordenação `createdAt desc, id desc`, `warningsCount` correto, sem `parsed_data`; `pageSize=101`/query extra ⇒ 400; `GET /resumes/current` sem dados ⇒ 404 `NOT_FOUND {reason:'NO_RESUME'}`; com dados retorna o mais recente com `parsedResume`/`review`; linha legada sem `parsed_data` retorna sem `parsedResume`/`review` e `reviewRevision:0`; `GET /resumes/:id` inexistente ⇒ 404 `RESUME_NOT_FOUND`; UUID inválido ⇒ 400.
- [ ] **AC-10 (revisão feliz):** PATCH com `expectedRevision` aplica `update-profile`, `decide-profile`, `acknowledge-warnings`, `update-item`, `decide-item`, `add-item`, `remove-item` em lote atômico e retorna 200 com `reviewRevision = expected+1`; `update-item` em item `parsed` preserva `sourceRefs`/`origin`/`id`/`decision`/`needsReview` e marca `editedByUser=true`; `fullName`/`email` aceitam `''` no rascunho; `add-item` cria `origin:'user_provided'`, `sourceRefs:[]`, `editedByUser:true`, `decide:'accepted'`, `needsReview:false` (id novo); `remove-item` remove do array/`review.summary`; `skills`/`languages` recalculam `nameNormalized`/`languageNormalized`; `parsedResume` inalterado; `status` não muda; nenhum evento SSE.
- [ ] **AC-11 (revisão erros):** `expectedRevision` antigo ⇒ 409 `REVIEW_REVISION_CONFLICT {currentRevision}`; operação inválida/campo protegido/chave desconhecida/patch vazio/semântica de `null` inválida ⇒ 400 sem persistir nenhuma operação do lote; `itemId` inexistente ⇒ 404 `REVIEW_ITEM_NOT_FOUND {section,itemId}`; `add-item summary` com summary existente ⇒ 409 `SUMMARY_EXISTS {itemId}`; PATCH em `confirmed` ⇒ 409 `RESUME_ALREADY_CONFIRMED`; linha sem `parsed_data` ⇒ 409 `RESUME_STATE_INVALID {status, reason:'DRAFT_MISSING'}`; `isCurrent=true` com `endDate` resultante presente ou `endDate < startDate` ⇒ 400; `location` em education ⇒ 400 (chave desconhecida).
- [ ] **AC-12 (links bare — B7):** PATCH/`update-profile` com `linkedin.com/in/ana` ou `www.github.com/ana` ⇒ armazenado `https://linkedin.com/in/ana` / `https://www.github.com/ana` (host lowercase, via `normalizeProfileLinkUrl`); `example.com/x` ou `mailto:a@b.com` ⇒ 400 `VALIDATION_ERROR` no path do link; links absolutos http/https válidos são normalizados (`new URL().toString()`); `parsedResume.contact.links` e `contact.refs` permanecem literais e inalterados (inclusive em CV com link bare); `verify: links ≤20`.
- [ ] **AC-13 (confirm bloqueado):** com `profile.decision='pending'`, item `pending`, warnings não reconhecidos (`warningsAcknowledged=false` com `warnings.length>0`) ou issues de validação final (fullName vazio/email inválido/data incoerente em aceito) ⇒ 409 `REVIEW_INCOMPLETE` com apenas os blocos aplicáveis (`profilePending`/`pendingItems`/`warningsUnacknowledged`/`issues`); nenhuma escrita em `profile`/tabelas canônicas e `resume_original.status` inalterado.
- [ ] **AC-14 (confirm sucesso e mapeamento canônico):** confirmação grava em transação: `profile` atualizado (`fullName`,`email`,`phone`,`location`,`headline`,`authorizationStatus`,`links`,`summaryText`); conjunto canônico anterior do perfil substituído; aceitos inseridos e rejeitados/removidos ausentes; `origin='parsed'` mantém `resume_original_id`/`source_refs`/`edited_by_user`; `origin='user_provided'` grava `resume_original_id=NULL`, `source_refs=[]`, `edited_by_user=true`; `education.location` permanece NULL; datas convertidas ao início do período UTC e `start_precision`/`end_precision` em `experience`; `skill.name_normalized`/`language.language_normalized` derivados; summary aceito cria `summaryVariant` primary e `profile.summary_text`; `status='confirmed'`; **`review_revision` não muda**; resposta 200 `ResumeReviewDto`; nenhum evento SSE; duplicata normalizada de skill/language ⇒ 409 `DUPLICATE_CANONICAL_ITEM` com rollback total; conflito de email ⇒ 409 `PROFILE_EMAIL_CONFLICT {conflictingProfileId}` com rollback.
- [ ] **AC-15 (confirm idempotência/concorrência):** repetir confirm com `expectedRevision === review_revision` de currículo já confirmado ⇒ 200 sem escritas/eventos; com revisão antiga ⇒ 409 `REVIEW_REVISION_CONFLICT`; PATCH após confirmado ⇒ 409 `RESUME_ALREADY_CONFIRMED`; PATCH concorrente com confirm (mesma revisão) ⇒ exatamente um vence, o outro recebe 409 coerente; confirm com `expectedRevision` divergente antes de completude ⇒ 409 `REVIEW_REVISION_CONFLICT` (revisão tem precedência sobre completude).
- [ ] **AC-16 (SSE):** sem header (`?token` apenas incluído) ⇒ 401; com header abre `text/event-stream` com `Cache-Control: no-cache, no-transform`; `since`/`Last-Event-ID` validados como ULID (`since` inválido ⇒ 400 `INVALID_SINCE`; `Last-Event-ID` inválido ignorado; header válido tem precedência); replay do buffer (máx. 500) envia apenas `id > since` em ordem, sem replay quando sem `since`; wire format `id:`/`event:`/`data:` + linha vazia; heartbeat `: ping`; upload OK emite `resume.imported`, falha de parse emite `resume.parse_failed {code}`, PUT settings emite `settings.updated {keys}` e `system.kill_switch {enabled,by:'user'}` quando toggle; todos os eventos têm `actor` ∈ `{'user','system','worker','automation'}` (nunca `'api'`; na Fase 1 `'user'`), sem conteúdo de CV/contato/token; query/token nunca logados.
- [ ] **AC-17 (envelopes/requestId/cache/limites):** erros seguem `{error:{code,message,details?,requestId}}`; `X-Request-Id` sanitizado/ecoado; envelope sucesso `{data}` e listas `{data,meta}`; JSON >1 MiB ⇒ 413 `VALIDATION_ERROR BODY_TOO_LARGE`; JSON malformado ⇒ 400 `INVALID_JSON`; **todas** as respostas `/api/v1` ( incluindo 401/404/409/413/415/422/500) têm `Cache-Control: no-store` e `Pragma: no-cache`; sem stack/segredo/path absoluto/conteúdo de CV em erros.
- [ ] **AC-18 (versões de schema — B6):** `parsed_data` corrompido (JSON inválido/shape inválido) ou com `schemaVersion` major ≠1 ou `parsedResume.schemaVersion` major ≠1 persistido ⇒ GET/PATCH/confirm retornam 500 `CONFIG_INVALID {reason:'DRAFT_INVALID'|'DRAFT_SCHEMA_UNSUPPORTED'}`; `assertSupportedParsedResumeSchemaVersion('2.0.0')` ⇒ `ResumeError` 400 `VALIDATION_ERROR {schemaVersion:'2.0.0',supportedMajor:1}`; `'1.1.0'` passa.
- [ ] **AC-19 (storage: contenção/legado/permissões):** teste unitário de `resolveStorageRoot`/`resolveStoredPath`: relativo resolve contra repoRoot, absoluto normalizado, default `<repoRoot>/storage`; rejeita `../x`, `/etc/passwd`, `resumes/../../x`, `foo\bar`, NUL, prefixo duplicado; aceita `storage/resumes/...` (legado) resolvendo para `<root>/resumes/...`; arquivos criados têm modo `0600` e diretórios `0700` (verificado por `stat`); nenhuma escrita fora do root; migração 0002 remove prefixo `storage/` de linhas existentes.
- [ ] **AC-20 (privacidade/logs — M8):** com `logger` sink em memória injetado, executar upload/revisão/confirm/settings/erros e afirmar que nenhuma entrada contém: texto do CV/`rawExcerpt`/nome de arquivo original/email/telefone/`parsed_data`/token/header Authorization/`?token`; entradas permitidas contêm apenas metadados (§1.5); `logger.ts` aplica redaction pino configurada; `Error.details` nunca contém conteúdo de CV.
- [ ] **AC-21 (migração 0002/seed/drift — M2/M3/M12):** migration adiciona `parsed_data`/`review_revision` + CHECK, normaliza paths legados, `matching.weights`/`tailoring.config` de `updated_by='system'` para os defaults de `@autojob/shared`, e `source_refs` inválidos conforme §3.7; seed usa `DEFAULT_SETTINGS`, `SourceRef[]` válido e paths POSIX sem `storage/`; testes de drift (seed/migration SQL ↔ `DEFAULT_SETTINGS`/`DEFAULT_TAILORING_CONFIG`/`DEFAULT_MATCHING_WEIGHTS`), `SourceRefSchema` e idempotência da migration passam; `prisma validate` e `npm run build`/`npm test` de todos os workspaces passam.

## 8. Estratégia de testes (ADR-0004)

- **Unit (Vitest):**
  - `packages/shared`: `SettingsInputSchema` (campo ausente/extra/aninhado, soma pesos, thresholds, intervalos, default ausente rejeitado), `SettingsSchema` (leitura tolerante), `PartialDateSchema`/`normalizePartialDate`/`validatePartialDateCalendar` (precision, bissexto, raw default), `normalizeProfileLinkUrl` (absolutos, bare reconhecidos/subdomínios/www, domínios não reconhecidos, credenciais, esquemas inválidos), schemas de patch/input por seção (null/''/protegidos/limites), `ReviewOperationSchema`/requests, `ResumeDraftDataSchema`, `ParsedResumeSchema`, `HealthDtoSchema`, `ErrorCode.RESUME_FILE_TOO_LARGE`.
  - `apps/api`: `resolveStorageRoot`/`resolveStoredPath` (traversal/legado/Windows bar), `resolveSingleProfile`, auth (extração header/precedência/digest timing-safe), `mapExtractionError` e guarda DOCX (fixtures ZIP craftadas em memória: entradas>500, ratio>100, entry>10MiB declarado, ZIP64, sem `document.xml`), inicialização do rascunho (§5.2), aplicação pura de operações de revisão (todas + rollback lógico + erros), planejamento do confirm (completude/duplicatas/mapeamento canônico/datas), `settings` mapping/comparação, hub SSE (buffer 500, replay, ULID/since, heartbeat com fake timers), `assertSupportedParsedResumeSchemaVersion`, `parseDraftData`.
  - `packages/db`: testes de drift seed/migration ↔ defaults shared; validação `SourceRefSchema` dos seeds.
- **Integração HTTP + Postgres real (sem mockar repositório):** Postgres 16 efêmero (docker compose já existente / banco de teste dedicado), migrations + seed aplicados; `createApp({ db, authToken, storageDir, logger: sink, clock, idFactory, eventIdFactory, version })` com `storageDir = fs.mkdtemp(path.join(os.tmpdir(), 'autojob-api-'))` (limpo em `afterEach`); `supertest(app)` (ou `app.listen(0)` + `fetch`). Fluxos: upload PDF/DOCX sintéticos → GET/current → PATCH (todas operações, conflito, erros) → confirm → verificação direta nas tabelas canônicas/profile; duplicata; upload inválidos (corrompidos/limites); settings GET/PUT/eventos; SSE via `fetch` stream com `AbortController` + timeout curto; 401/404/409/413/415/422/500; headers `no-store`; permissões de arquivos; logs do sink.
- **Fixtures sintéticas:** PDF/DOCX pequenos gerados/armazenados em `apps/api/test/fixtures/` (ou reutilizados de `packages/core/src/resume/__fixtures__/`, permitidos pelo `.gitignore`) + variantes geradas em teste (bytes inválidos, buffer >5 MiB repetido, PDF só imagem, PDF com senha sintético, zip bomb craftado, CV com link bare). **Proibido** versionar currículo real; nunca ler `CurriculoLucasMoura.pdf` ou documentos pessoais.
- **Cobertura:** `apps/api` ≥70% lines/branches (ADR-0004); schemas de settings/revisão e `links.ts` com 100% de branches; `packages/shared`/`core` sem regressão (testes existentes + novos).
- **Determinismo:** clock/idFactory/eventIdFactory injetados; sem rede externa/IA; asserts de tempo não dependem de relógio real; SSE usa timeouts explícitos.

## 9. Compatibilidade e versionamento

- Adições desta spec (todas minor/aditivas): DTOs/schemas de revisão e `SettingsInputSchema`/`SettingsInput`, `HealthDto`/`HealthDtoSchema`, `links.ts`, `resume.ts` (mover tipos de core para shared com re-export), `ErrorCode.RESUME_FILE_TOO_LARGE`, constantes §1.6, `logger.ts` via subpath `@autojob/shared/logger`, colunas `parsed_data`/`review_revision` + CHECK via migration 0002, correções determinísticas de dados legados no seed/migração. Nenhum contrato/enum/export existente é removido/renomeado; `Actor` permanece sem `'api'`.
- `ParsedResume.schemaVersion` atual do parser é `1.1.0` (major 1; `PARSER_VERSION='0.1.0'`); `ResumeDraftData.schemaVersion` = `1.0.0` (major 1). Leitura de `parsed_data` valida major; futuro major ⇒ `CONFIG_INVALID` 500 em estado persistido. `ParsedResume` como valor/contrato com major desconhecido ⇒ `VALIDATION_ERROR` 400 (SPEC-core-resume §10). Campos extras desconhecidos em JSON persistido são tolerados nas leituras (forward-compat), escrita estrita.
- `SettingsSchema` (com defaults) permanece para leitura/legado; `SettingsInputSchema` (sem defaults) é o contrato de escrita. `SettingsDto` mantém shape.
- `SPEC-shared` v1.1.0, `SPEC-core-resume` v1.1.0, `SPEC-db` v1.1.0 trazem as emendas formais correspondentes.
- Upload TXT permanece não habilitado; futura habilitação será aditiva (novo valor em `ResumeFormat`/mime + rota/validação).

## 10. Riscos, limitações e pendências

- **R1 (migração):** T-0015 depende de PR-4 (`0002_resume_review`) e PR-1/2/3; sem `parsed_data`/`review_revision` não há rascunho. Coordenar ordem: PR-1/2/3 → PR-4 → PR-5 → T-0016.
- **R2 (mover tipos core→shared):** PR-3 toca arquivos do T-0014 em revisão; mudança é type-only/re-export (sem runtime). Validar `npm run build`/`npm test` de core e que os exports públicos permanecem idênticos. Contingência se não aprovada: manter tipos em core e declarar os tipos de revisão que referenciam `Parsed*` em `@autojob/core` (UI usa `import type`) — exigiria ADR/emenda; caminho preferido é PR-1+PR-3.
- **R3 (substituição canônica):** confirmar novo CV apaga/reinsere itens canônicos do perfil; IDs antigos mudam e referências históricas em JSON (`job_analysis.matches`) ficam sem correspondência de ID (texto permanece). Aceito no MVP (ADR-0005).
- **R4 (mapeamento de erros de extração):** `extractPdfText`/`extractDocxText` lançam `Error` genérico cujas mensagens distinguem senha/limite de páginas; o mapeamento `PDF_ENCRYPTED`/`PDF_TOO_MANY_PAGES` depende do nome `PasswordException` (pdfjs) e do texto de contrato do core para limite de páginas. Mudanças futuras no core devem preservar esse contrato ou migrar para erros tipados (recomendado em tarefa futura; coberto por testes de mapeamento).
- **R5 (guarda DOCX na API):** inspeção do diretório central implementada em `apps/api` (sem descompactar); manter testes com ZIPs craftados; considerar mover para `@autojob/core` em refatoração futura.
- **R6 (privacidade local):** `parsed_data`, DB e `storage/` contêm dados pessoais locais (não versionados). Backup/descarte/LGPD fora da Fase 1 (ADR futuro). Garantir `.gitignore` (`storage/`, `.env`, `*.pdf`/`*.docx` exceto fixtures) e AC-20.
- **R7 (single-user/concorrência):** revisão otimista por `review_revision`; sem locks/colaboração; múltiplas abas devem tratar 409 e refazer GET. Última confirmação canônica vence. SSE hub em memória single-process (sem múltiplas instâncias).
- **R8 (sync upload):** processamento síncrono limitado a 5 MiB/200 páginas; picos de CPU podem atrasar requisições (single-user local; aceitável na Fase 1). Fila BullMQ fica para fase futura.
- **R9 (web placeholder):** `apps/web` é placeholder sem Vite/React/Tailwind (`package.json` só `tsc`); T-0016 deve criar o scaffold (ver `SPEC-ui-profile-resume` §1 e R-UI-1). Não é bloqueio da API.
- **R10 (drift de defaults):** `DEFAULT_SETTINGS` é fonte única; seed, migration 0002 e amostras de teste devem referenciar/testar contra shared (AC-21) para evitar divergência (já houve divergência no seed legado).

## 11. Pendências e próximo passo

1. ORCHESTRATOR aprovar esta spec v1.1.0 e delegar PR-1/PR-2/PR-3 (shared + logger + core re-export) e PR-4 (db migration 0002 + seed/tests) antes/durante PR-5 (API T-0015); PR-6 (UI T-0016) após contratos PR-1/PR-5.
2. `database`: migration 0002 + seed conforme §3.7 + testes de drift/contrato.
3. `backend`: `apps/api` conforme §4/§5/§6 com testes §8; atualizar `packages/shared/src/errors.ts` (descrição de `CONFIG_INVALID` e `RESUME_FILE_TOO_LARGE`) e `main.ts` (bind host + env).
4. `qa`/`auditor`: validar AC-01..AC-21; `security`: revisar logs/headers/paths.
5. Fora do escopo (fases futuras): endpoints de vagas/matching/tailoring/candidatura, SSE UI via fetch stream, upload TXT, `skillDictionary`, LGPD/exclusão, filas.

## 12. Rastreabilidade da auditoria (B1–B7 / M1–M12 / L1–L6)
| Achado | Resolução nesta spec | AC |
|---|---|---|
| B1 `Actor='api'` | §1.2, §3.5, §4.10, §5.3/§5.5 (usa `user`/`system`; nunca `api`) | AC-01, AC-16 |
| B2 `SettingsInputSchema` | §3.4, §3.5, §4.3 (estrito, sem defaults; `SettingsSchema` só leitura) | AC-04, AC-05 |
| B3 `CONFIG_INVALID` vs `VALIDATION_ERROR` | §2, §3.6, §6.1; emenda em SPEC-shared §5/§6 | AC-04, AC-05, AC-18 |
| B4 `education.location` | §3.4, §3.7, §4.9 (reservada, não mapeada) | AC-11, AC-14 |
| B5 confirm não incrementa revisão | §4.9, §5.5 | AC-14, AC-15 |
| B6 `parsed_data` vs `ParsedResume.schemaVersion` | §3.6, §4.6, §6.1, §9; emenda SPEC-core-resume §10 | AC-18 |
| B7 links bare | §3.2, §3.4, §5.2 | AC-12 |
| M1 tipos/schemas/DTOs | §3.2, §3.3, §3.4 | AC-05, AC-12, AC-21 |
| M2 defaults/seed/migração | §3.4, §3.5, §3.7 | AC-04, AC-21 |
| M3 storage root/POSIX/legado | §1.4, §3.7 | AC-06, AC-19, AC-21 |
| M4 bind loopback | §1.1, §1.3 | AC-02 |
| M5 5 MiB fixo | §1.3, §1.6, §4.4 | AC-07 |
| M6 `no-store` | §2, §4.1 | AC-03, AC-17 |
| M7 token SSE só header/UI sem SSE | §1.2, §4.10; UI spec §5 | AC-01, AC-16 |
| M8 logger injetável/redaction | §1.5, §3.1 PR-2 | AC-20 |
| M9 decisões inline removidas | §2, §3.4, §4.8, §4.9, §6 | AC-11, AC-15, AC-17 |
| M10 env example | `infra/.env.example` (atualizado) | — |
| M11 extração/DOCX/limites | §1.6, §4.4, §5.6 | AC-07 |
| M12 seed SourceRef | §3.7 | AC-21 |
| L1 constantes default/hard max | §1.3, §1.6 | AC-07, AC-21 |
| L2 `timingSafeEqual` digest | §1.2 | AC-01 |
| L3 semântica `null` patch | §2, §3.4 | AC-11 |
| L4 health 503 fora do envelope de erro | §2, §4.1, §6.4 | AC-03 |
| L5 SSE since malformado/ULID/buffer | §4.10 | AC-16 |
| L6 viabilidade `apps/web` placeholder | §10 R9 + `SPEC-ui-profile-resume` §1/R-UI-1 | AC-UI-01 |






