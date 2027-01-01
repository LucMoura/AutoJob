/**
 * @autojob/automation — adaptadores de discovery (sources/) e apply (Playwright).
 * Framework base de JobSourceAdapter (discovery) + utils determinísticos (normalize/dedupe).
 * Playwright NÃO é dependência ainda; ApplyAdapter/fluxo de apply virão em tarefas próprias.
 */

export const AUTOMATION_PACKAGE = 'autojob:automation';

/** Placeholder mantido para compat; adapters reais vivem em ./adapters/*. */
export function hasAdapters(): boolean {
  return true;
}

export type {
  DiscoverCriteria,
  JobDetailPatch,
  JobSourceAdapter,
  Logger,
  NormalizedJob,
  RawJob,
  SourceContext,
} from './types.js';

export type { CanonicalizeUrlOptions, ContentFingerprintInput } from './normalize.js';

export {
  canonicalizeUrl,
  computeContentFingerprint,
  computeFingerprint,
  normalizeText,
  normalizeWhitespace,
  sha256Hex,
  stripAccents,
} from './normalize.js';

export { createGupyAdapter } from './adapters/gupy/index.js';
export type {
  GupyAdapterOptions,
  CreateGupyAdapterOptions,
  GupyHealthResult,
  GupyAdapterWithHealth,
} from './adapters/gupy/index.js';

export { createIelDfAdapter } from './adapters/iel-df/index.js';
export type { IelDfAdapterOptions, CreateIelDfAdapterOptions } from './adapters/iel-df/index.js';

export { createProgramathorAdapter } from './adapters/programathor/index.js';
export type {
  ProgramathorAdapterOptions,
  CreateProgramathorAdapterOptions,
} from './adapters/programathor/index.js';

// Apply (Playwright) — SPEC-automation-contracts §2
export type {
  ApplyAdapter,
  ApplyAnswer,
  ApplyContext,
  ApplyProfile,
  ApplyState,
  ApplyTimeouts,
  CaptureEvidenceOptions,
  ConfirmationMethod,
  ConfirmationResult,
  DetectStatePage,
  DetectStateSignals,
  Evidence,
  OpenPersistentContextOptions,
  PageLike,
  PersistentSession,
  ValidationIssue,
  ValidationResult,
} from './apply/index.js';

export {
  captureEvidence,
  captureEvidenceSafe,
  closePersistentContextSafely,
  detectApplyState,
  detectApplyStateFromSignals,
  formatEvidenceTimestamp,
  openPersistentContext,
  sha256BytesHex,
  createTestLocalApplyAdapter,
  writeTestLocalFixture,
  TEST_LOCAL_FORM_HTML,
  TEST_LOCAL_SUCCESS_HTML,
  TEST_LOCAL_MARKER,
  createGenericAssistedApplyAdapter,
  ASSISTED_MANUAL_REQUIRED,
  AssistedManualActionRequiredError,
  createGupyAssistedApplyAdapter,
} from './apply/index.js';

export type {
  CreateTestLocalApplyAdapterOptions,
  TestLocalFixture,
  CreateGenericAssistedApplyAdapterOptions,
  CreateGupyAssistedApplyAdapterOptions,
} from './apply/index.js';
