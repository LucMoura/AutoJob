import type {
  ContractType,
  JobSourceKind,
  SeniorityLevel,
  WorkMode,
} from '@autojob/shared';

/**
 * Logger mínimo (compatível com o wrapper pino do shared). Não logar conteúdo sensível.
 * Tipado aqui para não acoplar o pacote ao subpath Node-only do logger.
 */
export interface Logger {
  debug(obj: unknown, msg?: string): void;
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}

/** Critérios de descoberta (SPEC-automation-contracts §1). */
export interface DiscoverCriteria {
  /** Termos de busca (OR). */
  keywords: string[];
  locations?: string[];
  workModes?: WorkMode[];
  seniorityLevels?: SeniorityLevel[];
  /** Janela; default via settings.discovery. */
  postedWithinDays?: number;
  /** Default 50. */
  maxResults?: number;
  /** Paginação opaca do adaptador. */
  cursor?: string;
}

/** Contexto passado ao adaptador em runtime (SPEC-automation-contracts §1). */
export interface SourceContext {
  /** Para logs/heartbeat. */
  taskRunId: string;
  /** Registro DB (config por fonte). */
  jobSourceId: string;
  /** job_source.config validado por zod do adaptador. */
  config: Record<string, unknown>;
  /** Wrapper pino; nunca logar conteúdo sensível. */
  logger: Logger;
  /** Cancelamento (kill switch / graceful shutdown). */
  signal: AbortSignal;
}

/** Vaga bruta coletada na origem (SPEC-automation-contracts §1). */
export interface RawJob {
  /** Id na origem (obrigatório; estável). */
  externalId: string;
  /** URL como coletada. */
  url: string;
  title: string;
  company: string;
  /** Pode vir só via fetchDetail. */
  descriptionRaw?: string;
  locationRaw?: string;
  /** Texto literal da origem ("há 2 dias"). */
  postedAtRaw?: string;
  /** ISO. */
  fetchedAt: string;
  /** Metadados específicos da origem (preservados p/ auditoria). */
  payload: Record<string, unknown>;
}

/** Vaga normalizada (determinística) (SPEC-automation-contracts §1). */
export interface NormalizedJob {
  externalId: string;
  title: string;
  company: string;
  urlRaw: string;
  /** §5.1 */
  urlCanonical: string;
  /** §5.2 (sha256 hex). */
  fingerprint: string;
  /** §5.3 (sha256 hex). */
  contentFingerprint: string;
  location?: string;
  /** 'unknown' se não detectável por dicionário. */
  workMode: WorkMode;
  contractType?: ContractType;
  seniorityLevel?: SeniorityLevel;
  /** ISO; só quando derivável deterministicamente de postedAtRaw. */
  postedAt?: string;
  /** Texto normalizado (trim/colapso; sem HTML). */
  descriptionText: string;
  /** Seção de requisitos isolada, quando detectável. */
  requirementsText?: string;
}

/** Patch de detalhe mesclado no job existente (nunca sobrescreve fingerprint). */
export interface JobDetailPatch {
  descriptionText?: string;
  requirementsText?: string;
  postedAt?: string;
}

/** Adaptador de fonte de vagas (SPEC-automation-contracts §1). */
export interface JobSourceAdapter {
  /** Estável, kebab-case, ex.: 'gupy', 'linkedin', 'remotar'. */
  readonly id: string;
  /** Exibição PT-BR. */
  readonly name: string;
  readonly kind: JobSourceKind;
  readonly supportsDiscovery: boolean;
  /** false na maioria; apply é domínio de ApplyAdapter. */
  readonly supportsApply: boolean;
  /** Auto-limitação determinística. */
  readonly rateLimit: { maxRequestsPerMinute: number; minDelayMs: number };

  discover(criteria: DiscoverCriteria, ctx: SourceContext): Promise<RawJob[]>;
  /** Puro, sem I/O. Mesma RawJob => mesmo NormalizedJob. */
  normalize(raw: RawJob): NormalizedJob;
  /** Descrição completa quando listagem é rasa. */
  fetchDetail?(job: NormalizedJob, ctx: SourceContext): Promise<JobDetailPatch>;
}
