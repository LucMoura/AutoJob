/**
 * Registry de templates versionados (T-0017 PR-3).
 * Fonte de verdade: descriptors + builders determinísticos.
 */
import { AppError, ErrorCode } from '@autojob/shared';
import type { TemplateDescriptor } from '@autojob/shared';
import { classicTemplate } from './classic.js';
import type { RegisteredTemplate } from './types.js';

const TEMPLATES: readonly RegisteredTemplate[] = [classicTemplate];

function cloneDescriptor(descriptor: TemplateDescriptor): TemplateDescriptor {
  return {
    ...descriptor,
    supportedSections: [...descriptor.supportedSections],
    limits: { ...descriptor.limits },
  };
}

export function listTemplates(): TemplateDescriptor[] {
  return TEMPLATES.map((t) => cloneDescriptor(t.descriptor));
}

/** Resolve template registrado. Lança TEMPLATE_NOT_FOUND se ausente. */
export function getTemplate(id: string, version: string): RegisteredTemplate {
  const found = TEMPLATES.find((t) => t.descriptor.id === id && t.descriptor.version === version);
  if (!found) {
    throw new AppError({
      code: ErrorCode.TEMPLATE_NOT_FOUND,
      message: `Template não encontrado: ${id}@${version}`,
      statusCode: 404,
      retryable: false,
      details: { templateId: id, templateVersion: version },
    });
  }
  return found;
}

export function getTemplateDescriptor(id: string, version: string): TemplateDescriptor {
  return cloneDescriptor(getTemplate(id, version).descriptor);
}
