/**
 * Fixtures SINTÉTICAS de texto de currículo para testes do parser (T-0014).
 * Nenhum dado pessoal real (PII) — apenas pessoas/empresas fictícias.
 */

export const FIXTURE_PT_SIMPLE = `João da Silva Teste
Desenvolvedor Backend

Contato
joao.silva@example.test
+55 (11) 98765-4321
linkedin.com/in/joaosilvatest
Campinas - SP

Resumo
Desenvolvedor backend com 5 anos de experiência em APIs REST.

Experiência Profissional
TechExample Ltda — Desenvolvedor Backend Pleno
jan 2021 – atual
- Desenvolvimento de APIs REST em Node.js e PostgreSQL
- Integração com filas RabbitMQ

FakeCorp S.A. — Desenvolvedor Júnior
mar/2018 - dez/2020
- Manutenção de sistemas legados em PHP

Formação Acadêmica
Universidade Example de Campinas
Bacharelado em Ciência da Computação
2014 - 2018

Habilidades
Node.js, TypeScript, PostgreSQL, Docker, RabbitMQ

Idiomas
Português (nativo)
Inglês (avançado)

Certificações
Certificação AWS Developer – Associate - emitida por Amazon Web Services - 2022

Projetos
API Example Store
2023
- E-commerce de exemplo construído com Node.js e React
`;

export const FIXTURE_PARTIAL_DATES = `Maria Exemplo da Silva
Analista de Dados

Experiência
DataCorp — Analista de Dados
2024.2 – Em andamento
- Dashboards em Power BI

Sample Analytics - Cientista de Dados
jan 2023 - dez 2024

Consultoria Independente
2020

Formação
Instituto Federal Example
Curso Técnico em Desenvolvimento de Sistemas
03/2015 - 07/2017
`;

export const FIXTURE_OUT_OF_ORDER = `Pedro Teste Souza

Projetos
Sistema Example de Gestão
2022 - 2023
- Gestão de tarefas em Python

Idiomas
Espanhol - intermediário
Inglês - fluente

Formação
Faculdade Example do Brasil
Pós-Graduação em Engenharia de Software
2019 - 2020

Experiência
Example Bank S.A. — Engenheiro de Software
fev 2021 – até o momento
- Microsserviços em Java

Contato
pedro.souza@example.test
(21) 91234-5678
github.com/pedrotestexample
Rio de Janeiro/RJ

Habilidades
Python, Java, SQL
`;

export const FIXTURE_CONTACTS = `Ana Exemplo Pereira

Contato
E-mail: ana.exemplo@example.test
Telefone: +55 31 99876-5432
LinkedIn: https://linkedin.com/in/anaexemplo
GitHub: https://github.com/anaexemplo
Portfólio: https://anaexemplo.dev
Belo Horizonte/MG

Experiência
ExampleDev Ltda — Desenvolvedora Frontend
mar 2020 - present
- Interfaces em React e TypeScript
`;

export const FIXTURE_NO_CONTACT = `Experiência Profissional

Sample Company Inc — Software Engineer
2021 to 2024
- Backend services in Node.js and PostgreSQL

Education
Example University
Bachelor in Computer Science
2017 - 2021
`;

export const FIXTURE_DUPLICATE_SKILLS = `Fictícia Pessoa Exemplo

Habilidades
Node.js, typescript, PostgreSQL
TYPESCRIPT
node.js (avançado)
Docker

Linguagens: Java, Kotlin

Idiomas
Inglês (avançado)
Inglês - fluente
`;

export const FIXTURE_UNKNOWN_SECTION = `Carlos Exemplo Nunes

Contato
carlos.nunes@example.test

Voluntariado:
Membro do grupo de exemplo de limpeza de praças

Experiência
ExampleOrg — Assistente Administrativo
2019 - 2022
- Atendimento ao público
`;

export const FIXTURE_AMBIGUOUS_DATES = `Rita Exemplo Souza

Experiência
SampleCo — Analista
03/04
- Análise de dados

OtherCo — Assistente
2018 - atual
`;

export const FIXTURE_ES_SIMPLE = `Lucía Ejemplo García
Desarrolladora Backend

Contacto
lucia.ejemplo@example.test
+34 612 345 678
Madrid, España

Resumen
Desarrolladora backend con experiencia en APIs REST.

Experiencia Laboral
ExampleTech S.L. — Desarrolladora Backend
marzo 2021 - actualidad
- Desarrollo de APIs REST con Node.js y PostgreSQL
- Integración de colas con RabbitMQ

Analytics Ejemplo S.A. — Analista de Datos
enero 2019 hasta diciembre 2020
- Paneles de datos en Power BI

Formación
Universidad Ejemplo de Madrid
Grado en Ingeniería Informática
2015 - 2019

Habilidades
Node.js, TypeScript, PostgreSQL, Docker

Certificaciones
Certificación Ejemplo Cloud - emitida por Example Cloud - 2022

Idiomas
Español (nativo)
Inglés (avanzado)

Proyectos
API Ejemplo Store
2023
- E-commerce de ejemplo con Node.js y React
`;

export const FIXTURE_CROSS_SECTION_DEDUPE = `Pessoa Exemplo Teste

Habilidades
Node.js, TypeScript

Competências
node.js, TYPESCRIPT

Idiomas
Inglês (avançado)

Languages
inglês (fluente)
`;

export const FIXTURE_INCOMPLETE_ITEMS = `Pessoa Incompleta Teste

Experiência
- Atendimento ao público
- Organização de arquivos

Formação
2015 - 2019
`;

export const FIXTURE_LOCATION_IN_EXPERIENCE = `Camila Exemplo Teste

Experiência
Desenvolvedora Backend — Empresa Exemplo Ltda — Campinas - SP
2021 - 2023
- APIs em Node.js
`;

export const FIXTURE_SINGLE_WORD_ORGS = `Pessoa Exemplo Teste

Experiência
Nubank
Analista de Dados
2022 - 2024
- Análise de indicadores

Formação
Unicamp
Bacharelado em Ciência da Computação
2015 - 2019

Certificações
Azure
2022
`;

export const FIXTURE_RESPONSIBILITIES_LABEL = `Pessoa Exemplo Teste

Experiência
Empresa Exemplo — Analista de Dados
2022 - 2024
- Primeira atividade
Responsabilidades:
- Segunda atividade
- Terceira atividade
`;

export const FIXTURE_DATE_CONNECTORS = `Pessoa Exemplo Teste

Experiência
Empresa Exemplo — Analista de Dados de (2020 - 2022)
- Atividades de análise

Formação
Unicamp
Bacharelado em Ciência da Computação (2015 - 2019)
`;
