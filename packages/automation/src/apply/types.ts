import type { ApplyState, ConfirmationResult, Evidence, ResumeFormat } from '@autojob/shared';
import type { Logger } from '../types.js';

export type { ApplyState, ConfirmationResult, Evidence, ConfirmationMethod } from '@autojob/shared';

/**
 * Dados canônicos do candidato usados no preenchimento.
 * Somente dados confirmados; nunca conteúdo de CV inline (privacidade).
 */
export interface ApplyProfile {
  fullName: string;
  email: string;
  phone?: string;
  location?: string;
  links?: { label?: string; url: string }[];
}

/** Resposta determinística para perguntas de formulário (configurada pelo usuário). */
export interface ApplyAnswer {
  /** Regex ou texto normalizado (lowercase/sem acento) para casar a pergunta. */
  questionPattern: string;
  /** Valor literal a preencher. */
  answer: string;
  kind: 'text' | 'select' | 'boolean' | 'number';
}

export interface ValidationIssue {
  field: string;
  message: string;
}

/** Pré-checagem determinística antes do submit (campos obrigatórios preenchidos?). */
export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
}

export interface ApplyTimeouts {
  /** Navegação (default 30_000). */
  navMs: number;
  /** Ação/interação (default 10_000). */
  actionMs: number;
  /** Espera por confirmação (default 15_000). */
  confirmMs: number;
}

export interface ApplyContext {
  taskRunId: string;
  applicationId: string;
  jobId: string;
  job: { urlCanonical: string; title: string; company: string; externalId: string };
  tailoredResume: { filePath: string; fileHash: string; format: ResumeFormat | 'pdf' | 'docx' };
  /** Registro DB; user_data_dir em storage/sessions/<adapterId>/. */
  platformSessionId: string;
  /** storage/evidence/<applicationId>/ */
  evidenceDir: string;
  /** Perguntas frequentes pré-configuradas. */
  answers: ApplyAnswer[];
  timeouts: ApplyTimeouts;
  logger: Logger;
  /** Kill switch / graceful shutdown. */
  signal: AbortSignal;
}

/**
 * Adaptador de candidatura por plataforma (SPEC-automation-contracts §2).
 * Implementações concretas ficam em adapters/<plataforma>/.
 */
export interface ApplyAdapter {
  /** == platform do job_source (ex.: 'gupy'). */
  readonly id: string;
  /** Exibição PT-BR. */
  readonly name: string;

  /** Puro: match de host/padrão da plataforma. */
  canHandle(url: string): boolean;

  /** Abre browser context persistente (platform_session) e navega até a vaga. */
  start(ctx: ApplyContext): Promise<void>;

  /** Estado atual da página — chamado após start e após cada passo relevante. */
  detectState(): Promise<ApplyState>;

  fill(profile: ApplyProfile, answers: ApplyAnswer[]): Promise<void>;
  /** Upload do PDF/DOCX validado. */
  attachResume(filePath: string): Promise<void>;

  /** Pré-checagem determinística antes do submit. */
  validate(): Promise<ValidationResult>;

  /** Clica enviar. NÃO decide status — só a confirmação decide. */
  submit(): Promise<void>;

  /** Obrigatório: detecta confirmação real da plataforma. */
  confirm(): Promise<ConfirmationResult>;

  /** Captura evidência sob demanda (screenshot + html). */
  captureEvidence(label: string): Promise<Evidence[]>;

  /** Libera recursos (fecha context sem apagar perfil de sessão). */
  stop(): Promise<void>;
}
