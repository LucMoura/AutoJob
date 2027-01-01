export {
  classicDescriptor,
  classicTemplate,
  CLASSIC_TEMPLATE_ID,
  CLASSIC_TEMPLATE_VERSION,
} from './classic.js';
export { getTemplate, getTemplateDescriptor, listTemplates } from './registry.js';
export type {
  RegisteredTemplate,
  RenderedCertification,
  RenderedContact,
  RenderedEducation,
  RenderedExperience,
  RenderedLanguage,
  RenderedProject,
  RenderedResumeContent,
  RenderedSkill,
  RenderedSummary,
  TemplateBuildInput,
  TemplateBuildMeta,
} from './types.js';
