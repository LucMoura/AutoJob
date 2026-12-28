# R-0002 — Fontes INTERNACIONAIS (remoto) viáveis para MVP

Data: 2026-12-28
Responsável: SCRAPER (pesquisa empírica), consolidado pelo ORCHESTRATOR
Escopo: discovery/apply legítimos; sem burlar CAPTCHA/MFA/proteções; sem IA/LLM. Foco: remoto internacional / vagas que aceitem candidatos no Brasil (LATAM/Worldwide). Perfil: CC (estudante), infra/Windows/Linux/AD/redes/VPN/Docker/suporte, segurança (OWASP/CWE), dev backend júnior (Python/FastAPI, PHP/MySQL).

## Verificação empírica (28/12/2026)
Testes via HTTP real (curl/webfetch): robots.txt, endpoints API/RSS/SSR, anti-bot.

## Resumo por fonte

| Fonte | Acesso | Discovery | Apply automatizado | Login p/ apply | Recomendação |
|---|---|---|---|---|---|
| **Himalayas** (`himalayas.app/jobs/api`) | API JSON pública; robots permite `/jobs/api/*page=` | **Alta** (124k vagas; cursor; seniority; `locationRestrictions`/`timezoneRestrictions` estruturados; categorias IT/Security/DevOps; `guid`) | Baixa/Média (apply em ATS externo) | Não (depende do ATS) | **MVP Intl #1** |
| **Greenhouse/Lever/Ashby/Workable** (boards públicos por empresa) | APIs JSON públicas por board (testadas 200: Greenhouse/Lever/Ashby/Workable) | **Alta** por empresa (sem índice global; precisa lista curada/tokens extraídos de applicationLinks) | Média (assistido): forms públicos, mas CAPTCHA/honeypot possível → handoff | Não | **MVP Intl #2** (camada de enriquecimento/apply) |
| **We Work Remotely** (`/remote-jobs.rss`) | RSS oficial (200) + SSR; robots Allow | **Alta** (feed completo; flags região "Anywhere in the World") | Baixa/Média (ATS externo/e-mail) | Não | **MVP Intl #3** |
| **RemoteOK** (`/api`) | API JSON pública (200) | **Alta** (salary/location/apply_url; filtrar Worldwide/LATAM/Americas) | Baixa (ATS; anti-spam "mention word") | Não | **MVP Intl #4** |
| **EU Remote Jobs** (`euremotejobs.com`) | SSR (200); robots permissivo; filtros Entry Level/Junior + IT + Brazil/EMEA | **Alta** (alta aderência ao perfil júnior/infra) | Baixa/Média | Não | **MVP Intl #5** |
| **Working Nomads** (`/api/exposed_jobs/`) | API JSON pública (200); filtro por categoria | Alta (dados limpos; baixo esforço) | Baixa (redirect) | Não | Fase 2 imediata |
| **HN "Who is hiring"** | API Algolia oficial (mensal; comentários JSON) | Alta (parser determinístico por regex; REMOTE/keywords) | Média/Baixa (e-mail/URL heterogêneo) | Não | Fase 2 (mensal) |
| **Remotive** (`/api/remote-jobs`) | API pública, mas tier gratuito limitado (10 vagas/call, ~4 req/dia, delay 24h) + ToS restritiva (atribuição/backlink) | Média (redundância) | Baixa | Não | Fase posterior/redundância |
| **Jobspresso** | SSR; RSS de vagas não confiável | Média (parser HTML) | Baixa/Média | Não | Fase posterior |
| **Arc.dev** | SSR; marketplace vetted | Média | Baixa (vetting obrigatório) | Sim | Assistido/fase posterior |
| **SmartRecruiters** | API por tenant; IDs opacos (404 em testes cegos) | Média (só com identifier conhecido) | Baixa | Não | Deep-link quando identifier conhecido |
| **Remote.co** | Inacessível neste ambiente (reset/timeout; provável anti-datacenter) | Baixa (não verificável) | Baixa | - | Descartar por ora / reavaliar |
| **Wellfound** | CSR + Cloudflare Turnstile; robots bloqueia search/apply paths | **Inviável** (automatizado) | Inviável | Sim | Modo assistido / deep-link |
| **Turing** | Imperva/Incapsula challenge | **Inviável** | Inviável (vetting) | Sim | Descartar |
| **Otta** | Marca descontinuada (adquirida por WTTJ 2024); app legado CSR | Baixa/Inviável | Inviável | Sim | Descartar (deep-link WTTJ opcional) |
| **LinkedIn/Indeed/Glassdoor (intl)** | ToS anti-automação + login wall + anti-bot | **Inviável** | Inviável | Sim | Apenas deep-link manual |

## TOP 5 Track Internacional (ordem)
1. **Himalayas API** — melhor metadado (seniority+locationRestrictions+timezone+guid), 124k vagas, robots permissivo.
2. **ATS públicos (Greenhouse+Lever+Ashby; Workable depois)** — destino real de apply; auto-fill assistido + confirmação humana + fail-safe CAPTCHA.
3. **We Work Remotely RSS** — feed oficial completo; DevOps/Sysadmin forte.
4. **RemoteOK API** — dados ricos; cumprir atribuição/ToS (backlink + referência).
5. **EU Remote Jobs (SSR)** — filtros Entry Level/Junior + IT + Brazil/EMEA; aderente ao perfil.

Menções: Working Nomads (baixo custo), HN Who is hiring (mensal).

## Modo assistido / deep-link
- Wellfound, Arc, Otta/WTTJ, LinkedIn/Indeed/Glassdoor: deep-link/manual.
- Qualquer CAPTCHA/Turnstile/Incapsula detectado: pausar e handoff humano (nunca contornar).

## Estratégia de busca (perfil do usuário)
**Keywords EN:** `IT support`, `helpdesk`, `system administrator`, `sysadmin`, `infrastructure`, `NOC`, `SOC analyst`, `junior security`, `security analyst`, `information security intern`, `devops junior`, `site reliability intern`, `IT intern`, `technical support engineer`, `backend developer junior`, `python developer junior`, `IT operations`.
**Filtros:** seniority Junior/Internship; location Worldwide/Brazil/Americas/LATAM; timezone compatível com UTC-3 (CET +/-3h aceitável); categorias IT/Security/DevOps/SysAdmin.
**Elegibilidade (campo de primeira classe):** normalizar `worldwide|americas|latam|brazil_ok|us_only|eu_only|other` + `raw_location` + `timezone`; sinalizar (não descartar silenciosamente) `us_only`; priorizar contractor-friendly/B2B/EoR quando indicado.

## Conformidade / riscos
- RemoteOK/Remotive: exigir atribuição+backlink no registro; Remotive limitado (4 req/dia, 10 vagas) → não primário.
- RemoteOK `Content-Signal: ai-train=no` → uso operacional ok, sem treino.
- Nenhum apply pleno automatizável legitimamente: padrão = **discovery automático + apply assistido (auto-fill + revisão humana + confirmação) + deep-link**.
- Falhas/bloqueios: fail-safe, cache local, backoff, UA identificável, health check por fonte.

## Implicações para arquitetura
- NormalizedJob deve incluir: `source, external_id/guid, url, apply_url, title, company, location_raw, location_norm, timezone, seniority, remote_type, employment_type, salary? , apply_mode(auto_assist|deep_link|manual), attribution`.
- Adapter por fonte com `health()` e rate-limit config.
- Dedupe cross-source por hash normalizado (título+empresa+url canônica).
