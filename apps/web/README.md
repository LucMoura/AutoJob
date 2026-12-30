# @autojob/web

UI mínima da Fase 1 (AutoJob) — React + TypeScript + Vite + Tailwind.

## Configuração

1. Copie `apps/web/.env.example` para `apps/web/.env.local`.
2. Defina `VITE_API_TOKEN` com o mesmo valor de `AUTOJOB_API_TOKEN` da API.

> Não use token em query string. O token é enviado apenas no header `Authorization: Bearer`.

## Desenvolvimento

```bash
npm run dev -w apps/web
```

Proxy de dev: `/api` -> `http://127.0.0.1:3000` (configurado em `vite.config.ts`).

## Build/Teste

```bash
npm run build -w apps/web
npm test -w apps/web
```
