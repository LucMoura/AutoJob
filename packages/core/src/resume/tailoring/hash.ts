/**
 * Hashing determinístico do plano de tailoring (T-0017 PR-2).
 * - canonicalJson: serialização estável (chaves ordenadas, undefined omitido).
 * - sha256Hex: hash hex.
 * - planHash: sha256(canonicalJson({template, operations})) (sem createdAt/planId/inputsHash).
 * - inputsHash: sha256(canonicalJson(payload relevante)).
 *
 * Sem IO/relógio/aleatoriedade.
 */

import { createHash } from 'node:crypto';

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => canonicalize(item));
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const v = obj[key];
    if (v === undefined) continue;
    out[key] = canonicalize(v);
  }
  return out;
}

/** JSON canônico determinístico (ordem de chaves estável). */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export interface PlanHashInput {
  template: { id: string; version: string };
  operations: unknown[];
}

/**
 * Hash do plano (TP/TV): depende apenas de template + operations.
 * Exclui createdAt/planId/inputsHash por contrato.
 */
export function computePlanHash(input: PlanHashInput): string {
  return sha256Hex(
    canonicalJson({
      template: { id: input.template.id, version: input.template.version },
      operations: input.operations,
    }),
  );
}

/** Hash dos inputs relevantes (perfil/match/config/template). */
export function computeInputsHash(input: unknown): string {
  return sha256Hex(canonicalJson(input));
}
