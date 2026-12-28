# AutoJob

## Visão
AutoJob é um sistema autônomo para busca contínua de vagas, análise de compatibilidade com o currículo do usuário, personalização determinística do currículo por vaga e execução de candidaturas (quando autorizado e tecnicamente permitido).

## Objetivo
Trabalhar continuamente para encontrar oportunidades, adaptar o currículo e realizar candidaturas reais, com rastreabilidade total.

## Restrições fundamentais
- **Sem IA/LLM no runtime do produto**: nenhuma API de modelo, nenhum agente inteligente em execução. Toda lógica é código convencional (regras, templates, dicionários, heurísticas).
- **Verdade do currículo**: nunca inventar experiência, skill, certificação, data ou dado pessoal. Personalização = selecionar/reordenar/destacar informações reais.
- **Automação legítima**: sem burlar CAPTCHA, MFA, anti-bot ou proteções. Pausar e pedir intervenção quando necessário.
- **Sem simulação**: candidatura "enviada" só com confirmação real da plataforma.

## Stack (planejada)
- Frontend: React + TypeScript + Tailwind
- Backend: Node.js + TypeScript + Express
- DB: PostgreSQL
- Fila/scheduler: BullMQ + Redis
- Automação: Playwright
- Documentos: pdfjs-dist/pdf-parse, mammoth, docx, LibreOffice (conversão PDF)
- Infra: Docker + Docker Compose

## Estrutura do repositório (alvo)
- `apps/web` — dashboard
- `apps/api` — API REST + eventos
- `apps/worker` — worker/scheduler background
- `packages/core` — parsing CV, matching, tailoring, regras
- `packages/db` — schema/migrations/repos
- `packages/automation` — adaptadores Playwright (discovery/apply)
- `packages/shared` — tipos/DTOs/constantes
- `infra/` — docker compose/env
- `.opencode/` — config e agentes de desenvolvimento
- `.specs/`, `.research/`, `.tasks/`, `.decisions/` — estado persistente

## Estado atual
- Fase: **Fase 0 — bootstrap do projeto e da equipe de desenvolvimento**.
- Workspace inicializado com configuração de agentes OpenCode e documentação base.
- Nenhuma funcionalidade do produto implementada ainda.

## Como rodar (a definir na implementação)
Será documentado quando a Fase 1/infra estiver pronta (Docker Compose + serviços).
