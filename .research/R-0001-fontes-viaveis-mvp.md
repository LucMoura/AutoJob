# R-0001 — Viabilidade de fontes de vagas (Brasil) para MVP

Data: 2026-12-28
Responsável: SCRAPER (pesquisa), consolidado pelo ORCHESTRATOR
Escopo: discovery (coleta) e apply (candidatura) legítimos; sem burlar CAPTCHA/MFA/proteções; sem IA/LLM.

## Verificação empírica (28/12/2026)
Fontes checadas via fetch/robots/estruturas públicas: Programathor, Remotar, CIEE, IEL, Nube, Gupy, LinkedIn, Indeed, Glassdoor, vagas.com, Catho, trampos, GeekHunter, Greenhouse/Lever/Workable.

## Resumo por fonte

| Fonte | Acesso | Discovery | Apply | Login p/ apply | Recomendação |
|---|---|---|---|---|---|
| **Gupy** (`portal.gupy.io/api/job-search/jobs`) | JSON público zero-auth (endpoint interno não documentado) | **Alta** (~76k vagas; filtros cidade/UF/tipo) | Média (assistido) | Sim (conta Gupy) | **MVP #1** |
| **IEL Carreiras** (`carreiras.iel.org.br/{UF}`, foco `/DF`) | Página pública SSR + detalhes por código | **Alta** (ótimo p/ DF/estágio) | Baixa (assistido) | Sim (Acesso Candidato) | **MVP #2** |
| **Programathor** (`programathor.com.br/jobs`) | SSR público; robots permite `/jobs` + sitemap | **Alta** (nicho dev jr/estágio) | Baixa/Média (assistido) | Sim (perfil) | **MVP #3** |
| **GeekHunter** (`/pt/vagas`) | SSR + JSON-LD (filtros intern/entry/city) | Alta (estrutura estável) | Baixa (assistido) | Sim | MVP fase 2 (4º/5º) |
| **vagas.com** | SSR em páginas SEO (`/vagas-de-*`) permitidas no robots; `/api/`,`/v1/`,`/vagas/pesquisas` bloqueados | Média/Alta (sem login) | Baixa (assistido) | Sim | MVP fase 2 (4º/5º) |
| **trampos** | SSR público | Média/Alta (volume menor) | Baixa/Média (assistido) | Sim | Fase posterior |
| **Greenhouse** (boards públicos) | API pública `boards-api.greenhouse.io` zero-auth | Alta (técnica) / Baixa (relevância BR) | Baixa (forms c/ CAPTCHA) | n/a | Fase posterior (adapter genérico; apply manual/deep-link) |
| **Lever / Workable** | APIs públicas documentadas (Lever não confirmado neste ambiente) | Alta (técnica) / Baixa (relevância BR) | Baixa (CAPTCHA comum) | n/a | Fase posterior; validar na implementação |
| **CIEE** | Misto: editais públicos SSR; lista de vagas via JS; área logada p/ mais oportunidades; provas online | Média/Baixa | Baixa (assistido; prova nunca automatizar) | Sim | Modo assistido / fase posterior |
| **Nube** | JS-heavy; shell vazio em fetch direto | Baixa/Média | Baixa (assistido) | Sim | Fase posterior / modo assistido |
| **Remotar** | CSR (dados via API interna JS); agregador (duplica Gupy etc.) | Média (exige Playwright/eng. reversa) | Baixa (redireciona p/ fonte original) | Depende | Fase posterior (sinal, não fonte primária) |
| **Catho** | robots: `/buscar/vagas/` Disallow; detalhes individuais Allow | Baixa/Média | Baixa | Sim | Fase posterior / assistido |
| **LinkedIn Jobs** | robots: proibição explícita de automação; login wall; anti-bot | **Inviável** | **Inviável** | - | Fora do escopo automatizado (apenas deep-link manual) |
| **Indeed** | robots bloqueia paths úteis; Cloudflare; anti-scrapers | **Inviável/Baixa** | **Inviável** | - | Fora do MVP |
| **Glassdoor** | Login wall + DataDome/Cloudflare; ToS anti-scraping | **Inviável/Baixa** | **Inviável** | - | Fora do MVP |

## TOP 3 MVP (ordem de implementação)
1. **Gupy** — maior cobertura BR (estágio/trainee/júnior/remoto), JSON estruturado, sem parsing HTML.
   - Risco: endpoint não-oficial pode mudar. Mitigar: adapter isolado, schema versionado, fallback SSR (`{empresa}.gupy.io`, `job.gupy.io/job-view/*`), monitor de saúde, rate limit baixo, UA identificável.
2. **IEL-DF** — melhor fonte para Brasília/DF + estágio; SSR estável; IDs por código de vaga.
   - Risco: variações por núcleo estadual. Mitigar: começar só DF; parsing por código; adapter por UF.
3. **Programathor** — SSR simples, robots permissivo + sitemap, filtro Estágio, nicho dev júnior.
   - Risco: volume menor. Mitigar: sitemap incremental; seletores resilientes.

Menções honrosas (logo depois): **GeekHunter** (JSON-LD estável), **vagas.com** (SEO pages permitidas).

## Modo assistido (desde o início)
Apply em: Gupy, IEL-DF, Programathor, GeekHunter, vagas.com, CIEE, Nube, trampos, Catho.
LinkedIn/Indeed/Glassdoor: **nem assistido automatizado** — apenas deep-link de busca para o usuário executar manualmente.
Greenhouse/Lever/Workable: apply sempre manual/deep-link (CAPTCHA comum).

## Conformidade observada (robots/ToS visível; sem juízo jurídico)
- Respeitar robots.txt e ToS; nunca contornar proteções.
- Gupy: endpoint público usado pelo front-end, mas não documentado como API pública → tratar como "tolerado/instável".
- vagas.com: usar apenas páginas permitidas + sitemap; nunca `/api/`, `/v1/`, `/vagas/pesquisas`.
- Catho: discovery limitado ao permitido (detalhes individuais/sitemap).
- LinkedIn/Indeed: proibição explícita → excluir automação.
- Geral: cache, ETag/If-Modified quando houver, backoff, janelas fora de pico, rate limit conservador.

## Implicações de arquitetura
- Nenhuma fonte BR tem apply 100% automatizável sem conta → **modo assistido** (sessão persistida com consentimento + confirmação explícita) é o caminho padrão de candidatura no MVP.
- Dedupe cross-source é requisito (agregadores duplicam Gupy).
- Contrato de adapter deve incluir `applyMode: auto|assisted|manual_link` e `health()`.
- SECURITY deve definir política de sessão persistida (criptografia at rest, escopo por fonte).

## Normalização sugerida (saída do adapter)
`source, source_uid, title, company, location{city,uf}, workplace_type(on-site|hybrid|remote), level(intern|trainee|junior|...), contract_type, url, published_at, deadline, raw`

## Dedupe sugerido
- `(source, source_uid)` como chave primária.
- hash normalizado `(title, company, city)` para cross-source.
