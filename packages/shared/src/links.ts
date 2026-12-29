/**
 * Normalização determinística de links de perfil (SPEC-api-profile-resume §3.4, decisão B7).
 * Sem rede, sem heurística de conteúdo: apenas validação/normalização de URL.
 */

export const PROFILE_LINK_DOMAINS = [
  'linkedin.com',
  'github.com',
  'gitlab.com',
  'bitbucket.org',
  'medium.com',
  'dev.to',
  'behance.net',
  'stackoverflow.com',
  'x.com',
  'twitter.com',
] as const;

export type ProfileLinkDomain = (typeof PROFILE_LINK_DOMAINS)[number];

export type ProfileLinkNormalizeReason =
  | 'EMPTY'
  | 'INVALID_URL'
  | 'INVALID_SCHEME'
  | 'CREDENTIALS_NOT_ALLOWED'
  | 'HOST_NOT_ALLOWED'
  | 'TOO_LONG';

export type ProfileLinkNormalizeResult =
  | { ok: true; url: string }
  | { ok: false; reason: ProfileLinkNormalizeReason };

const MAX_URL_LENGTH = 2048;

function isAllowedBareHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, '');
  return PROFILE_LINK_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

function canonicalizeHttpUrl(input: string): ProfileLinkNormalizeResult {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return { ok: false, reason: 'INVALID_URL' };
  }
  const protocol = url.protocol.toLowerCase();
  if (protocol !== 'http:' && protocol !== 'https:') {
    return { ok: false, reason: 'INVALID_SCHEME' };
  }
  if (url.username || url.password) {
    return { ok: false, reason: 'CREDENTIALS_NOT_ALLOWED' };
  }
  // Normalize: URL.toString() lowercases scheme/host and removes default ports.
  url.hostname = url.hostname.toLowerCase();
  const normalized = url.toString();
  if (normalized.length > MAX_URL_LENGTH) {
    return { ok: false, reason: 'TOO_LONG' };
  }
  return { ok: true, url: normalized };
}

/**
 * Normaliza URL de link de perfil.
 * - aceita https/http URL absoluta válida (http é aceito sintaticamente aqui; política de "rejeitar http" é do chamador se desejada)
 * - aceita bare domain (sem esquema) apenas para domínios reconhecidos/subdomínios com path opcional, prefixando https://
 * - rejeita credenciais, esquemas não-http(s), hosts bare não reconhecidos
 */
export function normalizeProfileLinkUrlDetailed(raw: string): ProfileLinkNormalizeResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: 'EMPTY' };

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  if (hasScheme) {
    const res = canonicalizeHttpUrl(trimmed);
    return res;
  }

  // Bare (sem esquema): aceitar apenas domínios reconhecidos.
  const hostPart = trimmed.split('/')[0]?.split('?')[0]?.split('#')[0] ?? '';
  if (!hostPart || !isAllowedBareHost(hostPart)) {
    return { ok: false, reason: 'HOST_NOT_ALLOWED' };
  }
  return canonicalizeHttpUrl(`https://${trimmed}`);
}

/** Retorna URL canônica ou null (forma conveniente para schemas). */
export function tryNormalizeProfileLinkUrl(raw: string): string | null {
  const r = normalizeProfileLinkUrlDetailed(raw);
  return r.ok ? r.url : null;
}

/** Retorna URL canônica ou lança objeto de erro simples (use tryNormalize* para fluxo sem throw). */
export function normalizeProfileLinkUrl(raw: string): string {
  const r = normalizeProfileLinkUrlDetailed(raw);
  if (!r.ok) {
    throw new Error(`Invalid profile link URL: ${r.reason}`);
  }
  return r.url;
}
