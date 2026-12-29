/**
 * Detecção determinística de idioma por contagem de stopwords (SPEC-core-resume §2).
 * Sem IA/LLM: apenas léxico fixo + pontuação; empate ou zero => 'unknown'.
 */

import { comparisonNormalize } from './comparison.js';
import type { ResumeLanguage } from './types.js';

const STOPWORDS: Record<Exclude<ResumeLanguage, 'unknown'>, string[]> = {
  'pt-BR': [
    'de',
    'da',
    'do',
    'das',
    'dos',
    'em',
    'para',
    'com',
    'nao',
    'uma',
    'um',
    'por',
    'experiencia',
    'habilidades',
    'formacao',
    'contato',
    'objetivo',
    'atual',
    'anos',
    'projetos',
    'idiomas',
    'certificacoes',
    'empresa',
    'cargo',
    'superior',
    'desenvolvimento',
    'conhecimentos',
    'resumo',
    'sobre',
  ],
  en: [
    'the',
    'and',
    'for',
    'with',
    'of',
    'at',
    'from',
    'to',
    'experience',
    'skills',
    'education',
    'current',
    'present',
    'years',
    'university',
    'company',
    'role',
    'projects',
    'languages',
    'certifications',
    'summary',
    'developed',
    'team',
  ],
  es: [
    'de',
    'la',
    'el',
    'los',
    'las',
    'en',
    'para',
    'con',
    'no',
    'una',
    'un',
    'por',
    'experiencia',
    'habilidades',
    'educacion',
    'contacto',
    'objetivo',
    'actual',
    'anos',
    'proyectos',
    'idiomas',
    'certificaciones',
    'empresa',
    'cargo',
    'desarrollo',
  ],
};

/** Detecta o idioma predominante do texto (heurística de stopwords, determinística). */
export function detectLanguage(text: string): ResumeLanguage {
  const normalized = comparisonNormalize(text);
  const words = normalized.split(/[^a-z0-9]+/).filter((word) => word.length > 0);
  if (words.length === 0) return 'unknown';

  const scores: Record<Exclude<ResumeLanguage, 'unknown'>, number> = {
    'pt-BR': 0,
    en: 0,
    es: 0,
  };
  for (const word of words) {
    for (const lang of Object.keys(scores) as Exclude<ResumeLanguage, 'unknown'>[]) {
      if (STOPWORDS[lang].includes(word)) scores[lang] += 1;
    }
  }

  const ranked = (Object.entries(scores) as [ResumeLanguage, number][]).sort((a, b) => b[1] - a[1]);
  const best = ranked[0];
  const second = ranked[1];
  if (!best || best[1] === 0) return 'unknown';
  if (second && second[1] === best[1]) return 'unknown';
  return best[0];
}
