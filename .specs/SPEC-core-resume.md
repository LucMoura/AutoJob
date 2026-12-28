# SPEC-core-resume — Contratos de CV: ParsedResume, TailoringPlan, IntegrityCheck

- **Spec-Version:** 1.0.0
- **Status:** Aprovada (base para Fase 1)
- **Owner:** architect
- **Módulo:** `packages/core/resume` (+ consumo por `apps/api`, `apps/worker`, `packages/db`)
- **Depende de:** ADR-0001 (camadas), ADR-0002 (schema/nomes), ADR-0004 (erros/testes); `SPEC-shared-types-and-events` (enums), `SPEC-db-schema-initial` (persistência)
- **Regra de ouro:** personalização = **selecionar / reordenar / destacar / truncar** informações reais. Nunca gerar, reescrever ou inferir conteúdo novo. Sem IA/LLM em runtime.

---

## 1. Tipos primitivos compartilhados

```ts
// packages/shared (zod é a fonte da verdade; tipos via z.infer)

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
  schemaVersion: string;         // ex.: "1.0.0"
  parserVersion: string;         // versão semver do parser (reprodutibilidade)
  sourceFile: {
    path: string;                // caminho em storage/resumes/original/
    hash: string;                // sha256 do arquivo
    mimeType: 'application/pdf'
      | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      | 'text/plain';
    sizeBytes: number;
  };
  parsedAt: string;              // ISO-8601 UTC
  language: 'pt-BR' | 'en' | 'es' | 'unknown'; // detectado por heurística de stopwords (determinística)

  contact: {
    fullName?: string;
    email?: string;
    phone?: string;
    location?: string;           // cidade/UF ou país, como no original
    links: { label?: string; url: string }[]; // LinkedIn, GitHub, portfólio
    refs: SourceRef[];           // procedência dos dados de contato
  };

  summary?: { text: string; ref: SourceRef };

  skills: ParsedSkill[];
  experiences: ParsedExperience[];
  educations: ParsedEducation[];
  certifications: ParsedCertification[];
  languages: ParsedLanguage[];
  projects: ParsedProject[];

  warnings: ParseWarning[];      // campos ignorados/ambíguos (revisão humana)
  stats: { pageCount?: number; wordCount: number; sectionCount: number };
}

interface ParsedSkill {
  name: string;                  // como aparece no CV
  canonicalName?: string;        // nome canônico da taxonomia (SPEC-core-matching §2)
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
  skillsMentioned: string[];     // skills da taxonomia encontradas NESTE texto
  refs: SourceRef[];
}

interface ParsedEducation {
  institution: string;
  degree?: string;               // ex.: "Bacharelado", "Técnico", "MBA"
  fieldOfStudy?: string;
  startDate?: PartialDate;
  endDate?: PartialDate;
  refs: SourceRef[];
}

interface ParsedCertification {
  name: string;
  issuer?: string;
  issuedAt?: PartialDate;
  expiresAt?: PartialDate;
  credentialId?: string;         // só se literal no texto
  refs: SourceRef[];
}

interface ParsedLanguage {
  language: string;              // ex.: "Inglês"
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
  refs: SourceRef[];
}

interface ParseWarning {
  code: ParseWarningCode;
  message: string;               // PT-BR, para exibição na revisão
  section?: ResumeSection;
  rawExcerpt?: string;
}
type ParseWarningCode =
  | 'SECTION_UNRECOGNIZED'   // bloco de texto não mapeado a nenhuma seção
  | 'DATE_AMBIGUOUS'         // ex.: "03/04" sem ano
  | 'FIELD_WITHOUT_SOURCE'   // candidato a campo sem procedência (descartado)
  | 'DUPLICATE_ENTRY_MERGED' // item duplicado mesclado
  | 'ENCODING_FALLBACK';     // texto re-decodido com encoding alternativo
```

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

`ParsedResume` é **proposta**. O usuário revisa/edição no dashboard; após confirmação, os itens viram dados canônicos do `profile` (tabelas `skill`, `experience`, … — ver SPEC-db-schema-initial). Itens com `confidence: 'low'` ou warnings exigem confirmação explícita (checkbox por item). O matching/tailoring usam **somente** dados canônicos confirmados.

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
  schemaVersion: string;         // "1.0.0"
  planId: string;                // uuid
  resumeOriginalId: string;
  profileId: string;
  jobId: string;
  jobAnalysisId: string;         // análise que motivou o plano
  template: { id: string; version: string }; // §6
  operations: TailoringOperation[];
  inputsHash: string;            // sha256 (canonical JSON) de {profileSnapshot, jobAnalysis.matchResult, weights}
  planHash: string;              // sha256 (canonical JSON de operations+template) — reprodutibilidade
  createdAt: string;
}

type TailoringOperation =
  | { op: 'select';    section: ResumeSection; itemId: string; include: boolean }
  | { op: 'reorder';   section: ResumeSection; order: string[] /* itemIds, ordem final */ }
  | { op: 'highlight'; section: ResumeSection; itemId: string; mode: 'bold' | 'top-of-section' }
  | { op: 'truncate';  section: ResumeSection; itemId: string; maxBullets: number; keepOrder: 'original' }
  | { op: 'set-summary-variant'; summaryVariantId: string }; // seleciona UMA summary_variant canônica existente do perfil (SPEC-db §2.3)

interface TailoringRuleConfig {           // configurável em settings (SPEC-db §settings)
  maxExperiences: number;                 // default 5
  maxBulletsPerExperience: number;        // default 4
  maxSkillsListed: number;                // default 30
  includeProjects: boolean;               // default true
  includeCertifications: boolean;         // default true
  orderExperiencesBy: 'recency' | 'relevance'; // default 'relevance' (relevance = score por item, §4.1)
}
```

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
  schemaVersion: string;
  checkerVersion: string;
  tailoredResumeId: string;
  planHash: string;
  checkedAt: string;             // ISO
  ok: boolean;
  violations: IntegrityViolation[];
  stats: { itemsRendered: number; itemsTraced: number };
}

interface IntegrityViolation {
  code: IntegrityViolationCode;
  message: string;               // PT-BR
  section: ResumeSection;
  itemId?: string;
  renderedText?: string;         // o que estava no documento gerado
  sourceText?: string;           // o que existe no original/canônico
}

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

### 5.1 Algoritmo (determinístico)

1. Extrair texto do documento gerado (mesmo extrator do parsing: pdf-parse/mammoth).
2. Para cada item renderizado, localizar item canônico por `itemId` (marcado no plano) e comparar texto/data **após normalização N-5** (preservação literal) — igualdade estrita, sem fuzzy. Para skills/idiomas, a comparação anti-invenção usa o `name`/`language` literal canônico (N-5); `name_normalized`/`language_normalized` são apenas chaves derivadas de dedupe/matching (N-CMP) e não autorizam substituição de texto.
3. Verificar `planHash` e `template.version` registrados vs. executados.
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
| `RESUME_UNSUPPORTED_FORMAT` | 415 | false | extensão/MIME fora de pdf/docx/txt |
| `RESUME_PARSE_FAILED` | 422 | false | extrator falhou ou texto ilegível |
| `RESUME_EMPTY` | 422 | false | nenhum conteúdo extraído |
| `RESUME_INTEGRITY_VIOLATION` | 422 | false | IntegrityCheck `ok=false` usado em fluxo que exige validado |
| `RESUME_NOT_CONFIRMED` | 409 | false | tailoring/matching sobre perfil sem revisão confirmada |
| `TEMPLATE_NOT_FOUND` | 500 | false | `id@version` inexistente |
| `TEMPLATE_RENDER_FAILED` | 500 | true | falha de renderer/LibreOffice (transiente) |

`details` obrigatório com `{ planHash?, violations? | parserVersion, excerpt? }` — **sem** conteúdo integral do CV além do trecho mínimo (privacidade, ADR-0004 §6).

---

## 8. Exemplo mínimo (trecho de ParsedResume)

```json
{
  "schemaVersion": "1.0.0",
  "parserVersion": "0.1.0",
  "sourceFile": { "path": "storage/resumes/original/9f1c….pdf", "hash": "ab12…", "mimeType": "application/pdf", "sizeBytes": 182334 },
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

- Mudanças **aditivas** (campos opcionais, novos códigos de warning/violation): bump minor do `schemaVersion`; consumidores ignoram campos desconhecidos.
- Mudanças **quebram** parsing/planos existentes (renomear campos, mudar semântica de hash): bump major + ADR + migração de dados (`parserVersion`/`planHash` antigos permanecem válidos como registro histórico).
- `ParsedResume` com `schemaVersion` major superior ao suportado ⇒ erro `VALIDATION_ERROR` (rejeição explícita, nunca parse parcial silencioso).

## 11. Testabilidade (ADR-0004)

- Fixtures: corpus de CVs **sintéticos** em `packages/core/test/fixtures/resumes/` (pdf/docx/txt + esperados JSON) antes da Fase 1 (T-0013/T-0014/T-0018).
- Cobertura mínima 90% (lines/branches) em `packages/core/resume`.
- Testes de integridade: gerar plano → renderizar → IntegrityCheck deve passar; mutações forjadas (adicionar skill, alterar data) devem produzir os codes de violação correspondentes.
