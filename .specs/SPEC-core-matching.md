# SPEC-core-matching — Extração de requisitos, scoring 0–100 e elegibilidade

- **Spec-Version:** 1.0.0
- **Status:** Aprovada (base para Fase 1)
- **Owner:** architect
- **Módulo:** `packages/core/matching` (+ consumo por worker `analyze`, api, web)
- **Depende de:** ADR-0001/0004; `SPEC-core-resume` (dados canônicos do perfil), `SPEC-shared-types-and-events` (enums), `SPEC-db-schema-initial` (`job_analysis`)
- **Princípio:** 100% determinístico — dicionários, regex e aritmética. **Sem IA/LLM, sem ML, sem rede.** Mesmo input + mesma versão ⇒ mesma saída byte a byte.

---

## 1. Pipeline

```
NormalizedJob (SPEC-automation §3)
        │  extractRequirements()          — regras/dicionário
        ▼
ExtractedRequirement[]
        │  matchAgainstProfile()          — compara com dados canônicos confirmados
        ▼
RequirementMatch[]
        │  score()                        — pesos configuráveis
        ▼
ScoreBreakdown + EligibilityDecision + explanation
        ▼
MatchResult (persistido em job_analysis)
```

Versão do pipeline: `matcherVersion` (semver) — registrado em toda `MatchResult` e em `job_analysis` (dedupe de reanálise, ver SPEC-db).

---

## 2. Taxonomia (dicionário de skills)

Arquivos de dados versionados em `packages/core/matching/taxonomy/*.json`:

```jsonc
// taxonomy/skills.json — array de entradas
{
  "canonical": "typescript",          // id canônico (lowercase, sem acento)
  "label": "TypeScript",              // exibição
  "category": "language",             // language | framework | tool | cloud | database | methodology | soft | other
  "synonyms": ["ts", "type script"],  // match case-insensitive, com fronteira de palavra
  "aliasesRegex": ["\\bTS\\b"],       // opcional; regex explícita com \b
  "blockerIfRequired": false,         // skill exigida conta como blocker quando missing? (default false)
  "related": ["javascript"]           // usado apenas em 'partial' (§4.2), nunca inventa match
}
```

Regras:
- TX-1: match de skill em qualquer texto (job ou CV) = normalizar (lowercase, remover acentos, colapsar espaços) e procurar `canonical`/`synonyms` com fronteira de palavra, ou `aliasesRegex`.
- TX-2: a taxonomia é **dados, não código**: mudar taxonomia ⇒ bump de `matcherVersion` (afeta reprodutibilidade de análises antigas, que ficam registradas com a versão usada).
- TX-3: skill fora da taxonomia ainda pode virar requisito `other` (texto literal), mas nunca dá match automático.

---

## 3. Extração de requisitos

```ts
interface ExtractedRequirement {
  id: string;                       // determinístico: sha256(jobId + '|' + text normalizado).slice(0,16)
  category: RequirementCategory;
  text: string;                     // trecho literal do anúncio
  canonicalValue?: string;          // ex.: skill canônica, número de anos, proficiência de idioma
  level: RequirementLevel;          // 'required' | 'preferred'
  isHardGate: boolean;              // true => missing vira blocker (§6)
  confidence: Confidence;           // 'high' | 'medium' | 'low' (da regra de extração)
  origin: 'title' | 'requirements_section' | 'description';
  evidence: { excerpt: string; rule: string }; // regra que disparou (ex.: "years_regex_pt")
}

type RequirementCategory =
  | 'skill' | 'experience_years' | 'education' | 'certification'
  | 'language' | 'location' | 'work_mode' | 'authorization' | 'other';

type RequirementLevel = 'required' | 'preferred';
```

### 3.1 Regras de extração (determinísticas)

| Regra | Alvo | Exemplo |
|---|---|---|
| R-SEC | Detecta seções por cabeçalho: "requisitos", "qualificações", "obrigatório", "must have" → `required`; "desejável", "diferencial", "nice to have", "plus", "bonus" → `preferred` | item sob "Desejável" ⇒ `preferred` |
| R-YEARS | regex PT/EN de anos: `(\d+)\+?\s*(anos|years)` próximos de "experiência/experience" | "5+ anos de experiência" ⇒ `experience_years`, canonicalValue `5`, required |
| R-SKILL | varredura da taxonomia no título/seção de requisitos | "React e Node.js" ⇒ 2 requisitos `skill` |
| R-EDU | dicionário de graus: "superior", "bacharel", "graduação", "degree", "MBA", "mestrado", "phd", "técnico" | "Superior completo em TI" ⇒ `education`, hardGate=true |
| R-CERT | dicionário de certificações conhecidas (AWS, AZ-, PMP, CFA…) ou padrão "certifica[çc][ãa]o …" | "Certificação AWS SAA" ⇒ `certification`, hardGate=true |
| R-LANG | idiomas + proficiência ("inglês fluente/avançado", "English fluent") | ⇒ `language`, hardGate=true quando required |
| R-AUTH | "autoriza[çc][ãa]o de trabalho", "work authorization", "elegível para trabalhar" | ⇒ `authorization`, hardGate=true |
| R-LOC | "presencial em X", "híbrido", "remoto", cidade/UF/país | ⇒ `location`/`work_mode` |
| R-DEF | frase sob seção required sem categoria específica | ⇒ `other`, level `required`, confidence `low` |

- EX-1: requisitos de `confidence='low'` **não** geram hardGate.
- EX-2: extração não inventa: `text` é sempre trecho literal do anúncio; `canonicalValue` só quando a regra extraiu valor explícito.
- EX-3: zero requisitos extraídos ⇒ `MatchResult` com `eligibility='review'` e erro não-fatal `MATCHING_NO_REQUIREMENTS` registrado em warnings (job segue elegível para revisão humana; nunca score inventado — score=0, dimensions vazias).

### 3.2 Senioridade

Detectada por dicionário no título ("júnior/junior", "pleno/mid", "sênior/senior", "estágio/intern", "lead", "staff", "principal") ⇒ campo `seniorityLevel` da análise (informativo; não pontua nem bloqueia no v1 — extensão futura).

---

## 4. Matching contra o perfil

Entrada: dados canônicos **confirmados** (SPEC-core-resume §3) + requisitos.

```ts
interface RequirementMatch {
  requirementId: string;
  state: 'matched' | 'partial' | 'missing' | 'unknown';
  matchedBy: {                    // vazio quando missing
    kind: 'skill' | 'experience' | 'education' | 'certification' | 'language' | 'location' | 'other';
    itemId: string;               // id do item canônico do perfil (procedência)
    evidence: string;             // ex.: "skill 'typescript' no perfil"
  }[];
  explanation: string;            // frase PT-BR determinística (§7)
}
```

### 4.1 Estados por categoria

| Categoria | matched | partial | missing |
|---|---|---|---|
| `skill` | canonicalName igual no perfil | requisito exige X e perfil tem skill `related` a X (TX related, máx. 1 salto) | sem correspondência |
| `experience_years` | anosTotais(role/categoria) ≥ exigido | ≥ 70% do exigido | < 70% |
| `education` | grau ≥ exigido (escada: técnico < bacharel < pós < mestrado < phd) ou área equivalente via dicionário | grau inferior em área relacionada | sem registro |
| `certification` | nome/canonical igual (validade não expirada se houver data) | mesma família/issuer (dicionário) | sem registro |
| `language` | idioma com proficiência ≥ exigida | idioma presente sem proficiência registrada | ausente |
| `location`/`work_mode` | igual ou compatível (vaga remota × perfil qualquer) | híbrido × perfil em outra cidade do mesmo estado | incompatível |
| `authorization` | perfil declara autorização (campo canônico) | — | sem declaração ⇒ `unknown` |
| `other` | — | — | `unknown` (nunca matched automático) |

- MT-1: `unknown` ≠ `missing` para hardGates: `authorization` unknown ⇒ blocker de revisão, não reprovação (§6).
- MT-2: anos de experiência = soma de intervalos canônicos sobrepostos-removidos (união de períodos), por categoria do requisito quando especificada (ex.: "anos com backend" usa dicionário de skills da categoria).

### 4.2 Anti-invenção

Match só usa dados canônicos confirmados. **Nunca** inferir skill por contexto de vaga ("trabalhou com X então sabe Y"). `matchedBy` referencia `itemId` real — auditável no dashboard.

---

## 5. Scoring 0–100

### 5.1 Pesos default (configuráveis em `settings.matching.weights`)

| Dimensão | key | peso default | base do cálculo |
|---|---|---|---|
| Skills obrigatórias | `required_skills` | 0.40 | `(matched + 0.5×partial) / total × 100` |
| Skills desejáveis | `preferred_skills` | 0.10 | idem |
| Experiência (anos) | `experience_years` | 0.15 | `min(1, anosPerfil/anosExigidos) × 100`; sem requisito ⇒ dimensão neutra (SC-2) |
| Educação | `education` | 0.10 | matched=100, partial=60, missing=0 |
| Idiomas | `languages` | 0.10 | média dos requisitos de idioma (mesma escala) |
| Localização/modalidade | `location_workmode` | 0.10 | matched=100, partial=50, missing=0 |
| Certificações | `certifications` | 0.05 | média (matched=100, partial=50, missing=0) |

- SC-1: pesos validados por zod: cada peso ∈ [0,1], soma = 1.0 (tolerância 1e-6). `settings` inválido ⇒ `MATCHING_CONFIG_INVALID` (usa default? **não** — falha explícita, determinístico).
- SC-2: **dimensão neutra**: requisito inexistente na vaga ⇒ dimensão removida e pesos restantes **renormalizados** (proporcional). Todas neutras ⇒ `total=0` + warning.
- SC-3: `total = round(Σ (peso_i × score_i))` ∈ inteiro 0..100. Arredondamento `Math.round` (half-up).
- SC-4: score de requisito `unknown` conta como 0 na dimensão, mas exige revisão se hardGate (§6).

### 5.2 Saída

```ts
interface ScoreBreakdown {
  total: number;                       // 0..100 inteiro
  dimensions: {
    key: string;                       // ex.: 'required_skills'
    weight: number;                    // peso efetivo (renormalizado)
    score: number;                     // 0..100 (1 casa decimal)
    contribution: number;              // weight × score (1 casa decimal)
    requirementIds: string[];          // procedência
    neutral: boolean;                  // true se removida por SC-2
  }[];
}

interface MatchResult {
  schemaVersion: string;               // "1.0.0"
  matcherVersion: string;
  taxonomyVersion: string;
  jobId: string;
  profileSnapshotHash: string;         // sha256 do snapshot canônico usado (dedupe/reprodutibilidade)
  computedAt: string;                  // ISO
  requirements: ExtractedRequirement[];
  matches: RequirementMatch[];
  breakdown: ScoreBreakdown;
  matched: string[];                   // requirementIds
  partial: string[];
  missing: string[];
  blockers: Blocker[];
  eligibility: EligibilityDecision;    // 'eligible' | 'review' | 'not_eligible'
  explanation: string;                 // §7, texto completo PT-BR
  warnings: { code: string; message: string }[]; // ex.: MATCHING_NO_REQUIREMENTS
}

interface Blocker {
  requirementId: string;
  reason: 'missing_hard_gate' | 'unknown_hard_gate' | 'overqualify_not_supported';
  text: string;                        // requisito literal
  resolutionHint?: string;             // ex.: "Registre a certificação no perfil se você a possui"
}
```

---

## 6. Elegibilidade

Regra determinística (thresholds em `settings.matching`):

```
blockersHardMissingHigh   = blockers com reason='missing_hard_gate' e confidence='high'
blockersHardMissingMedium = blockers com reason='missing_hard_gate' e confidence='medium'
blockersUnknown           = blockers com reason='unknown_hard_gate'
blockersReview            = blockersUnknown ∪ blockersHardMissingMedium ∪ (hardGate missing com confidence='low') 

if   (blockersHardMissingHigh.length > 0)                                    → 'not_eligible'
elif (blockersReview.length > 0)                                             → 'review'  (falha segura; M4)
elif (total >= eligibleThreshold)                                            → 'eligible'        // default 70
elif (total >= reviewThreshold)                                              → 'review'          // default 50
else                                                                         → 'not_eligible'
```

- EL-1: thresholds inteiros 0..100 com `reviewThreshold <= eligibleThreshold` (validação zod; violação ⇒ `MATCHING_CONFIG_INVALID`).
- EL-2: `eligible` habilita candidatura conforme `settings.apply.mode` (manual/approved/auto — ver SPEC-shared §3). `not_eligible` nunca candidata automaticamente; usuário pode forçar via UI (auditado em `application_event`, status inicial `pending_approval`).
- EL-3: hardGate com `confidence='low'` ou `medium` em `missing_hard_gate` nunca reprova sozinho — no máximo empurra para `review` (falha segura; M4). Apenas `missing_hard_gate` com `confidence='high'` reprova automaticamente.

---

## 7. Explicação (explainability)

Texto PT-BR gerado por templates fixos (sem variação aleatória):

```
Score 78/100 — Elegível.
Requisitos atendidos (7): typescript, node.js, postgresql, 5+ anos de experiência, …
Parciais (2): kubernetes (perfil tem docker — relacionado), inglês (sem proficiência registrada)
Ausentes (1): terraform
Bloqueadores: nenhum.
Pesos: skills obrigatórias 40% (score 85), experiência 15% (score 100), …
```

- XP-1: cada frase deriva diretamente de `matches`/`breakdown` — reexecutar com mesmos inputs produz o mesmo texto.
- XP-2: a UI exibe o breakdown por dimensão e a lista matched/partial/missing com `matchedBy.evidence` (clicável até o item do perfil).

---

## 8. Erros

| code | status | retryable | quando |
|---|---|---|---|
| `MATCHING_CONFIG_INVALID` | 500 | false | pesos/thresholds inválidos em settings |
| `MATCHING_PROFILE_NOT_CONFIRMED` | 409 | false | perfil sem revisão confirmada (código próprio do domínio de matching; mesma causa raiz de `RESUME_NOT_CONFIRMED`) |
| `MATCHING_TAXONOMY_INVALID` | 500 | false | arquivo de taxonomia corrompido/inválido no boot |

`MATCHING_NO_REQUIREMENTS` **não** é erro fatal: entra em `MatchResult.warnings` (EX-3).

---

## 9. Exemplo mínimo (trecho)

```json
{
  "schemaVersion": "1.0.0", "matcherVersion": "0.1.0", "taxonomyVersion": "0.1.0",
  "jobId": "7a3f…", "profileSnapshotHash": "c0ff…", "computedAt": "2026-12-28T12:00:00Z",
  "requirements": [
    { "id": "r1", "category": "skill", "text": "TypeScript", "canonicalValue": "typescript",
      "level": "required", "isHardGate": false, "confidence": "high",
      "origin": "requirements_section", "evidence": { "excerpt": "- TypeScript avançado", "rule": "R-SKILL" } }
  ],
  "matches": [
    { "requirementId": "r1", "state": "matched",
      "matchedBy": [{ "kind": "skill", "itemId": "sk-91…", "evidence": "skill 'typescript' confirmada no perfil" }],
      "explanation": "Você possui TypeScript no perfil." }
  ],
  "breakdown": { "total": 78, "dimensions": [ { "key": "required_skills", "weight": 0.47, "score": 85.0, "contribution": 40.0, "requirementIds": ["r1"], "neutral": false } ] },
  "matched": ["r1"], "partial": [], "missing": [], "blockers": [],
  "eligibility": "eligible",
  "explanation": "Score 78/100 — Elegível. …",
  "warnings": []
}
```

---

## 10. Invariantes (resumo)

| # | Invariante |
|---|---|
| TX-2 | Análise antiga é reproduzível: `matcherVersion` + `taxonomyVersion` + `profileSnapshotHash` registrados |
| EX-2 | Requisito sempre referencia trecho literal do anúncio |
| MT-3 | Match sempre referencia `itemId` canônico confirmado; sem inferência |
| SC-1/3 | Pesos somam 1; total inteiro 0..100; renormalização proporcional |
| EL-2 | `not_eligible` nunca dispara candidatura automática |

## 11. Compatibilidade

- Campos opcionais novos / novas categorias ou regras ⇒ minor (`matcherVersion`). Scores antigos **não** são recalculados (histórico imutável em `job_analysis`).
- Mudança de pesos default ⇒ config migration + ADR (afeta decisões de elegibilidade).
- Consumidores tratam `requirement.category`/`state` como abertos: valor desconhecido ⇒ exibir `text` literal (não crashar).

## 12. Testabilidade (ADR-0004)

- Cobertura mínima 90% em `packages/core/matching`.
- Fixtures: pares (descrição de vaga sintética, perfil sintético) → `MatchResult` esperado (snapshot). Casos obrigatórios: zero requisitos, dimensão neutra, renormalização, hardGate missing/unknown, partial por `related`, thresholds de elegibilidade, determinismo (2 execuções ⇒ saídas idênticas).
