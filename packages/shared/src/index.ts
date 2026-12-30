/**
 * @autojob/shared — tipos, DTOs, enums, schemas, erros e utilitários puros (ADR-0001).
 * Fonte única de contratos compartilhados. Sem lógica de produto, sem IA/LLM.
 */

export const APP_NAME = 'autojob';
export const SHARED_PACKAGE = `${APP_NAME}:shared`;

export * from './enums.js';
export * from './errors.js';
export * from './schemas.js';
export * from './types.js';
export * from './transitions.js';
export * from './constants.js';
export * from './resume.js';
export * from './links.js';
export * from './review.js';
export * from './tailoring.js';

// NOTE: logger is intentionally NOT exported here (Node-only). Import from '@autojob/shared/logger'.
