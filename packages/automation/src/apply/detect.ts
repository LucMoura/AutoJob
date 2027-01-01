import type { ApplyState } from '@autojob/shared';
import type { PageLike } from './evidence.js';

/** Sinais mínimos para detecção conservadora de estado. */
export interface DetectStateSignals {
  url: string;
  title?: string;
  html: string;
}

export interface DetectStatePage extends PageLike {
  title?(): Promise<string>;
}

const CAPTCHA_PATTERNS: RegExp[] = [
  /g-recaptcha/i,
  /h-captcha/i,
  /cf-turnstile/i,
  /captcha/i,
  /recaptcha/i,
  /hcaptcha/i,
  /turnstile/i,
  /desafio\s+de\s+seguran/i, // pt-BR
  /verifique\s+que\s+voc[eê]\s+não\s+é\s+um\s+rob[oô]/i,
];

const MFA_PATTERNS: RegExp[] = [
  /one[-\s]?time\s+password/i,
  /\botp\b/i,
  /2fa/i,
  /two[-\s]?factor/i,
  /multi[-\s]?factor/i,
  /autentica[cç][aã]o\s+em\s+duas\s+etapas/i,
  /c[oó]digo\s+de\s+verifica[cç][aã]o/i,
  /verification\s+code/i,
  /authenticator/i,
];

const LOGIN_PATTERNS: RegExp[] = [
  /type=["']password["']/i,
  /name=["']password["']/i,
  /autocomplete=["'](current-password|username)["']/i,
  /\b(login|sign[\s-]?in|entrar|acessar\s+conta)\b/i,
];

const FORM_PATTERNS: RegExp[] = [
  /<form\b/i,
  /type=["']file["']/i,
  /name=["'](resume|cv|curriculo|curr[ií]culo)["']/i,
  /\b(candidatar|aplicar|enviar\s+candidatura|apply|submit\s+application)\b/i,
  /<textarea\b/i,
];

const CLOSED_PATTERNS: RegExp[] = [
  /\b(vaga\s+(encerrada|fechada|expirada)|job\s+(closed|expired|no\s+longer\s+available))\b/i,
  /position\s+has\s+been\s+filled/i,
];

function anyMatch(text: string, patterns: RegExp[]): boolean {
  return patterns.some((p) => p.test(text));
}

function hasPasswordField(html: string): boolean {
  return /<input\b[^>]*type=["']password["'][^>]*>/i.test(html);
}

function hasLoginAction(html: string): boolean {
  return /\b(login|sign[\s-]?in|entrar|acessar|fazer\s+login)\b/i.test(html);
}

function hasOtpField(html: string): boolean {
  return (
    /<input\b[^>]*(name|id|autocomplete)=["'][^"']*(otp|one-time-code|verification|2fa|mfa)[^"']*["'][^>]*>/i.test(
      html,
    ) || /\b(otp|one-time-code)\b/i.test(html)
  );
}

function hasApplyFormSignals(html: string): boolean {
  const hasForm = /<form\b/i.test(html);
  const hasInput = /<(input|textarea|select)\b/i.test(html);
  const hasApplyAction = /\b(candidatar|aplicar|enviar|apply|submit)\b/i.test(html);
  const hasFile = /type=["']file["']/i.test(html);
  // formulário de candidatura: form+inputs e (ação de aplicar OU campo de arquivo OU textarea)
  return hasForm && hasInput && (hasApplyAction || hasFile || /<textarea\b/i.test(html));
}

/**
 * Detecta o estado da página de candidatura de forma conservadora.
 * Ordem de precedência: captcha > mfa > login > closed > form > unknown.
 * Nunca tenta contornar nada — apenas sinaliza.
 */
export function detectApplyStateFromSignals(signals: DetectStateSignals): ApplyState {
  const haystack = `${signals.url}\n${signals.title ?? ''}\n${signals.html}`;

  // CAPTCHA tem precedência (pode aparecer sobre login/form)
  if (anyMatch(haystack, CAPTCHA_PATTERNS)) {
    return 'captcha';
  }

  // MFA/2FA (campo OTP ou padrão textual forte)
  if (hasOtpField(signals.html) || anyMatch(haystack, MFA_PATTERNS)) {
    return 'mfa';
  }

  // Login (campo de senha é o sinal mais forte/determinístico)
  if (hasPasswordField(signals.html)) {
    return 'login';
  }

  // Vaga fechada
  if (anyMatch(haystack, CLOSED_PATTERNS)) {
    return 'closed';
  }

  // Formulário de candidatura
  if (
    hasApplyFormSignals(signals.html) ||
    (/<form\b/i.test(signals.html) && anyMatch(haystack, FORM_PATTERNS))
  ) {
    return 'form';
  }

  // Sinais fracos de login sem password (ex.: "entrar" isolado) — conservador: unknown
  if (anyMatch(haystack, LOGIN_PATTERNS) && /<form\b/i.test(signals.html)) {
    return 'login';
  }

  return 'unknown';
}

/** Lê a página e detecta estado. Não modifica a página. */
export async function detectApplyState(page: DetectStatePage): Promise<ApplyState> {
  const [html, title] = await Promise.all([
    page.content(),
    typeof page.title === 'function' ? page.title() : Promise.resolve(undefined),
  ]);
  return detectApplyStateFromSignals({ url: page.url(), title, html });
}
