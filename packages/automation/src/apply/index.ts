export type {
  ApplyAdapter,
  ApplyAnswer,
  ApplyContext,
  ApplyProfile,
  ApplyTimeouts,
  ValidationIssue,
  ValidationResult,
} from './types.js';

export type {
  ApplyState,
  ConfirmationMethod,
  ConfirmationResult,
  Evidence,
} from './types.js';

export { captureEvidence, captureEvidenceSafe, formatEvidenceTimestamp, sha256BytesHex } from './evidence.js';
export type { CaptureEvidenceOptions, PageLike } from './evidence.js';

export { closePersistentContextSafely, openPersistentContext } from './session.js';
export type { OpenPersistentContextOptions, PersistentSession } from './session.js';

export { detectApplyState, detectApplyStateFromSignals } from './detect.js';
export type { DetectStatePage, DetectStateSignals } from './detect.js';
