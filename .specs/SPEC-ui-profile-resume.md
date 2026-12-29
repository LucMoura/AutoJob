# SPEC-ui-profile-resume — Contrato mínimo de UI (T-0016): CV, revisão e settings

- **Spec-Version:** 1.1.0 (revisão pós-auditoria)
- **Status:** Aprovada (base para T-0016)
- **Owner:** architect
- **Módulo:** `apps/web` (React + TS + Vite + Tailwind — a scaffoldar em T-0016, §1.1)
- **Depende de:** `SPEC-api-profile-resume` v1.1.0 (endpoints/DTOs/erros), `SPEC-shared-types-and-events` v1.1.0 (tipos/enums/constantes), ADR-0001/0004, **ADR-0005**
- **Regra:** UI PT-BR, determinística, sem IA; nunca logar/persistir conteúdo de CV no browser além do estado em memória da página; sem dados reais versionados.

**Nota de emenda (v1.1.0, 2026-12-28):** resolve a auditoria (B1–B7, M1–M12, L1–L6) no que toca a UI: **sem SSE na Fase 1** (M7 — usa refetch/polling); `SettingsInput` sem `updatedAt` e envio completo (B2); `education` sem `location` (B4); confirm idempotente e sem incrementar revisão (B5); links bare normalizados para domínios reconhecidos (B7); limite de 5 MiB fixo (M5); health 503 com envelope de sucesso (L4); tipos importados de `@autojob/shared` (M1); remoção de dúvidas inline (M9); nota de viabilidade do scaffold (L6). O mapa completo está em `SPEC-api-profile-resume` §12.

## 1. Stack, rotas e navegação

### 1.1 Viabilidade e scaffold (L6)
- **Estado atual:** `apps/web` é placeholder (`package.json` apenas com `tsc`; `src/index.ts` trivial; sem Vite, React, Tailwind ou router). **T-0016 deve scaffoldar** o app React + TS + Vite + Tailwind do zero (dependências, `index.html`, `vite.config.ts`, entrypoint, router) — não há base reaproveitável além do placeholder.
- Stack alvo: React + TypeScript + Vite + Tailwind (sem framework de estado obrigatório; `fetch` nativo + estado local/hooks). Roteamento simples (ex.: `react-router-dom`) com fallback SPA do Vite em dev.
- Riscos/impacto do scaffold estão registrados em R-UI-1 (§8).

### 1.2 Rotas mínimas
| Rota | Tela |
|---|---|
| `/` | redireciona para `/resume` |
| `/resume` | currículo atual: vazio/upload ou revisão; lista de versões |
| `/resume/:id` | revisão/detalhe de uma versão específica |
| `/settings` | formulário de configurações |

- Layout mínimo: header com nome "AutoJob", links "Currículo" (`/resume`) e "Configurações" (`/settings`); indicador de saúde opcional (`GET /api/v1/health`, ver §5.1).
- Sem tela de login (token vem do ambiente — §2). 401 ⇒ banner global de configuração de token.

## 2. Cliente de API e ambiente

- Base URL **relativa** `/api/v1` (same-origin). Em dev, `vite.config.ts` faz proxy `/api` → `http://127.0.0.1:3000` (ADR-0005; sem CORS).
- Token: `VITE_API_TOKEN` (arquivo `.env.local`/`.env`, não commitado; documentar em `.env.example`). Enviado em `Authorization: Bearer <token>` em todas as requisições `fetch` (inclusive se no futuro houver streaming). **Token em query string é proibido** (nunca usar `?token=`). Nunca exibir token em UI/log/erro. Sem token configurado ⇒ tela informa como configurar (não faz loop de 401).
- Contratos/tipos (decisão M1): importar **apenas de `@autojob/shared`** (type-only quando aplicável; sem runtime Node-only):
  - `ResumeOriginalDto`, `ResumeReviewDto`, `ResumeReviewState`, `ReviewItem`, `ReviewProfile`, `ReviewOperation`, `SettingsDto`, `SettingsInput`, `HealthDto`, `ActivityEvent`, `ErrorCode`, `ApiErrorEnvelopeSchema`;
  - tipos do CV: `ParsedResume`, `ParseWarning`, `SourceRef`, `PartialDate`, `ParsedSkill`, `ParsedExperience`, `ParsedEducation`, `ParsedCertification`, `ParsedLanguage`, `ParsedProject`;
  - constantes: `MAX_RESUME_FILE_BYTES`, `PROFILE_LINK_DOMAINS`, `MAX_REVIEW_OPERATIONS` (para pré-checagem/limites de UX).
  - **Nunca** importar `@autojob/core` no browser (não empacotar pdfjs/mammoth) nem `@autojob/shared/logger` (subpath Node-only, pino). Não redefinir interfaces duplicadas.
- Envelope: toda resposta de sucesso é `{data}` (lista com `meta`); erro é `{error:{code,message,details?,requestId}}`. **Exceção:** `GET /api/v1/health` com DB indisponível responde `503` com `{data: HealthDto}` (`status:'degraded'`, `db:'error'`) — não é envelope de erro e **não** dispara banner de erro genérico (§5.1).
- Cliente central (`src/api/client.ts`):
  - `apiFetch<T>(path, init, { timeoutMs? })`: adiciona `Authorization: Bearer <token>`, parseia envelope, lança `ApiError` tipado (`code`, `status`, `message`, `details`, `requestId`) para respostas não-2xx (inclusive 401/404/409/413/415/422/500/503); para `GET /health` retorna o `HealthDto` também em 503 (ver §5.1);
  - tempo limite/abort (`AbortController`) ao desmontar componente;
  - nunca logar corpo de CV/`ParsedResume`/`rawExcerpt`/erros em console; mensagens de erro exibidas em PT-BR mapeadas por `code`/`details.reason` (tabela §5.2), com fallback para `error.message` do servidor;
  - respeitar `DELETE`/patch inexistentes: somente os endpoints de `SPEC-api-profile-resume` §4 (sem inventar rotas).
- Upload: `FormData` com campo único `file`; não setar `Content-Type` manualmente (boundary do browser).
- **Sem SSE na Fase 1 (M7):** a UI não usa `EventSource` nem `GET /api/v1/events` (a API exige header, que `EventSource` não envia; `?token` é proibido). Atualização de estado é por resposta das próprias mutações + refetch manual/ao focar a janela (`visibilitychange`) e polling discreto **opcional** nos estados que podem ser alterados por outra aba (ex.: a cada 30s em `/resume` / `/resume/:id` quando a aba está visível), sempre via REST.

## 3. Tela `/resume` (currículo atual)

### 3.1 Estados de carregamento
- Ao entrar: `GET /resumes/current`:
  - `loading`: skeleton/texto "Carregando currículo…";
  - `404 NOT_FOUND` com `details.reason === 'NO_RESUME'`: **estado vazio** com área de upload;
  - `401`: banner global de token (com instrução `VITE_API_TOKEN`/API; mensagem por `details.reason` `MISSING_TOKEN`/`INVALID_TOKEN`);
  - outro erro: banner de erro com botão "Tentar novamente".
- Sempre mostrar a seção "Histórico de versões" (lista pode estar vazia quando não há currículos; nesse caso ocultar/omitir lista).

### 3.2 Upload (estado vazio e "Enviar novo CV")
- Controles: `<input type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document">` + botão "Importar currículo".
- Dica visível: "PDF ou DOCX, até 5 MB (5 MiB). O arquivo fica apenas neste computador." Pré-checagem no cliente (extensão e tamanho > `MAX_RESUME_FILE_BYTES` = 5.242.880 bytes) com mensagem imediata; **servidor é autoritativo**.
- Ao enviar: `POST /resumes`; estado `uploading` (spinner, botão/input desabilitados, texto "Extraindo e analisando currículo…"); não permitir duplo submit.
- Sucesso `201`: substituir estado pelo `ResumeReviewDto` retornado (navegar para `/resume/:id` ou atualizar `/resume`), limpar seleção de arquivo (não guardar `File` em estado global/localStorage), mostrar aviso de sucesso.
- Erros (mostrar mensagem + permitir nova tentativa):
  | Situação | UI |
  |---|---|
  | 409 `CONFLICT` `RESUME_DUPLICATE` | "Este arquivo já foi importado." + botão "Abrir versão existente" → `/resume/${details.existingResumeOriginalId}` |
  | 415 `RESUME_UNSUPPORTED_FORMAT` | "Formato não suportado. Envie PDF ou DOCX." (por `details.reason`: `EXTENSION`/`MIME`/`MAGIC_BYTES`) |
  | 413 `RESUME_FILE_TOO_LARGE` | "Arquivo maior que o limite de 5 MB (5 MiB)." (`details.maxBytes` = 5242880) |
  | 413 `VALIDATION_ERROR` `BODY_TOO_LARGE` | "Requisição muito grande." (não deve ocorrer em upload normal) |
  | 422 `RESUME_PARSE_FAILED` | "Não foi possível extrair texto do currículo." (mensagem pode detalhar por `details.reason`: `PDF_ENCRYPTED`→"PDF protegido por senha"; `PDF_TOO_MANY_PAGES`→"PDF com mais de 200 páginas"; `PDF_INVALID`/`DOCX_INVALID`/`EXTRACTION_FAILED`/`PARSER_FAILED`/`DOCX_LIMIT_EXCEEDED`→"arquivo inválido ou acima dos limites de extração") |
  | 422 `RESUME_EMPTY` | "Não foi possível extrair texto do currículo. Verifique se o PDF não é uma imagem ou se o DOCX é válido." |
  | 400 `VALIDATION_ERROR` | mensagem do servidor (arquivo ausente, campo inválido, JSON malformado) |
  | 401 | banner de token |
  | 5xx | "Erro inesperado ao importar. Tente novamente." |
- Upload de nova versão: disponível também com currículo existente (botão "Enviar novo CV" abre o mesmo fluxo; após sucesso abre o novo currículo).

### 3.3 Detalhe/revisão (`ResumeReviewDto`)
Cabeçalho:
- nome canônico (`resume.fileName`, basename `<id>.<ext>`), tamanho (`sizeBytes`, formatado), data de importação (`resume.createdAt`), `parsedAt`, `parserVersion`, badge de status em PT-BR: `parsed`→"Analisado", `needs_review`→"Revisão necessária", `confirmed`→"Confirmado", `parsing`→"Processando", `failed`→"Falhou" (legado); `resume.warningsCount` visível;
- indicador de `reviewRevision` apenas discreto (ex.: "Revisão #N") para transparência.

Blocos (somente se `parsedResume`/`review` presentes; **registro legado** sem `parsedResume`/`review` mostra aviso "Currículo sem dados de revisão (registro legado)" e não oferece edição/confirmação — ações só de leitura/upload de nova versão):
1. **Avisos (`parsedResume.warnings`)**: lista com `code`, `message`, `section?`, `rawExcerpt?` (excertos sempre rotulados como trecho do currículo; não copiar para logs). Se houver warnings: checkbox "Revisei os avisos" ligado a `review.warningsAcknowledged`. **Contrato:** ao marcar/desmarcar, enviar PATCH imediato `{expectedRevision, operations:[{op:'acknowledge-warnings'}]}` (a operação só define `true`; desmarcar no cliente apenas não envia — se já persistido, não há operação de "desmarcar" na Fase 1; desabilitar o checkbox após `true`) e atualizar estado com a resposta. Mostrar estado `saving` e tratar erros como em §3.3.3.
2. **Perfil/Contato (`review.profile`)**: formulário editável com `fullName`, `email`, `phone`, `location`, `headline`, `authorizationStatus`, `links` (lista label+url com adicionar/remover; máximo 20). Origem/procedência: exibir `parsedResume.contact.refs` (rawExcerpt/confidence) como referência somente leitura ao lado do bloco (e, se necessário, `parsedResume.contact.links` literais para comparação); se `profile.needsReview`, badge "Revisar" e botão "Aceitar dados de contato" (`decide-profile accepted`) enquanto `decision==='pending'`. Salvar edições envia `update-profile` com os campos alterados (`null` para limpar opcionais) e depois atualiza o estado com a resposta.
   - **Links (B7):** campo `url` aceita URL completa `http(s)://` ou **bare em domínio reconhecido** (`linkedin.com`, `github.com`, `gitlab.com`, `bitbucket.org`, `medium.com`, `dev.to`, `behance.net`, `stackoverflow.com`, `x.com`, `twitter.com` e subdomínios) — a UI pode normalizar exibindo `https://` antes de enviar (mesma regra `normalizeProfileLinkUrl`), mas o **servidor é autoritativo**; domínio não reconhecido/sem `http(s)` exibe o erro 400 no campo `links[i].url`. Exibir dica "Cole a URL completa ou o domínio (ex.: linkedin.com/in/nome)". **Não** editorar `parsedResume.contact.links` (fonte literal, somente leitura na área de procedência).
   - `fullName`/`email` aceitam `''` durante a revisão; o bloqueio de vazio/email inválido ocorre no confirm (issues).
3. **Seções estruturadas** (`summary`, `skills`, `experiences`, `educations`, `certifications`, `languages`, `projects`):
   - cada seção lista itens (ou estado vazio "Nenhum item" + botão "Adicionar item");
   - cada item edita os campos da seção (`SPEC-api-profile-resume` §3.4), exibe badges: `origin==='user_provided'`→"Adicionado por você"; `editedByUser`→"Editado"; `needsReview`→"Revisar"; `decision==='rejected'`→"Rejeitado"; `sourceRefs` (quando não vazio) em bloco expansível com `rawExcerpt` e `confidence` (`low` destacado);
   - **`educations` não tem campo `location`** (decisão B4 — coluna reservada fora da Fase 1; nunca enviar `location` em patch/add de education, o servidor rejeita como chave desconhecida);
   - ações por item (quando `resume.status` ∈ `parsed|needs_review`): "Editar" (abre formulário; salvar → `update-item` com patch dos campos alterados, validando tipos/datas no cliente como UX), "Aceitar"/"Rejeitar" (`decide-item`; itens `pending` exigem uma decisão), "Remover" (`remove-item`, com confirmação);
   - adicionar item por seção (`add-item`) com formulário mínimo (campos obrigatórios da seção); `summary` só permite adicionar se ausente (erro `409 SUMMARY_EXISTS` ⇒ refetch + mensagem);
   - cada ação de mutação envia `PATCH /resumes/:id/review` com `expectedRevision = reviewRevision` atual e `operations` (uma ou mais, no máximo `MAX_REVIEW_OPERATIONS` = 100), em estado `saving` (desabilitar ações do item/global);
   - **regras de patch na UI:** campo ausente = inalterado; `null` limpa opcional; `''` em opcional equivale a limpar; datas são objetos completos (`{year, month?, day?, precision, raw?}`), nunca merge parcial; nunca enviar campos server-owned (`id`, `sourceRefs`, `origin`, `needsReview`, `decision`, `editedByUser`, `nameNormalized`, `languageNormalized`, `canonicalName`);
   - resposta 200 substitui todo o `ResumeReviewDto` local; erro `409 REVIEW_REVISION_CONFLICT` ⇒ refetch `GET /resumes/:id`, toast "O currículo foi alterado em outra aba; dados recarregados. Refaça a alteração." e descartar a edição pendente; erro `400 VALIDATION_ERROR` ⇒ exibir issues junto ao formulário (paths `operations[i]...`), manter edição; `404 REVIEW_ITEM_NOT_FOUND` ⇒ refetch + mensagem; `409 SUMMARY_EXISTS` ⇒ refetch + mensagem; `409 RESUME_ALREADY_CONFIRMED`/`RESUME_STATE_INVALID` ⇒ refetch e atualizar estado.
4. **Barra de confirmação** (quando status `parsed|needs_review` e `review` presente):
   - resumo de pendências: itens `decision==='pending'`, `profile.decision==='pending'`, warnings não reconhecidos (`parsedResume.warnings.length > 0 && !review.warningsAcknowledged`), e pendências de campos (ex.: `fullName`/`email` vazios ou email inválido) como dica;
   - botão "Confirmar currículo" habilitado somente quando não há pendências visíveis (servidor revalida); texto de ajuda quando desabilitado ("Aceite/rejeite itens marcados para revisão…");
   - ao clicar: `POST /resumes/:id/confirm` `{expectedRevision}`; estado `confirming`; sucesso 200 ⇒ atualizar DTO/estado (status "Confirmado", controles de edição desabilitados, banner "Currículo confirmado. Dados do perfil atualizados."); `409 REVIEW_INCOMPLETE` ⇒ exibir `details` (`profilePending`, `pendingItems` com `section`/`itemId`, `warningsUnacknowledged`, `issues` com `path`/`code`/`message`) e atualizar pendências; `409 DUPLICATE_CANONICAL_ITEM` ⇒ mensagem "Há itens duplicados em {section}; remova ou ajuste antes de confirmar." (destacar `itemIds`); `409 PROFILE_EMAIL_CONFLICT` ⇒ "Este e-mail já está associado a outro perfil."; `409 REVIEW_REVISION_CONFLICT` ⇒ refetch + toast; `409 RESUME_STATE_INVALID` ⇒ refetch + mensagem; outros erros ⇒ banner.
   - **Idempotência (B5):** confirm **não incrementa** `reviewRevision`; se o usuário repetir o clique após sucesso (ex.: timeout de rede com resposta perdida), a UI deve refazer `GET /resumes/:id` antes de reenviar se o status local não estiver atualizado; um retry com o mesmo `expectedRevision` em currículo `confirmed` responde 200 sem efeitos (UI trata como sucesso).
5. **Confirmado (`resume.status==='confirmed'`)**: renderização em modo somente leitura (sem editar/adicionar/remover/confirmar; exibir "Revisão concluída"), mantendo avisos/procedência visíveis; upload de nova versão continua disponível. PATCH em confirmado retorna `409 RESUME_ALREADY_CONFIRMED` (UI não deve enviar).

### 3.4 Histórico de versões
- `GET /resumes?page=1&pageSize=20` ao carregar `/resume` (e após upload/confirm); estados loading/erro/vazio (ocultar se vazio).
- Lista: `fileName`, status (badge PT-BR), `createdAt` (data/hora local formatada), `parsedAt?`, contagem de avisos (`warningsCount`); item clicável → `/resume/:id`; indicar a versão atual.
- Paginação mínima: botões "Anterior"/"Próxima" usando `meta.page/pageSize/total` (desabilitar nas bordas).

## 4. Tela `/settings`

- Carrega `GET /settings`; estados loading ("Carregando configurações…"), erro com retry, 401 banner.
- Formulário único com seções e todos os campos de `SettingsInput` (ou seja, `SettingsDto` **sem** `updatedAt`): `killSwitch`, `discovery`, `matching`, `apply`, `tailoring` — payload completo no `PUT` (`SettingsInputSchema` é estrito e sem defaults; campo ausente ⇒ 400):
  - **Geral**: `killSwitch` (toggle/checkbox; rótulo "Kill switch global").
  - **Descoberta**: `discovery.enabled`, `discovery.intervalMinutes` (número inteiro 5..1440).
  - **Matching**: 7 pesos (`required_skills`, `preferred_skills`, `experience_years`, `education`, `languages`, `location_workmode`, `certifications`) com passo 0.01 (0..1), indicador visual da soma e dica "A soma deve ser 1.0"; `eligibleThreshold`/`reviewThreshold` (inteiros 0..100) com dica "review ≤ eligible". Validação client-side é apenas UX; servidor decide.
  - **Aplicação**: `apply.mode` (select: manual / approved / auto; rótulos PT-BR), `apply.dailyLimit` (1..200), `apply.pausedQueues` (checkboxes das 5 filas: discover, analyze, tailor, apply, maintenance).
  - **Personalização (tailoring)**: `maxExperiences` (1..20), `maxBulletsPerExperience` (1..20), `maxSkillsListed` (1..100), `includeProjects`, `includeCertifications`, `orderExperiencesBy` (select recency / relevance). Defaults atuais: 4 / 4 / 20 / true / true / relevance.
- Botão "Salvar configurações" envia `PUT /settings` com `SettingsInput` completo (objeto sem `updatedAt`, todos os campos e pesos presentes); estado `saving` (botão desabilitado).
  - Sucesso 200: atualizar formulário com `SettingsDto` retornado, exibir `updatedAt` formatado e banner "Configurações salvas".
  - `400 VALIDATION_ERROR`: exibir issues por campo (`details.issues[].path`, incluindo paths aninhados como `matching.weights.required_skills`) + resumo; manter valores digitados.
  - `413 VALIDATION_ERROR` `BODY_TOO_LARGE` (corpo JSON > 1 MiB — não deve ocorrer no formulário normal): banner de requisição grande.
  - `500 CONFIG_INVALID`/`DB_ERROR`: banner de erro com mensagem e retry.
- Não há formulário de login; sem botão de resetar defaults na Fase 1 (usuário pode recarregar).

## 5. Estados transversais, saúde e mensagens

### 5.1 Indicador de saúde (opcional, L4)
- Consulta `GET /api/v1/health` (sem auth).
- `200` com `{data:{status:'ok', db:'ok'}}` ⇒ indicador "API/DB OK".
- `503` com `{data:{status:'degraded', db:'error'}}` ⇒ indicador "API/DB indisponível" (estado **degradado**, tratado pelo cliente como resposta de sucesso do health, **não** como erro genérico nem banner de token).
- Falha de rede/timeout ⇒ "API indisponível (sem conexão)".
- Nunca exibir `version` como segredo (é metadado); timestamp pode ser omitido da UI.

### 5.2 Mapa de erros e mensagens
- `UNAUTHORIZED` (`details.reason` `MISSING_TOKEN`/`INVALID_TOKEN`): "Token de acesso inválido ou ausente. Configure VITE_API_TOKEN conforme o README." (banner global).
- `NOT_FOUND`: `NO_RESUME`→estado vazio; `RESUME_NOT_FOUND`→"Versão do currículo não encontrada."; `REVIEW_ITEM_NOT_FOUND`→refetch + "Item não encontrado na revisão atual.".
- `CONFLICT`: mensagem por `details.reason` (tabela §3.2/§3.3): `RESUME_DUPLICATE`, `REVIEW_REVISION_CONFLICT`, `RESUME_ALREADY_CONFIRMED`, `RESUME_STATE_INVALID`, `REVIEW_INCOMPLETE`, `SUMMARY_EXISTS`, `DUPLICATE_CANONICAL_ITEM`, `PROFILE_EMAIL_CONFLICT`.
- `VALIDATION_ERROR`: issues por campo (`details.issues[].path/code/message`); `BODY_TOO_LARGE`→"Requisição muito grande."; `INVALID_JSON`→erro interno de cliente.
- `RESUME_FILE_TOO_LARGE`: "Arquivo maior que o limite de 5 MB (5 MiB)."; `RESUME_UNSUPPORTED_FORMAT`: "Formato não suportado. Envie PDF ou DOCX."; `RESUME_PARSE_FAILED`/`RESUME_EMPTY`: mensagens §3.2.
- `INTERNAL_ERROR`/`DB_ERROR`/`CONFIG_INVALID`: "Erro interno ao processar a solicitação. Verifique os serviços locais (Postgres/API).".
- Erro de rede/`fetch` rejeitado: "Não foi possível conectar à API local (http://127.0.0.1:3000).".
- Loading sempre visível em botões/áreas; desabilitar controles durante mutações (evita duplo envio).
- Acessibilidade básica: `<label htmlFor>` em todos os campos, botões com texto/`aria-label`, foco visível, mensagens de erro associadas ao campo, headings hierárquicos, contraste Tailwind padrão.

## 6. Critérios de aceite testáveis — T-0016

- [ ] **AC-UI-01 (bootstrap e viabilidade):** `apps/web` é scaffoldado com Vite + React + TS + Tailwind (a partir do placeholder atual — §1.1); `npm run -w apps/web build` e `npm run -w apps/web test` passam; proxy `/api` → `http://127.0.0.1:3000` configurado; `VITE_API_TOKEN` documentado em `.env.example`/README sem segredo real; navegação `/resume` e `/settings` funciona; nenhum import runtime de `@autojob/core` ou `@autojob/shared/logger` no bundle.
- [ ] **AC-UI-02 (vazio):** com `GET /resumes/current` 404 `NO_RESUME`, `/resume` exibe estado vazio com upload e não mostra erro genérico; registro legado sem `parsedResume`/`review` exibe aviso de legado sem ações de edição/confirm.
- [ ] **AC-UI-03 (upload):** selecionar PDF/DOCX e clicar importar envia multipart campo `file` com `Authorization: Bearer`; estado de upload visível; 201 leva ao detalhe com `ParsedResume` estruturado (contato, skills, experiências, educations sem `location`, etc.) e `warnings`/`needsReview` visíveis; nenhum conteúdo de CV é persistido em localStorage/sessionStorage/console.
- [ ] **AC-UI-04 (erros de upload):** 409 duplicate mostra mensagem e botão "Abrir versão existente" navegando para `/resume/:id` (`details.existingResumeOriginalId`); 413 `RESUME_FILE_TOO_LARGE` mostra limite de 5 MB (5 MiB); 415/422 (`PDF_ENCRYPTED`, `DOCX_LIMIT_EXCEEDED`, `RESUME_EMPTY` etc.)/400/401/5xx exibem mensagens correspondentes sem quebrar a tela; pré-checagem de extensão/5 MiB (`MAX_RESUME_FILE_BYTES`) atua no cliente.
- [ ] **AC-UI-05 (detalhe/revisão):** itens `needsReview` exibem badge e ações Aceitar/Rejeitar; `sourceRefs` são exibidos com `rawExcerpt`/`confidence` (low destacado); editar item envia `update-item` com `expectedRevision` correto e mostra estado atualizado após 200; `add-item` cria item "Adicionado por você"; `remove-item` remove com confirmação; `decide-profile`/`decide-item` refletem decisão; `education` não exibe nem envia `location`; itens `rejected` ficam visíveis como rejeitados.
- [ ] **AC-UI-06 (avisos):** warnings listados com código/mensagem/excerpt; checkbox "Revisei os avisos" envia imediatamente PATCH `acknowledge-warnings` (com `expectedRevision`) e reflete `warningsAcknowledged: true`; após `true` o checkbox fica desabilitado.
- [ ] **AC-UI-07 (conflito e validação de revisão):** simular 409 `REVIEW_REVISION_CONFLICT` ⇒ UI refaz `GET /resumes/:id`, exibe toast e descarta edição pendente; 400 de validação exibe issues e mantém o formulário; 404 `REVIEW_ITEM_NOT_FOUND` refaz GET; 409 `SUMMARY_EXISTS` refaz GET + mensagem.
- [ ] **AC-UI-08 (links e datas — B7):** formulário de perfil aceita URL completa ou bare de domínio reconhecido (ex.: `linkedin.com/in/ana`), envia URL normalizada quando aplicável e exibe erro 400 para domínio não reconhecido/esquema inválido no campo do link; área de procedência mostra `parsedResume.contact.links` literais e `refs` sem alteração; datas são editadas como objeto completo (sem merge parcial) e erro de coerência (`endDate < startDate`/`expiresAt < issuedAt`) aparece no campo.
- [ ] **AC-UI-09 (confirmação e idempotência):** botão confirmar desabilitado com pendências visíveis; quando habilitado envia `POST /confirm {expectedRevision}`; sucesso mostra status "Confirmado" e bloqueia edição (estado `reviewRevision` inalterado); 409 `REVIEW_INCOMPLETE` mostra pendências (`profilePending`, `pendingItems`, `warningsUnacknowledged`, `issues`); 409 `DUPLICATE_CANONICAL_ITEM` e `PROFILE_EMAIL_CONFLICT` exibem mensagens específicas; retry de confirm em currículo já confirmado (mesma revisão) é tratado como sucesso (200); nenhum `PATCH` é enviado após confirmado.
- [ ] **AC-UI-10 (histórico):** lista de versões carrega de `GET /resumes`, mostra status/data/avisos, navega para `/resume/:id`, pagina com `meta`; estado vazio oculto/limpo.
- [ ] **AC-UI-11 (settings):** `GET /settings` popula todos os campos; salvar envia `PUT /settings` com `SettingsInput` completo **sem `updatedAt`**; sucesso atualiza `updatedAt` e mostra banner; 400 mapeia issues por campo (peso soma !=1, review > eligible, campo ausente etc.); indicador de soma dos pesos funciona; nenhum request usa `?token`.
- [ ] **AC-UI-12 (auth/erros/saúde):** 401 exibe banner de token (por `MISSING_TOKEN`/`INVALID_TOKEN`); erro de rede exibe mensagem de conexão; indicador de saúde trata 200 `ok` e 503 `{data:{status:'degraded'}}` sem banner de erro genérico; todos os textos/ações em PT-BR; nenhum token/currículo em console/log/URL.
- [ ] **AC-UI-13 (sem SSE):** a UI não abre `EventSource`, não chama `/api/v1/events` e não usa `?token`; atualização de estado ocorre por respostas REST/refetch/polling opcional (§2).
- [ ] **AC-UI-14 (testes):** testes de componentes (Vitest + @testing-library/react + jsdom) cobrindo estados vazio/legado/loading/erro, upload sucesso/erro (409/413/415/422), revisão (aceitar/editar/adicionar/remover/avisos/links/datas/confirmar), conflito 409 e 400, settings (carregar/salvar/erro 400), health 200/503, banner 401; mocks de `fetch` com fixtures sintéticas (sem CV real); cobertura `apps/web` >=70% (ADR-0004).

## 7. Estratégia de testes de UI

- Unit/componentes com Vitest + jsdom + `@testing-library/react` (`@testing-library/user-event` opcional), mockando `fetch` global com handlers determinísticos (fixtures JSON de `ResumeReviewDto`/`SettingsDto`/`HealthDto` sintéticas; sem MSW obrigatório).
- Cenários mínimos: render vazio (404), upload OK (verifica `FormData`/headers/envelope) e erros 409/413/415/422, detalhe com warnings/low confidence, PATCH com `expectedRevision` e tratamento 409/400/404, confirm OK/`REVIEW_INCOMPLETE`/retry idempotente, links bare/inválidos, education sem location, settings load/save e 400 com issues, health 200/503, banner 401.
- Opcional (não exigido para fechar T-0016): smoke E2E Playwright `@slow` com API real local e fixtures sintéticas; nunca currículo real no repo (usar `packages/core/src/resume/__fixtures__` ou gerar em teste).
- Verificações de privacidade: teste garante que nenhum `console.log`/`localStorage`/`sessionStorage` recebe conteúdo de CV (spy em `console`/`Storage`) e que nenhuma URL contém token.

## 8. Fora de escopo (T-0016) e riscos

- Fora de escopo: dashboard de vagas/candidaturas, SSE ao vivo, login/troca de token pela UI, exclusão de dados/LGPD, upload TXT, edição de ordem de itens, múltiplos perfis, tema/idioma alternativo, download de arquivos, desmarcar `warningsAcknowledged`.
- **R-UI-1 (viabilidade/scaffold — L6):** `apps/web` é placeholder sem Vite/React/Tailwind/router; T-0016 inclui scaffold completo (mais esforço do que uma tela sobre base existente). Mitigação: AC-UI-01 e tarefa de scaffold explícita na delegação; não é bloqueio da API (T-0015).
- **R-UI-2 (sem SSE):** UI não recebe eventos em tempo real; mudanças feitas em outra aba só aparecem via refetch/polling e são protegidas pelo `review_revision` (409 `REVIEW_REVISION_CONFLICT`).
- **R-UI-3 (token no browser):** `VITE_API_TOKEN` é embutido no bundle de dev local; aceitável para app local single-user (ADR-0005), nunca usar build público.
