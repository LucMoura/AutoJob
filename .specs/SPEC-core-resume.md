# SPEC-core-resume — Contratos de CV: ParsedResume, TailoringPlan, IntegrityCheck

- **Spec-Version:** 1.1.1 (alinhamento ao contrato implementado em shared)
- **Status:** Aprovada (base para Fase 1)
- **Owner:** architect
- **Módulo:** `packages/core/resume` (+ consumo por `apps/api`, `apps/worker`, `packages/db`, `apps/web` type-only via `@autojob/shared`)
- **Depende de:** ADR-0001 (camadas), ADR-0002 (schema/nomes), ADR-0004 (erros/testes), **ADR-0005**; `SPEC-shared-types-and-events` v1.1.0 (enums/tipos compartilhados), `SPEC-db-schema-initial` v1.1.0 (persistência)
- **Regra de ouro:** personalização = **selecionar / reordenar / destacar / truncar** informações reais. Nunca gerar, reescrever ou inferir conteúdo novo. Sem IA/LLM em runtime.

**Nota de emenda (v1.1.0, 2026-12-28):** resolve a auditoria da Fase 1 (B1–B7, M1–M12, L1–L6). Mudanças: (a) **tipos do CV movidos** para `@autojob/shared/src/resume.ts` (M1) com re-export em `@autojob/core` (mesmos nomes/exports; sem runtime novo); (b) `sourceFile.path` passa a ser **relativo POSIX ao storage root** (`resumes/original/<id>.<ext>`, sem `storage/` — M3); (c) defaults de `TailoringRuleConfig` alinhados à fonte única `DEFAULT_TAILORING_CONFIG` de `@autojob/shared` (M2 — `maxExperiences=4`, `maxSkillsListed=20`); (d) documentação dos campos aditivos já emitidos pelo parser (`needsReview`, `nameNormalized`, `languageNormalized`, códigos de warning estendidos) e `RESUME_SCHEMA_VERSION='1.1.0'` / `PARSER_VERSION='0.1.0'`; (e) §7 formato/limites de extração da Fase 1 (M11); (f) §10 separa `VALIDATION_ERROR` (valor/contrato `ParsedResume`) de `CONFIG_INVALID` (estado persistido `parsed_data` — B6). Nenhum contrato/export é removido ou renomeado.

**Nota de emenda (v1.1.1, 2026-12-30):** alinhamento contratual §4/§5 ao shape real implementado em `packages/shared/src/tailoring.ts` (fonte canônica) e `packages/core` (T-0017/QA drift). Sem mudança de semântica nem de código: (a) `select` usa `reason { matchedRequirements[], relevanceScore }` (sem `include`); (b) `reorder` usa `orderedIds` (não `order`); (c) `truncate` sem `keepOrder` (ordem original é invariante implícita de TP-2); (d) `IntegrityCheck` reflete shape real `{ok, tailoredResumeId, planHash, templateId, templateVersion, checkedAt, checkerVersion, violations}` (sem `schemaVersion`/`stats`; template versionado explícito); (e) `IntegrityViolation` reflete shape real `{code, message, path?, expected?, found?}` (diagnóstico estruturado, passthrough). Invariantes IC-1/TP-1..3 preservados.

---

## 1. Tipos primitivos compartilhados

```ts
// Tipos type-only localizados em packages/shared/src/resume.ts (PR-1; M1) e re-exportados
// por @autojob/core (packages/core/src/resume/parser/types.ts — PR-3), mantendo os mesmos
// nomes/exports públicos. Lista completa movida: PartialDate, SourceRef, SpecParseWarningCode,
// ExtendedParseWarningCode, ParseWarningCode, ParseWarning, ParsedSkill, ParsedExperience,
// ParsedEducation, ParsedCertification, ParsedLanguage, ParsedProject, ParsedContactLink,
// ParsedContact, ResumeLanguage, ResumeMimeType, ParsedResumeSourceFile, ParsedResume,
// SkillDictionaryEntry, ParseResumeInput, ParseResumeOptions.
// Enum schemas/literals (Confidence, DatePrecision, ResumeSection, SkillLevel,
// LanguageProficiency) vêm de @autojob/shared (enums.ts; §1 de SPEC-shared).
// PARSER_VERSION e RESUME_SCHEMA_VERSION continuam constantes runtime em @autojob/core.

type Confidence = 'high' | 'medium' | 'low';
type DatePrecision = 'day' | 'month' | 'year';

/** Data parcial normalizada (CVs frequentemente omitem dia/mês). */
interface PartialDate {
  year: number;             // 1900..currentYear+1
  month?: number;           // 1..12
  day?: number;             // 1..31
  precision: DatePrecision; // o que o texto original realmente afirmava
  raw: string;              // trecho original, ex.: "mar/2021", "2021"
}

/** Procedência de um dado extraído (rastreabilidade anti-invenção). */
interface SourceRef {
  resumeOriginalId: string;   // uuid
  section: ResumeSection;     // onde estava
  rawExcerpt: string;         // trecho literal do texto extraído (não vazio)
  charStart?: number;         // offset no raw_text (quando disponível)
  charEnd?: number;
  confidence: Confidence;
}

// ResumeSection: enum canônico em SPEC-shared-types-and-events §1 (não duplicar).
```

**Invariante SR-1:** todo campo estruturado produzido pelo parser carrega ≥1 `SourceRef` com `rawExcerpt` literal encontrado no texto do arquivo. Campo sem procedência **não é emitido** (vira `ParseWarning`).

---

## 2. ParsedResume (saída do parsing)

```ts
interface ParsedResume {
  schemaVersion: string;         // RESUME_SCHEMA_VERSION atual = "1.1.0" (major 1; §10)
  parserVersion: string;         // PARSER_VERSION semver do parser ("0.1.0"; reprodutibilidade)
  sourceFile: {
    path: string;                // relativo POSIX ao storage root: "resumes/original/<id>.<ext>" (sem prefixo storage/ — M3)
    hash: string;                // sha256 do arquivo
    mimeType: 'application/pdf'
      | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      | 'text/plain';            // text/plain reservado (upload TXT fora da Fase 1)
    sizeBytes: number;
  };
  parsedAt: string;              // ISO-8601 UTC (clock injetável/override de teste)
  language: 'pt-BR' | 'en' | 'es' | 'unknown'; // detectado por heurística de stopwords (determinística)

  contact: ParsedContact;        // { fullName?, email?, phone?, location?, links: ParsedContactLink[] (literal do CV), refs: SourceRef[] }

  summary?: { text: string; ref: SourceRef };

  skills: ParsedSkill[];
  experiences: ParsedExperience[];
  educations: ParsedEducation[];
  certifications: ParsedCertification[];
  languages: ParsedLanguage[];
  projects: ParsedProject[];

  warnings: ParseWarning[];      // campos ignorados/ambíguos (revisão humana)
  needsReview: boolean;          // aditivo: true se há warnings, ref confidence='low' ou item com needsReview=true
  stats: { pageCount?: number; wordCount: number; sectionCount: number };
}

interface ParsedContactLink { label?: string; url: string; } // `url` é o literal extraído (normalização só em review.profile.links — B7)

interface ParsedSkill {
  name: string;                  // como aparece no CV (após N-5)
  nameNormalized?: string;       // aditivo: N-CMP(name); chave derivada (dedupe/unique), nunca substitui o literal
  canonicalName?: string;        // nome canônico da taxonomia (SPEC-core-matching §2); ausente sem dicionário
  level?: SkillLevel;            // só se afirmado explicitamente no texto
  refs: SourceRef[];
}
type SkillLevel = 'basic' | 'intermediate' | 'advanced' | 'expert';

interface ParsedExperience {
  company: string;
  role: string;
  location?: string;
  startDate?: PartialDate;
  endDate?: PartialDate;         // ausente + isCurrent=true => "atual"
  isCurrent: boolean;            // apenas se o texto afirma (ex.: "atual", "present")
  bullets: string[];             // descrições literais (sem reescrita)
  skillsMentioned: string[];     // skills da taxonomia encontradas NESTE texto (vazio sem dicionário)
  needsReview?: boolean;         // aditivo: ambiguidade/baixa confiança detectada no item
  refs: SourceRef[];
}

interface ParsedEducation {
  institution: string;
  degree?: string;               // ex.: "Bacharelado", "Técnico", "MBA"
  fieldOfStudy?: string;
  startDate?: PartialDate;
  endDate?: PartialDate;
  needsReview?: boolean;         // aditivo
  refs: SourceRef[];
}

interface ParsedCertification {
  name: string;
  issuer?: string;
  issuedAt?: PartialDate;
  expiresAt?: PartialDate;
  credentialId?: string;         // só se literal no texto
  needsReview?: boolean;         // aditivo
  refs: SourceRef[];
}

interface ParsedLanguage {
  language: string;              // ex.: "Inglês"
  languageNormalized?: string;   // aditivo: N-CMP(language); chave derivada
  proficiency?: LanguageProficiency; // só se afirmado explicitamente
  refs: SourceRef[];
}
// LanguageProficiency definido em SPEC-shared-types-and-events

interface ParsedProject {
  name: string;
  description?: string;          // literal
  url?: string;
  startDate?: PartialDate;
  endDate?: PartialDate;
  skillsMentioned: string[];
  needsReview?: boolean;         // aditivo
  refs: SourceRef[];
}

interface ParseWarning {
  code: ParseWarningCode;
  message: string;               // PT-BR, para exibição na revisão
  section?: ResumeSection;
  rawExcerpt?: string;
}
// SpecParseWarningCode (base):
type SpecParseWarningCode =
  | 'SECTION_UNRECOGNIZED'   // bloco de texto não mapeado a nenhuma seção
  | 'DATE_AMBIGUOUS'         // ex.: "03/04" sem ano
  | 'FIELD_WITHOUT_SOURCE'   // candidato a campo sem procedência (descartado)
  | 'DUPLICATE_ENTRY_MERGED' // item duplicado mesclado
  | 'ENCODING_FALLBACK';     // texto re-decodido com encoding alternativo
// ExtendedParseWarningCode (aditivo, já emitido pelo parser — §10):
type ExtendedParseWarningCode =
  | 'ITEM_WITHOUT_DATES'     // experiência/formação/projeto sem qualquer data
  | 'FIELD_AMBIGUOUS'        // campo emitido com interpretação ambígua (revisão manual)
  | 'INVALID_FIELD_DISCARDED'; // candidato rejeitado por validação (N-6)
type ParseWarningCode = SpecParseWarningCode | ExtendedParseWarningCode;
```

**Nota (M1):** os tipos acima (incluindo `ParsedContact`, `ParsedContactLink`, `ResumeLanguage`, `ResumeMimeType`, `ParsedResumeSourceFile`, `SkillDictionaryEntry`, `ParseResumeInput`, `ParseResumeOptions`) vivem em `packages/shared/src/resume.ts` (PR-1) e são re-exportados sem alteração por `@autojob/core` (PR-3), para que API/UI consumam os contratos sem runtime do parser. `ParsedResumeSchema`/`SourceRefSchema`/`PartialDateSchema` em `resume.ts` validam os campos e usam `.passthrough()` em objetos (forward-compat).

### 2.1 Regras de normalização (determinísticas)

| Regra | Descrição |
|---|---|---|
| N-1 datas | `MM/YYYY`, `mes/YYYY`, `YYYY` → `PartialDate` com `precision` correta. Nada de assumir dia=01. |
| N-2 skills | `name` mantém o literal (como no CV, após N-5). `canonicalName` vem **somente** do dicionário da taxonomia (match exato/sinônimo via normalização de comparação N-CMP). Sem "adivinhação" de skill não listada. O modelo canônico persiste `name` literal + `name_normalized` derivado (N-CMP) para unique/matching (SPEC-db `skill`). |
| N-3 dedupe interna | skills repetidas (mesmo `canonicalName` ou mesmo `name_normalized` por N-CMP) são mescladas unindo `refs` + warning `DUPLICATE_ENTRY_MERGED`. |
| N-4 ordenação | `experiences`/`educations` ordenadas por `startDate` desc (nulls por último); estável (ties mantêm ordem do documento). |
| N-5 textos (preservação) | Apenas trim, colapso de espaços e remoção de caracteres de controle. **Proibido** reescrever, resumir ou corrigir gramática. `name` literal de skill/idioma é preservado com N-5 (não lowercased). |
| N-CMP normalização de comparação (determinística) | `casefold/lowercase` + remoção de acentos/diacríticos + N-5 (trim/collapse/control chars). Usada para dedupe, unique (`name_normalized`/`language_normalized`), matching e comparações de identidade. **Não** substitui o literal armazenado. |
| N-6 contato | email/telefone/URL validados por regex; inválido ⇒ `ParseWarning` + campo não emitido. |

### 2.2 Fluxo de revisão

`ParsedResume` é **proposta**. O usuário revisa/edita no dashboard; após confirmação, os itens viram dados canônicos do `profile` (tabelas `skill`, `experience`, … — ver SPEC-db-schema-initial). Itens com `confidence: 'low'` (`needsReview`) exigem decisão explícita na revisão e warnings exigem reconhecimento (`warningsAcknowledged`) — contrato operacional na Fase 1 em `SPEC-api-profile-resume` §4.8/§4.9 e `SPEC-ui-profile-resume` §3.3. O matching/tailoring usam **somente** dados canônicos confirmados.

---

## 3. Estruturas canônicas (pós-revisão)

Cada entidade canônica (persistida) mantém procedência:

```ts
interface CanonicalItemBase {
  id: string;                    // uuid (DB)
  profileId: string;
  resumeOriginalId?: string;     // null apenas para item criado manualmente pelo usuário
  editedByUser: boolean;         // true => texto veio/foi ajustado na revisão
  sourceRefs: SourceRef[];       // vazio só se criado manualmente (flag acima)
  createdAt: string; updatedAt: string;
}
// skill/experience/education/certification/language/project/summary_variant estendem a base
// com os mesmos campos de Parsed* (sem confidence por campo). summary_variant: { text: string; isPrimary: boolean }.
```

**Invariante CV-1 (anti-invenção/procedência):** item canônico com `editedByUser=false` mantém texto literal preservado (após N-5) rastreável ao `SourceRef.rawExcerpt` do mesmo item/seção; comparação de igualdade textual usa N-5. Para campos com identidade normalizada (`skill.name_normalized`, `language.language_normalized`), o valor é **derivado determinístico** (N-CMP) do literal — nunca inventado — e o literal `name`/`language` permanece preservado. A checagem de integridade (§5) compara conteúdo renderizado contra o canônico literal (N-5), não contra a forma normalizada.

---

## 4. TailoringPlan

Plano determinístico de personalização para uma vaga. **Não contém texto gerado** — apenas operações sobre itens existentes.

```ts
interface TailoringPlan {
  schemaVersion: '1.0.0';       // literal
  planId: string;                // uuid
  resumeOriginalId: string;      // uuid
  profileId: string;             // uuid
  jobId: string;                 // uuid
  jobAnalysisId: string;         // uuid — análise que motivou o plano
  template: { id: string; version: string }; // §6
  operations: TailoringOperation[];
  inputsHash: string;            // sha256 (canonical JSON) dos inputs determinísticos
  planHash: string;              // sha256 (canonical JSON de operations+template) — reprodutibilidade
  createdAt: string;             // ISO-8601 UTC (com offset)
}
// Shape versionado/persistido: leitura tolerante (passthrough) para forward-compat (EV-1/EN-1).

type TailoringSelectReason = {
  matchedRequirements: string[]; // ids/valores canônicos dos requisitos atendidos pelo item
  relevanceScore: number;        // score determinístico de relevância do item
};

type TailoringOperation =
  | { op: 'select'; section: ResumeSection; itemId: string; reason: TailoringSelectReason }
  | { op: 'reorder'; section: ResumeSection; orderedIds: string[] /* itemIds, ordem final */ }
  | { op: 'highlight'; section: ResumeSection; itemId: string; mode: 'bold' | 'top-of-section' }
  | { op: 'truncate'; section: ResumeSection; itemId: string; maxBullets: number /* >= 0; mantém ordem original das bullets (TP-2) */ }
  | { op: 'set-summary-variant'; summaryVariantId: string }; // seleciona UMA summary_variant canônica existente do perfil (SPEC-db §2.3)

interface TailoringRuleConfig {           // configurável em settings (SPEC-db §settings); tipo compartilhado TailoringConfig
  maxExperiences: number;                 // default 4
  maxBulletsPerExperience: number;        // default 4
  maxSkillsListed: number;                // default 20
  includeProjects: boolean;               // default true
  includeCertifications: boolean;         // default true
  orderExperiencesBy: 'recency' | 'relevance'; // default 'relevance' (relevance = score por item, §4.1)
}
```
- **Fonte única dos defaults (M2):** `DEFAULT_TAILORING_CONFIG` (e `DEFAULT_SETTINGS`) em `@autojob/shared` (`schemas.ts`) — valores atuais `{ maxExperiences: 4, maxBulletsPerExperience: 4, maxSkillsListed: 20, includeProjects: true, includeCertifications: true, orderExperiencesBy: 'relevance' }`. Este contrato e o seed/migração do DB devem referenciar/testar contra esses objetos (sem literais divergentes). `TailoringRuleConfig` é estruturalmente igual ao tipo `TailoringConfig` inferido de `TailoringConfigSchema` em `packages/shared`.
- **Fonte canônica do shape (v1.1.1):** `packages/shared/src/tailoring.ts` (`TailoringPlanSchema` / `TailoringOperationSchema`, zod). Esta seção espelha esse contrato; em caso de divergência, o shared prevalece.

### 4.1 Geração do plano (algoritmo determinístico)

1. Entrada: itens canônicos confirmados + `MatchResult` (SPEC-core-matching) + `TailoringRuleConfig`.
2. `select`: inclui itens ligados a requisitos `matched`/`partial`; para os demais, aplica cortes por config (nunca remove contato/educação obrigatória).
3. `reorder`: experiências por relevância = contagem de requisitos atendidos por `skillsMentioned` do item (tie-break: mais recente).
4. `highlight`: skills/bullets com `canonicalName` ∈ requisitos `required` da vaga.
5. `truncate`: respeita `maxBullets`, mantendo as bullets que citam skills requeridas (as demais em ordem original).
6. Saída idempotente: **mesmos inputs ⇒ mesmo `planHash`** (sem datas/aleatoriedade dentro de `operations`).

### 4.2 Restrições duras

- TP-1: toda operação referencia `itemId`/`summaryVariantId` existente no perfil. Plano com id órfão ⇒ inválido (`RESUME_INTEGRITY_VIOLATION` na validação).
- TP-2: nenhuma operação cria ou modifica texto. `truncate` só remove bullets inteiras.
- TP-3: `set-summary-variant` só seleciona `summary_variant` canônica existente (`id` de `summary_variant`, texto já existente/importado/confirmado pelo usuário). Se não houver, operação omitida (nunca gerar resumo).

---

## 5. IntegrityCheck (anti-invenção)

Executado **antes** de marcar `tailored_resume` como `validated` e **antes** de qualquer candidatura.

```ts
interface IntegrityCheck {
  ok: boolean;
  tailoredResumeId: string;      // uuid
  planHash: string;              // sha256 do plano (deve bater com o documento)
  templateId: string;            // template efetivamente renderizado
  templateVersion: string;       // versão efetivamente renderizada
  checkedAt: string;             // ISO-8601 UTC (com offset)
  checkerVersion: string;        // versão do verificador (reprodutibilidade)
  violations: IntegrityViolation[];
}
// Shape versionado/persistido: leitura tolerante (passthrough) para forward-compat (EV-1/EN-1).

interface IntegrityViolation {
  code: IntegrityViolationCode;
  message: string;               // PT-BR
  path?: string;                 // caminho lógico do campo/item (ex.: "experiences[0].bullets[1]")
  expected?: unknown;            // valor esperado (canônico/plano/template)
  found?: unknown;               // valor encontrado (renderizado/documento)
}
// Shape versionado/persistido: leitura tolerante (passthrough) para forward-compat.

type IntegrityViolationCode =
  | 'UNSOURCED_ITEM'        // item renderizado sem sourceRef/canônico correspondente
  | 'TEXT_ALTERED'          // texto renderizado != texto canônico (após normalização N-5)
  | 'DATE_MISMATCH'         // data renderizada difere da canônica
  | 'INVENTED_SKILL'        // skill no documento não existe nos dados confirmados
  | 'INVENTED_CERTIFICATION'
  | 'PLAN_HASH_MISMATCH'    // documento não corresponde ao plano registrado
  | 'TEMPLATE_MISMATCH'     // template/version renderizados != registrados
  | 'ORPHAN_ITEM_ID';       // operação referencia itemId inexistente
```
- **Fonte canônica do shape (v1.1.1):** `packages/shared/src/tailoring.ts` (`IntegrityCheckSchema` / `IntegrityViolationSchema`, zod). Esta seção espelha esse contrato; em caso de divergência, o shared prevalece.

### 5.1 Algoritmo (determinístico)

1. Extrair texto do documento gerado (mesmo extrator do parsing: pdf-parse/mammoth).
2. Para cada item renderizado, localizar item canônico por `itemId` (marcado no plano) e comparar texto/data **após normalização N-5** (preservação literal) — igualdade estrita, sem fuzzy. Para skills/idiomas, a comparação anti-invenção usa o `name`/`language` literal canônico (N-5); `name_normalized`/`language_normalized` são apenas chaves derivadas de dedupe/matching (N-CMP) e não autorizam substituição de texto.
3. Verificar `planHash`, `templateId` e `templateVersion` registrados vs. executados.
4. Qualquer violação ⇒ `ok=false`; o documento **não** pode ser usado em candidatura; status `tailored_resume = 'failed'`.

**Invariante IC-1:** `application` só pode referenciar `tailored_resume` com `status='validated'` e `integrity_check.ok=true` (reforçado na camada de aplicação + evento `resume.integrity_failed`).

---

## 6. Templates e versionamento

```ts
interface TemplateDescriptor {
  id: string;                    // ex.: "classic"
  name: string;                  // exibição
  version: string;               // semver ("1.2.0")
  format: 'docx' | 'pdf';        // pdf gerado via DOCX → LibreOffice (stack PROJECT.md)
  templateFilePath: string;      // packages/core/resume/templates/<id>@<version>.docx
  variables: string[];           // placeholders suportados (ex.: {{fullName}}, {{skills}})
  changelog?: string;
}
```

- TV-1: templates são arquivos versionados no repo; `id@version` imutável após release (mudança ⇒ bump de versão).
- TV-2: `tailored_resume` registra `template_id`, `template_version`, `plan_hash`, `parser/checker versions` ⇒ reprodução auditável do documento.
- TV-3: renderização é determinística no **conteúdo** (texto/ordem). Metadados de arquivo (data de criação) podem variar; a auditoria usa `file_hash` registrado no primeiro render como referência.
- TV-4: renderer substitui apenas placeholders por conteúdo canônico selecionado no plano. Sem lógica de texto no template.

---

## 7. Erros (AppError — catálogo em SPEC-shared §6)

| code | status | retryable | quando |
|---|---|---|---|
| `RESUME_UNSUPPORTED_FORMAT` | 415 | false | extensão/MIME/magic bytes fora do suportado (Fase 1: somente PDF/DOCX; `text/plain`/TXT reservado para fase futura) |
| `RESUME_FILE_TOO_LARGE` | 413 | false | **upload** acima de `MAX_RESUME_FILE_BYTES` (5 MiB fixo; usado pela API — ver SPEC-shared §6) |
| `RESUME_PARSE_FAILED` | 422 | false | extrator falhou, arquivo inválido/protegido/acima dos limites ou parser falhou (motivo em `details.reason`: `PDF_ENCRYPTED`/`PDF_TOO_MANY_PAGES`/`PDF_INVALID`/`DOCX_INVALID`/`DOCX_LIMIT_EXCEEDED`/`EXTRACTION_FAILED`/`PARSER_FAILED`) |
| `RESUME_EMPTY` | 422 | false | nenhum conteúdo extraído (`details.reason:'NO_TEXT'`) |
| `RESUME_INTEGRITY_VIOLATION` | 422 | false | IntegrityCheck `ok=false` usado em fluxo que exige validado |
| `RESUME_NOT_CONFIRMED` | 409 | false | tailoring/matching sobre perfil sem revisão confirmada |
| `TEMPLATE_NOT_FOUND` | 500 | false | `id@version` inexistente |
| `TEMPLATE_RENDER_FAILED` | 500 | true | falha de renderer/LibreOffice (transiente) |

`details` obrigatório com `{ planHash?, violations? | parserVersion, excerpt? }` — **sem** conteúdo integral do CV além do trecho mínimo (privacidade, ADR-0004 §6). Em respostas HTTP de upload/parse (`apps/api`), `details` nunca inclui `excerpt`/texto; apenas `reason`/contagens (SPEC-api-profile-resume §5.6).

### 7.1 Extração de arquivo na Fase 1 (M11)

| Item | Contrato |
|---|---|
| PDF | `extractPdfText(buffer, { maxPdfPages })` — default/máx. Fase 1 **200 páginas** (`MAX_RESUME_PDF_PAGES`); PDF protegido por senha (`PasswordException`), inválido ou acima do limite lança erro; a API mapeia para `RESUME_PARSE_FAILED` (`PDF_ENCRYPTED`/`PDF_TOO_MANY_PAGES`/`PDF_INVALID`) sem expor mensagem da lib; PDF só imagem (texto vazio após N-5) ⇒ `RESUME_EMPTY {reason:'NO_TEXT'}`. |
| DOCX | `extractDocxText(buffer)` — DOCX corrompido/leitura falhou ⇒ `RESUME_PARSE_FAILED {reason:'DOCX_INVALID'}`. **Guarda zip** (antes de chamar o extrator, em `apps/api` na Fase 1): diretório central com ≤ `MAX_DOCX_ENTRIES` (500) entradas, ≤ `MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES` (10 MiB) por entrada descompactada, ≤ `MAX_DOCX_TOTAL_UNCOMPRESSED_BYTES` (50 MiB) total, razão ≤ `MAX_DOCX_COMPRESSION_RATIO` (100), sem `compressedSize=0` com `uncompressedSize>0`, sem ZIP64, e exige `word/document.xml`; violação de limite ⇒ `RESUME_PARSE_FAILED {reason:'DOCX_LIMIT_EXCEEDED'}`. ZIP inválido/sem `word/document.xml` ⇒ `415 RESUME_UNSUPPORTED_FORMAT {reason:'MAGIC_BYTES'}` na API. |
| Falha genérica | Qualquer outra exceção de extração/parser ⇒ `RESUME_PARSE_FAILED` 422 (`EXTRACTION_FAILED`/`PARSER_FAILED`) sem vazar mensagem/cause. |
| Contrato de erro tipado | Extratores atuais lançam `Error` genérico com mensagens distintas (senha/limite de páginas); a API faz o mapeamento por contrato documentado (testes cobrem). Migração para erros tipados no core é recomendada em refatoração futura (sem quebra deste contrato). |
| Formatos/limites fixos | `MAX_RESUME_FILE_BYTES = 5 * 1024 * 1024` (5 MiB, sem override por env na Fase 1), `MAX_JSON_BODY_BYTES = 1 MiB`, constantes em `@autojob/shared/src/constants.ts` (SPEC-api §1.6). |

---

## 8. Exemplo mínimo (trecho de ParsedResume)

```json
{
  "schemaVersion": "1.1.0",
  "parserVersion": "0.1.0",
  "sourceFile": { "path": "resumes/original/9f1c….pdf", "hash": "ab12…", "mimeType": "application/pdf", "sizeBytes": 182334 },
  "parsedAt": "2026-12-28T12:00:00.000Z",
  "language": "pt-BR",
  "contact": {
    "fullName": "Ana Exemplo",
    "email": "ana@exemplo.dev",
    "links": [{ "label": "LinkedIn", "url": "https://linkedin.com/in/anaexemplo" }],
    "refs": [{ "resumeOriginalId": "9f1c…", "section": "contact", "rawExcerpt": "Ana Exemplo — ana@exemplo.dev", "confidence": "high" }]
  },
  "skills": [
    { "name": "Typescript", "canonicalName": "typescript", "refs": [{ "resumeOriginalId": "9f1c…", "section": "skills", "rawExcerpt": "Typescript", "confidence": "high" }] }
  ],
  "experiences": [
    {
      "company": "Acme", "role": "Dev Backend", "isCurrent": true,
      "startDate": { "year": 2023, "month": 4, "precision": "month", "raw": "abr/2023" },
      "bullets": ["API REST em Node.js e PostgreSQL"],
      "skillsMentioned": ["node.js", "postgresql"],
      "refs": [{ "resumeOriginalId": "9f1c…", "section": "experience", "rawExcerpt": "Acme — Dev Backend — abr/2023 - atual", "confidence": "high" }]
    }
  ],
  "warnings": [{ "code": "SECTION_UNRECOGNIZED", "message": "Seção 'Voluntariado' não mapeada; conteúdo ignorado.", "rawExcerpt": "Voluntariado…" }],
  "needsReview": true,
  "stats": { "pageCount": 2, "wordCount": 611, "sectionCount": 6 }
}
```

---

## 9. Invariantes (resumo)

| # | Invariante |
|---|---|
| SR-1 | Campo estruturado só existe com `SourceRef.rawExcerpt` literal |
| CV-1 | Item canônico não editado == trecho original normalizado |
| TP-1/2/3 | Plano referencia itens reais; só seleciona/reordena/destaca/trunca; nunca gera texto |
| IC-1 | Candidatura exige `tailored_resume.status='validated'` com `IntegrityCheck.ok=true` |
| TV-2 | Documento gerado é reproduzível a partir de (inputsHash, planHash, template@version, parserVersion) |

## 10. Compatibilidade

- Mudanças **aditivas** (campos opcionais, novos códigos de warning/violation): bump minor do `schemaVersion`; consumidores ignoram campos desconhecidos. Estado atual: `RESUME_SCHEMA_VERSION='1.1.0'` e `PARSER_VERSION='0.1.0'` (campos aditivos `needsReview`, `nameNormalized`, `languageNormalized`, `ExtendedParseWarningCode`). `ResumeDraftData.schemaVersion` (envelope de `parsed_data`) é `'1.0.0'` (major 1), independente.
- Mudanças **quebram** parsing/planos existentes (renomear campos, mudar semântica de hash): bump major + ADR + migração de dados (`parserVersion`/`planHash` antigos permanecem válidos como registro histórico).
- **Schema major desconhecido (B6 — separação de erros):**
  - `ParsedResume` validado como **valor/contrato em memória** (saída do parser, testes, validações de contrato) com `schemaVersion` fora de semver ou major ≠ 1 ⇒ `ResumeError` `VALIDATION_ERROR` (**400**) `details:{ schemaVersion, supportedMajor: 1 }` (rejeição explícita, nunca parse parcial silencioso). Helper `assertSupportedParsedResumeSchemaVersion(schemaVersion)` no core/shared.
  - **Estado persistido** `resume_original.parsed_data` (envelope `ResumeDraftData` ou `parsedResume` embutido) corrompido ou com major desconhecido ⇒ `CONFIG_INVALID` (**500**) com `details.reason` `DRAFT_INVALID`/`DRAFT_SCHEMA_UNSUPPORTED` (tratado na API — SPEC-api-profile-resume §3.6). `CONFIG_INVALID` nunca é usado para body de request.

## 11. Testabilidade (ADR-0004)

- Fixtures: corpus de CVs **sintéticos** em `packages/core/test/fixtures/resumes/` (pdf/docx/txt + esperados JSON) antes da Fase 1 (T-0013/T-0014/T-0018).
- Cobertura mínima 90% (lines/branches) em `packages/core/resume`.
- Testes de integridade: gerar plano → renderizar → IntegrityCheck deve passar; mutações forjadas (adicionar skill, alterar data) devem produzir os codes de violação correspondentes.
