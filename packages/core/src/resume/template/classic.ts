/**
 * Template clássico ATS-friendly (classic@1.0.0).
 * Estrutura/placeholders/rótulos fixos; NENHUM conteúdo factual hardcoded.
 * Todo conteúdo vem de RenderedResumeContent (derivado do canônico + plano).
 */
import { AlignmentType, BorderStyle, Document, HeadingLevel, Paragraph, TextRun } from 'docx';
import { ResumeSection } from '@autojob/shared';
import type { TemplateDescriptor } from '@autojob/shared';
import type {
  RegisteredTemplate,
  RenderedCertification,
  RenderedEducation,
  RenderedExperience,
  RenderedLanguage,
  RenderedProject,
  RenderedSkill,
  TemplateBuildInput,
} from './types.js';

export const CLASSIC_TEMPLATE_ID = 'classic';
export const CLASSIC_TEMPLATE_VERSION = '1.0.0';

export const classicDescriptor: TemplateDescriptor = {
  id: CLASSIC_TEMPLATE_ID,
  version: CLASSIC_TEMPLATE_VERSION,
  name: 'Classic ATS',
  format: 'docx',
  supportedSections: [
    ResumeSection.CONTACT,
    ResumeSection.SUMMARY,
    ResumeSection.SKILLS,
    ResumeSection.EXPERIENCE,
    ResumeSection.EDUCATION,
    ResumeSection.CERTIFICATION,
    ResumeSection.LANGUAGE,
    ResumeSection.PROJECT,
  ],
  limits: {
    maxBulletsPerExperience: 20,
    maxPagesHint: 2,
  },
};

function sectionHeading(text: string): Paragraph {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 200, after: 80 },
    border: {
      bottom: { color: '999999', size: 6, style: BorderStyle.SINGLE, space: 1 },
    },
    children: [new TextRun({ text, bold: true, size: 24, font: 'Arial' })],
  });
}

function bodyParagraph(
  text: string,
  opts?: { bold?: boolean; italics?: boolean; size?: number; color?: string },
): Paragraph {
  return new Paragraph({
    spacing: { after: 60 },
    children: [
      new TextRun({
        text,
        bold: opts?.bold,
        italics: opts?.italics,
        size: opts?.size ?? 20,
        font: 'Arial',
        color: opts?.color,
      }),
    ],
  });
}

function bulletParagraph(text: string): Paragraph {
  return new Paragraph({
    bullet: { level: 0 },
    spacing: { after: 40 },
    children: [new TextRun({ text, size: 20, font: 'Arial' })],
  });
}

function joinNonEmpty(parts: Array<string | undefined>, sep: string): string {
  return parts.filter((p): p is string => typeof p === 'string' && p.trim().length > 0).join(sep);
}

function renderSkills(skills: RenderedSkill[]): Paragraph[] {
  if (skills.length === 0) return [];
  // Uma linha, nomes separados por vírgula. Highlight = bold no nome (sem alterar texto).
  const children: TextRun[] = [];
  skills.forEach((skill, index) => {
    if (index > 0) {
      children.push(new TextRun({ text: ', ', size: 20, font: 'Arial' }));
    }
    children.push(
      new TextRun({ text: skill.name, size: 20, font: 'Arial', bold: skill.highlighted }),
    );
  });
  return [
    new Paragraph({
      spacing: { after: 60 },
      children,
    }),
  ];
}

function renderExperience(exp: RenderedExperience): Paragraph[] {
  const header = joinNonEmpty([exp.role, exp.company], ' — ');
  const meta = joinNonEmpty([exp.location, exp.dateLabel], ' | ');
  const out: Paragraph[] = [
    new Paragraph({
      spacing: { before: 80, after: 20 },
      children: [
        new TextRun({
          text: header,
          bold: true,
          size: 22,
          font: 'Arial',
        }),
      ],
    }),
  ];
  if (meta) {
    out.push(bodyParagraph(meta, { italics: true, size: 18, color: '444444' }));
  }
  for (const b of exp.bullets) {
    if (b.trim().length === 0) continue;
    out.push(bulletParagraph(b));
  }
  return out;
}

function renderEducation(edu: RenderedEducation): Paragraph[] {
  const title = joinNonEmpty([edu.degree, edu.fieldOfStudy], ' em ');
  const header = joinNonEmpty([title || undefined, edu.institution], ' — ') || edu.institution;
  const out: Paragraph[] = [bodyParagraph(header, { bold: true, size: 20 })];
  if (edu.dateLabel) {
    out.push(bodyParagraph(edu.dateLabel, { italics: true, size: 18, color: '444444' }));
  }
  return out;
}

function renderCertification(cert: RenderedCertification): Paragraph[] {
  const line = joinNonEmpty(
    [
      cert.name,
      cert.issuer,
      cert.dateLabel,
      cert.credentialId ? `ID: ${cert.credentialId}` : undefined,
    ],
    ' — ',
  );
  return [bodyParagraph(line, { bold: cert.highlighted, size: 20 })];
}

function renderLanguage(lang: RenderedLanguage): Paragraph[] {
  const line = joinNonEmpty([lang.language, lang.proficiency], ' — ');
  return [bodyParagraph(line, { bold: lang.highlighted, size: 20 })];
}

function renderProject(project: RenderedProject): Paragraph[] {
  const header = joinNonEmpty([project.name, project.dateLabel], ' — ');
  const out: Paragraph[] = [bodyParagraph(header, { bold: true, size: 20 })];
  if (project.description) out.push(bodyParagraph(project.description, { size: 20 }));
  const meta = joinNonEmpty(
    [
      project.url,
      project.skillsMentioned.length > 0
        ? `Skills: ${project.skillsMentioned.join(', ')}`
        : undefined,
    ],
    ' | ',
  );
  if (meta) out.push(bodyParagraph(meta, { italics: true, size: 18, color: '444444' }));
  return out;
}

function buildContactLines(input: TemplateBuildInput['content']['contact']): Paragraph[] {
  if (!input) return [];
  const out: Paragraph[] = [];
  if (input.fullName) {
    out.push(
      new Paragraph({
        heading: HeadingLevel.TITLE,
        alignment: AlignmentType.CENTER,
        spacing: { after: 60 },
        children: [new TextRun({ text: input.fullName, bold: true, size: 32, font: 'Arial' })],
      }),
    );
  }
  const contactParts = [input.email, input.phone, input.location, ...input.links.map((l) => l.url)];
  const line = joinNonEmpty(contactParts, ' | ');
  if (line) {
    out.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 120 },
        children: [new TextRun({ text: line, size: 18, font: 'Arial', color: '444444' })],
      }),
    );
  }
  return out;
}

export function buildClassicDocument(input: TemplateBuildInput): Document {
  const { content, meta } = input;
  const children: Paragraph[] = [];

  children.push(...buildContactLines(content.contact));

  if (content.summary?.text) {
    children.push(sectionHeading('Resumo'));
    children.push(bodyParagraph(content.summary.text));
  }

  if (content.skills.length > 0) {
    children.push(sectionHeading('Habilidades'));
    children.push(...renderSkills(content.skills));
  }

  if (content.experiences.length > 0) {
    children.push(sectionHeading('Experiência'));
    for (const exp of content.experiences) {
      children.push(...renderExperience(exp));
    }
  }

  if (content.educations.length > 0) {
    children.push(sectionHeading('Formação'));
    for (const edu of content.educations) {
      children.push(...renderEducation(edu));
    }
  }

  if (content.certifications.length > 0) {
    children.push(sectionHeading('Certificações'));
    for (const cert of content.certifications) {
      children.push(...renderCertification(cert));
    }
  }

  if (content.languages.length > 0) {
    children.push(sectionHeading('Idiomas'));
    for (const lang of content.languages) {
      children.push(...renderLanguage(lang));
    }
  }

  if (content.projects.length > 0) {
    children.push(sectionHeading('Projetos'));
    for (const project of content.projects) {
      children.push(...renderProject(project));
    }
  }

  // Fallback: documento nunca totalmente vazio (estrutura mínima) sem inventar conteúdo factual.
  if (children.length === 0) {
    children.push(bodyParagraph(''));
  }

  return new Document({
    creator: meta.creator,
    title: meta.title ?? 'Resume',
    description: 'Generated deterministically by AutoJob',
    lastModifiedBy: meta.creator,
    sections: [
      {
        properties: {
          page: {
            margin: { top: 720, right: 720, bottom: 720, left: 720 },
          },
        },
        children,
      },
    ],
  });
}

export const classicTemplate: RegisteredTemplate = {
  descriptor: classicDescriptor,
  build: buildClassicDocument,
};
