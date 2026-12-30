/**
 * Tipos internos de template/render (T-0017 PR-3).
 * Template = estrutura/placeholders + rótulos fixos. Conteúdo factual vem do canônico+plano.
 */
import type { Document } from 'docx';
import type { TemplateDescriptor } from '@autojob/shared';

export interface RenderedContact {
  fullName?: string;
  email?: string;
  phone?: string;
  location?: string;
  links: Array<{ label?: string; url: string }>;
}

export interface RenderedSummary {
  text: string;
}

export interface RenderedSkill {
  name: string;
  highlighted: boolean;
}

export interface RenderedExperience {
  company: string;
  role: string;
  location?: string;
  dateLabel?: string;
  /** Bullets já selecionados/truncados pelo renderer (texto canônico). */
  bullets: string[];
  highlighted: boolean;
}

export interface RenderedEducation {
  institution: string;
  degree?: string;
  fieldOfStudy?: string;
  dateLabel?: string;
  highlighted: boolean;
}

export interface RenderedCertification {
  name: string;
  issuer?: string;
  dateLabel?: string;
  credentialId?: string;
  highlighted: boolean;
}

export interface RenderedLanguage {
  language: string;
  proficiency?: string;
  highlighted: boolean;
}

export interface RenderedProject {
  name: string;
  description?: string;
  url?: string;
  dateLabel?: string;
  skillsMentioned: string[];
  highlighted: boolean;
}

/** Conteúdo factual resolvido (somente dados canônicos + plano). Sem texto inventado. */
export interface RenderedResumeContent {
  contact?: RenderedContact;
  summary?: RenderedSummary;
  skills: RenderedSkill[];
  experiences: RenderedExperience[];
  educations: RenderedEducation[];
  certifications: RenderedCertification[];
  languages: RenderedLanguage[];
  projects: RenderedProject[];
}

export interface TemplateBuildMeta {
  /** ISO-8601 fixo para determinismo de metadados. */
  createdAtIso: string;
  creator: string;
  title?: string;
}

export interface TemplateBuildInput {
  content: RenderedResumeContent;
  meta: TemplateBuildMeta;
}

export interface RegisteredTemplate {
  descriptor: TemplateDescriptor;
  /** Constrói o documento DOCX (estrutura/placeholders). Não inventa conteúdo factual. */
  build(input: TemplateBuildInput): Document;
}
