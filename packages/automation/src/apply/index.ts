export type {
  ApplyAdapter,
  ApplyAnswer,
  ApplyContext,
  ApplyProfile,
  ApplyTimeouts,
  ValidationIssue,
  ValidationResult,
} from './types.js';

export type { ApplyState, ConfirmationMethod, ConfirmationResult, Evidence } from './types.js';

export {
  captureEvidence,
  captureEvidenceSafe,
  formatEvidenceTimestamp,
  sha256BytesHex,
} from './evidence.js';
export type { CaptureEvidenceOptions, PageLike } from './evidence.js';

export { closePersistentContextSafely, openPersistentContext } from './session.js';
export type { OpenPersistentContextOptions, PersistentSession } from './session.js';

export { detectApplyState, detectApplyStateFromSignals } from './detect.js';
export type { DetectStatePage, DetectStateSignals } from './detect.js';

export {
  createTestLocalApplyAdapter,
  writeTestLocalFixture,
  TEST_LOCAL_FORM_HTML,
  TEST_LOCAL_SUCCESS_HTML,
  TEST_LOCAL_MARKER,
} from './adapters/test-local.js';
export type {
  CreateTestLocalApplyAdapterOptions,
  TestLocalFixture,
} from './adapters/test-local.js';

export {
  createGenericAssistedApplyAdapter,
  ASSISTED_MANUAL_REQUIRED,
  AssistedManualActionRequiredError,
} from './adapters/generic-assisted.js';
export type { CreateGenericAssistedApplyAdapterOptions } from './adapters/generic-assisted.js';

export { createGupyAssistedApplyAdapter } from './adapters/gupy-assisted.js';
export type { CreateGupyAssistedApplyAdapterOptions } from './adapters/gupy-assisted.js';
