import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type {
  ParsedCertification,
  ParsedEducation,
  ParsedExperience,
  ParsedLanguage,
  ParsedProject,
  ParsedSkill,
  ResumeReviewDto,
  ReviewItem,
  ReviewProfile,
} from '@autojob/shared';
import { ApiError, confirmResume, getResume, hasApiToken, patchResumeReview } from '../api/client';
import { formatApiError, getIssues } from '../api/errors';
import {
  Banner,
  Card,
  FieldError,
  Loading,
  PageTitle,
  StatusBadge,
  formatBytes,
  formatDate,
} from '../components/Ui';
import { TokenBanner } from '../components/TokenBanner';

type SectionKey =
  'summary' | 'skills' | 'experiences' | 'educations' | 'certifications' | 'languages' | 'projects';

const SECTION_LABELS: Record<SectionKey, string> = {
  summary: 'Resumo',
  skills: 'Habilidades',
  experiences: 'Experiências',
  educations: 'Formação',
  certifications: 'Certificações',
  languages: 'Idiomas',
  projects: 'Projetos',
};

function emptyToNull(v: string): string | null {
  const t = v.trim();
  return t === '' ? null : t;
}

function display(v?: string | null): string {
  return v ?? '';
}

function normalizeLinkInput(url: string): string {
  const t = url.trim();
  if (!t) return t;
  if (/^https?:\/\//i.test(t)) return t;
  // bare domain heuristic; server is authoritative
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(t)) return `https://${t}`;
  return t;
}

function parsePartialDateInput(
  year: string,
  month: string,
  day: string,
):
  | {
      year: number;
      month?: number;
      day?: number;
      precision: 'day' | 'month' | 'year';
      raw?: string;
    }
  | null
  | 'invalid' {
  const y = year.trim();
  const m = month.trim();
  const d = day.trim();
  if (!y && !m && !d) return null;
  if (!y) return 'invalid';
  const yn = Number(y);
  if (!Number.isInteger(yn)) return 'invalid';
  if (!m && !d) return { year: yn, precision: 'year' };
  if (!m && d) return 'invalid';
  const mn = Number(m);
  if (!Number.isInteger(mn)) return 'invalid';
  if (!d) return { year: yn, month: mn, precision: 'month' };
  const dn = Number(d);
  if (!Number.isInteger(dn)) return 'invalid';
  return { year: yn, month: mn, day: dn, precision: 'day' };
}

function dateParts(date?: { year: number; month?: number; day?: number } | null) {
  return {
    year: date?.year != null ? String(date.year) : '',
    month: date?.month != null ? String(date.month) : '',
    day: date?.day != null ? String(date.day) : '',
  };
}

function isEditableStatus(status: string) {
  return status === 'parsed' || status === 'needs_review';
}

function decisionLabel(decision: string) {
  if (decision === 'accepted') return 'Aceito';
  if (decision === 'rejected') return 'Rejeitado';
  return 'Pendente';
}

function confidenceLabel(c: string) {
  if (c === 'high') return 'Alta';
  if (c === 'medium') return 'Média';
  return 'Baixa';
}

export function ResumeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const tokenOk = hasApiToken();
  const [dto, setDto] = useState<ResumeReviewDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionIssues, setActionIssues] = useState<{ path: string; message: string }[]>([]);
  const [confirmDetails, setConfirmDetails] = useState<any>(null);

  // profile form
  const [profileDraft, setProfileDraft] = useState<ReviewProfile | null>(null);
  const [profileEditing, setProfileEditing] = useState(false);

  // section add/edit state
  const [editingItem, setEditingItem] = useState<{ section: SectionKey; itemId: string } | null>(
    null,
  );
  const [addingSection, setAddingSection] = useState<SectionKey | null>(null);

  const load = async (opts?: { quiet?: boolean; keepNotice?: boolean }) => {
    if (!id || !tokenOk) return;
    if (!opts?.quiet) setLoading(true);
    setError(null);
    if (!opts?.keepNotice) setNotice(null);
    try {
      const data = await getResume(id);
      setDto(data);
      setProfileDraft(data.review?.profile ?? null);
      setProfileEditing(false);
      setEditingItem(null);
      setAddingSection(null);
      setProfileEditing(false);
      setActionError(null);
      setActionIssues([]);
      setConfirmDetails(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [id, tokenOk]);

  // optional polling when visible (discreet)
  useEffect(() => {
    if (!id || !tokenOk) return;
    const tick = async () => {
      if (document.visibilityState !== 'visible' || saving) return;
      try {
        const data = await getResume(id);
        // only update if revision changed or status changed to avoid stomping edits
        setDto((prev) => {
          if (!prev) return data;
          if (
            prev.reviewRevision !== data.reviewRevision ||
            prev.resume.status !== data.resume.status
          ) {
            setProfileDraft(data.review?.profile ?? null);
            return data;
          }
          return prev;
        });
      } catch {
        // ignore polling errors
      }
    };
    const interval = window.setInterval(() => {
      void tick();
    }, 30000);
    const onVis = () => {
      if (document.visibilityState === 'visible') void tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [id, tokenOk, saving]);

  const runPatch = async (operations: unknown[], opts?: { successNotice?: string }) => {
    if (!dto || !id) return;
    setSaving(true);
    setActionError(null);
    setActionIssues([]);
    try {
      const data = await patchResumeReview(id, {
        expectedRevision: dto.reviewRevision,
        operations,
      });
      setDto(data);
      setProfileDraft(data.review?.profile ?? null);
      setEditingItem(null);
      setAddingSection(null);
      setProfileEditing(false);
      setConfirmDetails(null);
      setNotice(opts?.successNotice ?? null);
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.code === 'CONFLICT' &&
        (err.details as any)?.reason === 'REVIEW_REVISION_CONFLICT'
      ) {
        await load({ quiet: true, keepNotice: false });
        setNotice('O currículo foi alterado em outra aba; dados recarregados. Refaça a alteração.');
        return;
      }
      if (
        err instanceof ApiError &&
        err.code === 'NOT_FOUND' &&
        (err.details as any)?.reason === 'REVIEW_ITEM_NOT_FOUND'
      ) {
        await load({ quiet: true, keepNotice: false });
        setActionError('Item não encontrado na revisão atual. Os dados foram recarregados.');
        return;
      }
      if (
        err instanceof ApiError &&
        err.code === 'CONFLICT' &&
        ((err.details as any)?.reason === 'SUMMARY_EXISTS' ||
          (err.details as any)?.reason === 'RESUME_ALREADY_CONFIRMED' ||
          (err.details as any)?.reason === 'RESUME_STATE_INVALID')
      ) {
        await load({ quiet: true, keepNotice: false });
        setActionError(formatApiError(err));
        return;
      }
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') {
        setActionIssues(getIssues(err.details).map((i) => ({ path: i.path, message: i.message })));
      }
      setActionError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const onConfirm = async () => {
    if (!dto || !id) return;
    // if local state already confirmed, refetch before re-sending
    if (dto.resume.status === 'confirmed') {
      await load({ quiet: true });
      return;
    }
    setSaving(true);
    setActionError(null);
    setActionIssues([]);
    try {
      const data = await confirmResume(id, dto.reviewRevision);
      setDto(data);
      setProfileDraft(data.review?.profile ?? null);
      setProfileEditing(false);
      setConfirmDetails(null);
      setNotice('Currículo confirmado. Dados do perfil atualizados.');
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.code === 'CONFLICT' &&
        (err.details as any)?.reason === 'REVIEW_REVISION_CONFLICT'
      ) {
        await load({ quiet: true, keepNotice: false });
        setNotice('O currículo foi alterado em outra aba; dados recarregados. Refaça a alteração.');
        return;
      }
      if (
        err instanceof ApiError &&
        err.code === 'CONFLICT' &&
        (err.details as any)?.reason === 'REVIEW_INCOMPLETE'
      ) {
        // refresh to show current state; show details below
        try {
          const fresh = await getResume(id);
          setDto(fresh);
          setProfileDraft(fresh.review?.profile ?? null);
        } catch {
          /* ignore */
        }
        setActionError(formatApiError(err));
        setActionIssues(getIssues(err.details).map((i) => ({ path: i.path, message: i.message })));
        // store details for rendering
        setConfirmDetails((err.details as any) ?? null);
        return;
      }
      if (err instanceof ApiError && err.code === 'CONFLICT') {
        await load({ quiet: true, keepNotice: false });
        setActionError(formatApiError(err));
        return;
      }
      setActionError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const canEdit =
    !!dto && isEditableStatus(dto.resume.status) && !!dto.review && !!dto.parsedResume;
  const review = dto?.review;
  const parsed = dto?.parsedResume;

  const pendingItems = useMemo(() => {
    if (!review) return [] as { section: SectionKey; itemId: string }[];
    const out: { section: SectionKey; itemId: string }[] = [];
    (
      [
        'skills',
        'experiences',
        'educations',
        'certifications',
        'languages',
        'projects',
      ] as SectionKey[]
    ).forEach((section) => {
      const items = (review as any)[section] as ReviewItem<any>[] | undefined;
      items?.forEach((it) => {
        if (it.decision === 'pending') out.push({ section, itemId: it.id });
      });
    });
    if (review.summary?.decision === 'pending')
      out.push({ section: 'summary', itemId: review.summary.id });
    return out;
  }, [review]);

  const profilePending = review?.profile.decision === 'pending';
  const warningsPending = !!(
    parsed &&
    parsed.warnings.length > 0 &&
    review &&
    !review.warningsAcknowledged
  );
  const profileNameMissing = !review?.profile.fullName?.trim();
  const profileEmailMissing = !review?.profile.email?.trim();
  const profileEmailInvalid =
    !!review?.profile.email?.trim() &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(review.profile.email.trim());
  const hasVisiblePendencies =
    pendingItems.length > 0 ||
    profilePending ||
    warningsPending ||
    profileNameMissing ||
    profileEmailMissing ||
    profileEmailInvalid;

  if (!tokenOk) {
    return (
      <div>
        <PageTitle title="Revisão do currículo" />
        <TokenBanner />
      </div>
    );
  }

  if (loading)
    return (
      <Card>
        <Loading label="Carregando currículo…" />
      </Card>
    );

  if (error) {
    const unauthorized = error.includes('Token de acesso');
    return (
      <div className="space-y-4">
        <PageTitle title="Revisão do currículo" />
        {unauthorized ? (
          <TokenBanner />
        ) : (
          <Banner
            kind="error"
            title="Não foi possível carregar o currículo"
            onRetry={() => void load()}
          >
            <p>{error}</p>
          </Banner>
        )}
        <Link to="/resume" className="text-sm underline">
          Voltar para currículo
        </Link>
      </div>
    );
  }

  if (!dto) return null;

  const legacy = !dto.parsedResume || !dto.review;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <PageTitle
          title="Revisão do currículo"
          subtitle="Revise os dados extraídos, corrija o necessário e confirme."
        />
        <Link to="/resume" className="text-sm text-slate-700 underline">
          Voltar
        </Link>
      </div>

      {notice && (
        <Banner kind="info" title="Aviso">
          <p>{notice}</p>
        </Banner>
      )}
      {actionError && (
        <Banner kind="error" title="Ação não concluída">
          <p>{actionError}</p>
          {actionIssues.length > 0 && (
            <ul className="mt-2 list-disc pl-5">
              {actionIssues.map((it, idx) => (
                <li key={idx}>
                  <span className="font-mono text-xs">{it.path || 'campo'}</span>: {it.message}
                </li>
              ))}
            </ul>
          )}
          {confirmDetails && confirmDetails.reason === 'REVIEW_INCOMPLETE' && (
            <div className="mt-2 space-y-1 text-xs">
              {confirmDetails.profilePending && <p>• Perfil pendente de aceitação.</p>}
              {confirmDetails.warningsUnacknowledged && <p>• Avisos não reconhecidos.</p>}
              {Array.isArray(confirmDetails.pendingItems) &&
                confirmDetails.pendingItems.length > 0 && (
                  <p>
                    • Itens pendentes:{' '}
                    {confirmDetails.pendingItems
                      .map((p: any) => `${p.section} (${p.itemId})`)
                      .join(', ')}
                  </p>
                )}
              {Array.isArray(confirmDetails.issues) && confirmDetails.issues.length > 0 && (
                <p>
                  • Pendências:{' '}
                  {confirmDetails.issues.map((i: any) => `${i.path}: ${i.message}`).join('; ')}
                </p>
              )}
            </div>
          )}
        </Banner>
      )}

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-medium text-slate-900">{dto.resume.fileName}</h2>
            <p className="mt-1 text-sm text-slate-600">
              {formatBytes(dto.sizeBytes)} · importado em {formatDate(dto.resume.createdAt)}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Parser: {dto.parserVersion ?? dto.parsedResume?.parserVersion ?? '-'} · Analisado em:{' '}
              {formatDate(dto.resume.parsedAt)}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <StatusBadge status={dto.resume.status} />
              <span className="text-xs text-slate-500">Avisos: {dto.resume.warningsCount}</span>
              <span className="text-xs text-slate-500">Revisão #{dto.reviewRevision}</span>
            </div>
          </div>
        </div>
        {legacy && (
          <div className="mt-4">
            <Banner kind="warning" title="Currículo sem dados de revisão (registro legado)">
              <p>
                Este registro não possui dados estruturados de revisão. Importe uma nova versão para
                revisar e confirmar.
              </p>
            </Banner>
          </div>
        )}
      </Card>

      {parsed && review && (
        <>
          <Card>
            <h2 className="text-lg font-medium text-slate-900">Avisos</h2>
            {parsed.warnings.length === 0 ? (
              <p className="mt-2 text-sm text-slate-600">Nenhum aviso.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {parsed.warnings.map((w, idx) => (
                  <li
                    key={idx}
                    className="rounded border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900"
                  >
                    <p>
                      <span className="font-medium">{w.code}</span>
                      {w.section ? ` · seção: ${w.section}` : ''}
                    </p>
                    <p className="mt-1">{w.message}</p>
                    {w.rawExcerpt && (
                      <p className="mt-1 text-xs">Trecho do currículo: “{w.rawExcerpt}”</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 flex items-center gap-2">
              <input
                id="ack-warnings"
                type="checkbox"
                checked={review.warningsAcknowledged}
                disabled={
                  !canEdit || review.warningsAcknowledged || saving || parsed.warnings.length === 0
                }
                onChange={(e) => {
                  if (e.target.checked)
                    void runPatch([{ op: 'acknowledge-warnings' }], {
                      successNotice: 'Avisos reconhecidos.',
                    });
                }}
              />
              <label htmlFor="ack-warnings" className="text-sm text-slate-700">
                Revisei os avisos
              </label>
              {saving && <span className="text-xs text-slate-500">Salvando…</span>}
            </div>
          </Card>

          <ProfileSection
            profile={review.profile}
            parsedContact={parsed.contact}
            canEdit={canEdit}
            saving={saving}
            editing={profileEditing}
            draft={profileDraft ?? review.profile}
            onEdit={() => {
              setProfileDraft(review.profile);
              setProfileEditing(true);
            }}
            onCancel={() => {
              setProfileDraft(review.profile);
              setProfileEditing(false);
            }}
            onDraftChange={setProfileDraft}
            onAccept={() =>
              void runPatch([{ op: 'decide-profile', decision: 'accepted' }], {
                successNotice: 'Dados de contato aceitos.',
              })
            }
            onSave={(patch) =>
              void runPatch([{ op: 'update-profile', patch }], {
                successNotice: 'Perfil atualizado.',
              })
            }
          />

          {(Object.keys(SECTION_LABELS) as SectionKey[]).map((section) => (
            <SectionBlock
              key={section}
              section={section}
              dto={dto}
              canEdit={canEdit}
              saving={saving}
              editingItem={editingItem}
              addingSection={addingSection}
              setEditingItem={setEditingItem}
              setAddingSection={setAddingSection}
              onPatch={runPatch}
            />
          ))}

          <Card>
            <h2 className="text-lg font-medium text-slate-900">Confirmação</h2>
            {dto.resume.status === 'confirmed' ? (
              <p className="mt-2 text-sm text-green-700">
                Revisão concluída. Currículo confirmado.
              </p>
            ) : (
              <>
                <div className="mt-2 text-sm text-slate-700 space-y-1">
                  <p>Pendências visíveis:</p>
                  <ul className="list-disc pl-5">
                    {profilePending && <li>Perfil de contato pendente de aceite.</li>}
                    {profileNameMissing && <li>Nome completo vazio.</li>}
                    {profileEmailMissing && <li>E-mail vazio.</li>}
                    {profileEmailInvalid && <li>E-mail inválido.</li>}
                    {warningsPending && <li>Avisos não reconhecidos.</li>}
                    {pendingItems.length > 0 && (
                      <li>{pendingItems.length} item(ns) pendente(s) de decisão.</li>
                    )}
                    {!hasVisiblePendencies && <li>Nenhuma pendência visível.</li>}
                  </ul>
                  {hasVisiblePendencies && (
                    <p className="text-xs text-slate-500">
                      Aceite/rejeite itens marcados para revisão e preencha os campos obrigatórios
                      antes de confirmar.
                    </p>
                  )}
                </div>
                <div className="mt-4">
                  <button
                    type="button"
                    onClick={() => void onConfirm()}
                    disabled={!canEdit || saving || hasVisiblePendencies}
                    className="rounded-md bg-green-700 px-4 py-2 text-sm font-medium text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {saving ? 'Confirmando…' : 'Confirmar currículo'}
                  </button>
                </div>
              </>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

function ProfileSection(props: {
  profile: ReviewProfile;
  parsedContact: ResumeReviewDto['parsedResume'] extends infer P
    ? P extends { contact: infer C }
      ? C
      : any
    : any;
  canEdit: boolean;
  saving: boolean;
  editing: boolean;
  draft: ReviewProfile;
  onEdit: () => void;
  onCancel: () => void;
  onDraftChange: (p: ReviewProfile) => void;
  onAccept: () => void;
  onSave: (patch: Record<string, unknown>) => void;
}) {
  const {
    profile,
    parsedContact,
    canEdit,
    saving,
    editing,
    draft,
    onEdit,
    onCancel,
    onDraftChange,
    onAccept,
    onSave,
  } = props;

  const update = (patch: Partial<ReviewProfile>) => onDraftChange({ ...draft, ...patch });
  const updateLink = (idx: number, patch: Partial<{ label: string; url: string }>) => {
    const links = draft.links.map((l, i) => (i === idx ? { ...l, ...patch } : l));
    update({ links });
  };
  const addLink = () => update({ links: [...draft.links, { label: '', url: '' }] });
  const removeLink = (idx: number) => update({ links: draft.links.filter((_, i) => i !== idx) });

  const save = () => {
    const patch: Record<string, unknown> = {};
    if (draft.fullName !== profile.fullName) patch.fullName = draft.fullName;
    if (draft.email !== profile.email) patch.email = draft.email;
    if ((draft.phone ?? '') !== (profile.phone ?? '')) patch.phone = emptyToNull(draft.phone ?? '');
    if ((draft.location ?? '') !== (profile.location ?? ''))
      patch.location = emptyToNull(draft.location ?? '');
    if ((draft.headline ?? '') !== (profile.headline ?? ''))
      patch.headline = emptyToNull(draft.headline ?? '');
    if ((draft.authorizationStatus ?? '') !== (profile.authorizationStatus ?? ''))
      patch.authorizationStatus = emptyToNull(draft.authorizationStatus ?? '');
    const normLinks = (links: { label?: string; url: string }[]) =>
      links.map((l) => ({ label: l.label?.trim() || undefined, url: normalizeLinkInput(l.url) }));
    const draftLinks = normLinks(draft.links);
    const profLinks = normLinks(profile.links);
    if (JSON.stringify(draftLinks) !== JSON.stringify(profLinks)) {
      patch.links = draftLinks.filter((l) => l.url.trim() !== '');
    }
    if (Object.keys(patch).length === 0) {
      onCancel();
      return;
    }
    onSave(patch);
  };

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-medium text-slate-900">Perfil / Contato</h2>
          <p className="mt-1 text-sm text-slate-600">
            Dados canônicos usados no perfil. Aceite ou edite conforme necessário.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {profile.needsReview && (
            <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">Revisar</span>
          )}
          <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
            {decisionLabel(profile.decision)}
          </span>
        </div>
      </div>

      {!editing ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 text-sm">
          <Field label="Nome completo" value={profile.fullName || '-'} />
          <Field label="E-mail" value={profile.email || '-'} />
          <Field label="Telefone" value={profile.phone || '-'} />
          <Field label="Localização" value={profile.location || '-'} />
          <Field label="Título / headline" value={profile.headline || '-'} />
          <Field label="Autorização de trabalho" value={profile.authorizationStatus || '-'} />
          <div className="sm:col-span-2">
            <p className="text-xs font-medium text-slate-500">Links</p>
            {profile.links.length === 0 ? (
              <p className="text-slate-700">-</p>
            ) : (
              <ul className="list-disc pl-5 text-slate-700">
                {profile.links.map((l, i) => (
                  <li key={i}>
                    {l.label ? `${l.label}: ` : ''}
                    {l.url}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Input
            label="Nome completo"
            value={draft.fullName}
            onChange={(v) => update({ fullName: v })}
          />
          <Input
            label="E-mail"
            value={draft.email}
            onChange={(v) => update({ email: v })}
            type="email"
          />
          <Input
            label="Telefone"
            value={draft.phone ?? ''}
            onChange={(v) => update({ phone: v })}
          />
          <Input
            label="Localização"
            value={draft.location ?? ''}
            onChange={(v) => update({ location: v })}
          />
          <Input
            label="Título / headline"
            value={draft.headline ?? ''}
            onChange={(v) => update({ headline: v })}
          />
          <Input
            label="Autorização de trabalho"
            value={draft.authorizationStatus ?? ''}
            onChange={(v) => update({ authorizationStatus: v })}
          />
          <div className="sm:col-span-2">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-slate-700">Links</p>
              <button
                type="button"
                onClick={addLink}
                className="text-sm underline"
                disabled={saving}
              >
                Adicionar link
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Cole a URL completa ou o domínio (ex.: linkedin.com/in/nome).
            </p>
            <div className="mt-2 space-y-2">
              {draft.links.map((l, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
                  <input
                    aria-label={`Rótulo do link ${idx + 1}`}
                    className="rounded border px-2 py-1 text-sm"
                    placeholder="Rótulo (opcional)"
                    value={l.label ?? ''}
                    onChange={(e) => updateLink(idx, { label: e.target.value })}
                  />
                  <input
                    aria-label={`URL do link ${idx + 1}`}
                    className="rounded border px-2 py-1 text-sm"
                    placeholder="https://..."
                    value={l.url}
                    onChange={(e) => updateLink(idx, { url: e.target.value })}
                  />
                  <button
                    type="button"
                    onClick={() => removeLink(idx)}
                    className="rounded border px-2 py-1 text-sm"
                    disabled={saving}
                  >
                    Remover
                  </button>
                </div>
              ))}
              {draft.links.length === 0 && <p className="text-sm text-slate-500">Nenhum link.</p>}
            </div>
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {canEdit && !editing && (
          <>
            <button
              type="button"
              onClick={onEdit}
              disabled={saving}
              className="rounded border px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-60"
            >
              Editar
            </button>
            {profile.decision === 'pending' && (
              <button
                type="button"
                onClick={onAccept}
                disabled={saving}
                className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700 disabled:opacity-60"
              >
                Aceitar dados de contato
              </button>
            )}
          </>
        )}
        {canEdit && editing && (
          <>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700 disabled:opacity-60"
            >
              {saving ? 'Salvando…' : 'Salvar perfil'}
            </button>
            <button
              type="button"
              onClick={onCancel}
              disabled={saving}
              className="rounded border px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-60"
            >
              Cancelar
            </button>
          </>
        )}
      </div>

      {parsedContact && (
        <details className="mt-4 rounded border bg-slate-50 p-3 text-sm">
          <summary className="cursor-pointer font-medium text-slate-700">
            Procedência (parser, somente leitura)
          </summary>
          <div className="mt-2 space-y-2 text-slate-700">
            <p>
              <span className="font-medium">Nome extraído:</span>{' '}
              {parsedContact.fullName?.value ?? '-'}{' '}
              {parsedContact.fullName?.confidence
                ? `(confiança ${confidenceLabel(parsedContact.fullName.confidence)})`
                : ''}
            </p>
            <p>
              <span className="font-medium">E-mail extraído:</span>{' '}
              {parsedContact.email?.value ?? '-'}{' '}
              {parsedContact.email?.confidence
                ? `(confiança ${confidenceLabel(parsedContact.email.confidence)})`
                : ''}
            </p>
            <p>
              <span className="font-medium">Telefone extraído:</span>{' '}
              {parsedContact.phone?.value ?? '-'}
            </p>
            <p>
              <span className="font-medium">Localização extraída:</span>{' '}
              {parsedContact.location?.value ?? '-'}
            </p>
            <div>
              <p className="font-medium">Links literais (parser):</p>
              {Array.isArray(parsedContact.links) && parsedContact.links.length > 0 ? (
                <ul className="list-disc pl-5">
                  {parsedContact.links.map((l: any, i: number) => (
                    <li key={i}>
                      {l.label ? `${l.label}: ` : ''}
                      {l.url}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>-</p>
              )}
            </div>
            {Array.isArray(parsedContact.refs) && parsedContact.refs.length > 0 && (
              <div>
                <p className="font-medium">Referências:</p>
                <ul className="list-disc pl-5">
                  {parsedContact.refs.map((r: any, i: number) => (
                    <li key={i}>
                      <span className="font-mono text-xs">{r.section}</span> · confiança{' '}
                      {confidenceLabel(r.confidence)} · “{r.rawExcerpt}”
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </details>
      )}
    </Card>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="text-slate-800 whitespace-pre-wrap">{value}</p>
    </div>
  );
}

function Input({
  label,
  value,
  onChange,
  type = 'text',
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
}) {
  const id = `f-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <input
        id={id}
        type={type}
        className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function SectionBlock(props: {
  section: SectionKey;
  dto: ResumeReviewDto;
  canEdit: boolean;
  saving: boolean;
  editingItem: { section: SectionKey; itemId: string } | null;
  addingSection: SectionKey | null;
  setEditingItem: (v: { section: SectionKey; itemId: string } | null) => void;
  setAddingSection: (v: SectionKey | null) => void;
  onPatch: (ops: unknown[], opts?: { successNotice?: string }) => Promise<void>;
}) {
  const {
    section,
    dto,
    canEdit,
    saving,
    editingItem,
    addingSection,
    setEditingItem,
    setAddingSection,
    onPatch,
  } = props;
  const review = dto.review!;
  const label = SECTION_LABELS[section];

  const items: ReviewItem<any>[] =
    section === 'summary'
      ? review.summary
        ? [review.summary]
        : []
      : ((review as any)[section] ?? []);
  const isAdding = addingSection === section;

  const remove = (itemId: string) => {
    if (!window.confirm('Remover este item?')) return;
    void onPatch([{ op: 'remove-item', section, itemId }], { successNotice: 'Item removido.' });
  };
  const decide = (itemId: string, decision: 'accepted' | 'rejected') => {
    void onPatch([{ op: 'decide-item', section, itemId, decision }], {
      successNotice: decision === 'accepted' ? 'Item aceito.' : 'Item rejeitado.',
    });
  };

  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-medium text-slate-900">{label}</h2>
        {canEdit && !(section === 'summary' && items.length > 0) && (
          <button
            type="button"
            className="rounded border px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-60"
            disabled={saving}
            onClick={() => {
              setAddingSection(isAdding ? null : section);
              setEditingItem(null);
            }}
          >
            {isAdding ? 'Cancelar adição' : 'Adicionar item'}
          </button>
        )}
      </div>

      {items.length === 0 && !isAdding && (
        <p className="mt-3 text-sm text-slate-600">Nenhum item.</p>
      )}

      <div className="mt-3 space-y-3">
        {items.map((item) => (
          <ItemCard
            key={item.id}
            section={section}
            item={item}
            canEdit={canEdit}
            saving={saving}
            editing={editingItem?.section === section && editingItem.itemId === item.id}
            onEdit={() => {
              setEditingItem({ section, itemId: item.id });
              setAddingSection(null);
            }}
            onCancel={() => setEditingItem(null)}
            onDecide={(d) => decide(item.id, d)}
            onRemove={() => remove(item.id)}
            onSave={(patch) =>
              void onPatch([{ op: 'update-item', section, itemId: item.id, patch }], {
                successNotice: 'Item atualizado.',
              })
            }
          />
        ))}
      </div>

      {isAdding && (
        <AddItemForm
          section={section}
          saving={saving}
          onCancel={() => setAddingSection(null)}
          onAdd={(value) =>
            void onPatch([{ op: 'add-item', section, value }], {
              successNotice: 'Item adicionado.',
            })
          }
        />
      )}
    </Card>
  );
}

function ItemBadges({ item }: { item: ReviewItem<any> }) {
  return (
    <div className="flex flex-wrap gap-1">
      {item.origin === 'user_provided' && (
        <span className="rounded bg-indigo-100 px-2 py-0.5 text-xs text-indigo-800">
          Adicionado por você
        </span>
      )}
      {item.editedByUser && (
        <span className="rounded bg-sky-100 px-2 py-0.5 text-xs text-sky-800">Editado</span>
      )}
      {item.needsReview && (
        <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">Revisar</span>
      )}
      <span
        className={`rounded px-2 py-0.5 text-xs ${item.decision === 'accepted' ? 'bg-green-100 text-green-800' : item.decision === 'rejected' ? 'bg-red-100 text-red-800' : 'bg-slate-100 text-slate-700'}`}
      >
        {decisionLabel(item.decision)}
      </span>
    </div>
  );
}

function SourceRefs({ refs }: { refs: any[] }) {
  if (!refs || refs.length === 0) return null;
  return (
    <details className="mt-2 text-xs text-slate-600">
      <summary className="cursor-pointer">Procedência ({refs.length})</summary>
      <ul className="mt-1 list-disc pl-5 space-y-1">
        {refs.map((r, i) => (
          <li key={i}>
            <span className="font-mono">{r.section}</span> · confiança{' '}
            {confidenceLabel(r.confidence)}
            {r.rawExcerpt ? ` · “${r.rawExcerpt}”` : ''}
          </li>
        ))}
      </ul>
    </details>
  );
}

function ItemCard(props: {
  section: SectionKey;
  item: ReviewItem<any>;
  canEdit: boolean;
  saving: boolean;
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onDecide: (d: 'accepted' | 'rejected') => void;
  onRemove: () => void;
  onSave: (patch: Record<string, unknown>) => void;
}) {
  const { section, item, canEdit, saving, editing, onEdit, onCancel, onDecide, onRemove, onSave } =
    props;
  return (
    <div
      className={`rounded border p-3 ${item.decision === 'rejected' ? 'bg-red-50/30 border-red-200' : 'bg-slate-50'}`}
    >
      <div className="flex items-start justify-between gap-3">
        <ItemBadges item={item} />
        {canEdit && !editing && (
          <div className="flex flex-wrap gap-2 text-xs">
            <button type="button" className="underline" disabled={saving} onClick={onEdit}>
              Editar
            </button>
            {item.decision !== 'accepted' && (
              <button
                type="button"
                className="underline text-green-700"
                disabled={saving}
                onClick={() => onDecide('accepted')}
              >
                Aceitar
              </button>
            )}
            {item.decision !== 'rejected' && (
              <button
                type="button"
                className="underline text-amber-700"
                disabled={saving}
                onClick={() => onDecide('rejected')}
              >
                Rejeitar
              </button>
            )}
            <button
              type="button"
              className="underline text-red-700"
              disabled={saving}
              onClick={onRemove}
            >
              Remover
            </button>
          </div>
        )}
      </div>

      {!editing ? (
        <div className="mt-2">
          <ItemView section={section} data={item.data} />
          <SourceRefs refs={item.sourceRefs} />
        </div>
      ) : (
        <ItemEditor
          section={section}
          initial={item.data}
          saving={saving}
          onCancel={onCancel}
          onSave={onSave}
        />
      )}
    </div>
  );
}

function ItemView({ section, data }: { section: SectionKey; data: any }) {
  if (section === 'summary')
    return <p className="text-sm text-slate-800 whitespace-pre-wrap">{data.text}</p>;
  if (section === 'skills')
    return (
      <p className="text-sm text-slate-800">
        <span className="font-medium">{data.name}</span>
        {data.level ? ` · nível: ${data.level}` : ''}
      </p>
    );
  if (section === 'experiences')
    return (
      <div className="text-sm text-slate-800 space-y-1">
        <p>
          <span className="font-medium">{data.role}</span> — {data.company}
        </p>
        <p className="text-slate-600">
          {[data.location, formatPeriod(data.startDate, data.endDate, data.isCurrent)]
            .filter(Boolean)
            .join(' · ') || '-'}
        </p>
        {Array.isArray(data.bullets) && data.bullets.length > 0 && (
          <ul className="list-disc pl-5">
            {data.bullets.map((b: string, i: number) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        )}
        {Array.isArray(data.skillsMentioned) && data.skillsMentioned.length > 0 && (
          <p className="text-xs text-slate-600">Skills: {data.skillsMentioned.join(', ')}</p>
        )}
      </div>
    );
  if (section === 'educations')
    return (
      <div className="text-sm text-slate-800 space-y-1">
        <p>
          <span className="font-medium">{data.institution}</span>
          {data.degree ? ` — ${data.degree}` : ''}
          {data.fieldOfStudy ? ` (${data.fieldOfStudy})` : ''}
        </p>
        <p className="text-slate-600">{formatPeriod(data.startDate, data.endDate, false) || '-'}</p>
      </div>
    );
  if (section === 'certifications')
    return (
      <div className="text-sm text-slate-800 space-y-1">
        <p>
          <span className="font-medium">{data.name}</span>
          {data.issuer ? ` — ${data.issuer}` : ''}
        </p>
        <p className="text-slate-600">
          {[
            data.issuedAt ? `Emitida: ${formatPartialDate(data.issuedAt)}` : null,
            data.expiresAt ? `Expira: ${formatPartialDate(data.expiresAt)}` : null,
            data.credentialId ? `ID: ${data.credentialId}` : null,
          ]
            .filter(Boolean)
            .join(' · ') || '-'}
        </p>
      </div>
    );
  if (section === 'languages')
    return (
      <p className="text-sm text-slate-800">
        <span className="font-medium">{data.language}</span>
        {data.proficiency ? ` · ${data.proficiency}` : ''}
      </p>
    );
  if (section === 'projects')
    return (
      <div className="text-sm text-slate-800 space-y-1">
        <p className="font-medium">{data.name}</p>
        {data.description && <p className="whitespace-pre-wrap">{data.description}</p>}
        <p className="text-slate-600">
          {[data.url, formatPeriod(data.startDate, data.endDate, false)]
            .filter(Boolean)
            .join(' · ') || '-'}
        </p>
        {Array.isArray(data.skillsMentioned) && data.skillsMentioned.length > 0 && (
          <p className="text-xs text-slate-600">Skills: {data.skillsMentioned.join(', ')}</p>
        )}
      </div>
    );
  return <pre className="text-xs">{JSON.stringify(data, null, 2)}</pre>;
}

function formatPartialDate(d?: any): string {
  if (!d || typeof d.year !== 'number') return '-';
  if (d.precision === 'day' && d.month && d.day)
    return `${String(d.day).padStart(2, '0')}/${String(d.month).padStart(2, '0')}/${d.year}`;
  if (d.precision === 'month' && d.month) return `${String(d.month).padStart(2, '0')}/${d.year}`;
  return String(d.year);
}

function formatPeriod(start?: any, end?: any, isCurrent?: boolean): string {
  const s = start ? formatPartialDate(start) : '';
  const e = isCurrent ? 'Atual' : end ? formatPartialDate(end) : '';
  if (!s && !e) return '';
  return `${s || '?'} — ${e || '?'}`;
}

type DraftObj = Record<string, any>;

function ItemEditor({
  section,
  initial,
  saving,
  onCancel,
  onSave,
}: {
  section: SectionKey;
  initial: any;
  saving: boolean;
  onCancel: () => void;
  onSave: (patch: Record<string, unknown>) => void;
}) {
  const [draft, setDraft] = useState<DraftObj>(() => toDraft(section, initial));
  const [localError, setLocalError] = useState<string | null>(null);

  const save = () => {
    setLocalError(null);
    const built = buildPatch(section, initial, draft);
    if (!built.ok) {
      setLocalError(built.error);
      return;
    }
    if (Object.keys(built.patch).length === 0) {
      onCancel();
      return;
    }
    onSave(built.patch);
  };

  return (
    <div className="mt-3 space-y-3">
      <ItemFormFields section={section} draft={draft} setDraft={setDraft} />
      {localError && <p className="text-xs text-red-700">{localError}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700 disabled:opacity-60"
        >
          {saving ? 'Salvando…' : 'Salvar'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="rounded border px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-60"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}

function AddItemForm({
  section,
  saving,
  onCancel,
  onAdd,
}: {
  section: SectionKey;
  saving: boolean;
  onCancel: () => void;
  onAdd: (value: Record<string, unknown>) => void;
}) {
  const [draft, setDraft] = useState<DraftObj>(() => emptyDraft(section));
  const [localError, setLocalError] = useState<string | null>(null);
  const submit = () => {
    setLocalError(null);
    const built = buildValue(section, draft);
    if (!built.ok) {
      setLocalError(built.error);
      return;
    }
    onAdd(built.value);
  };
  return (
    <div className="mt-4 rounded border border-dashed p-3">
      <p className="text-sm font-medium text-slate-800">Novo item em {SECTION_LABELS[section]}</p>
      <div className="mt-3 space-y-3">
        <ItemFormFields section={section} draft={draft} setDraft={setDraft} />
        {localError && <p className="text-xs text-red-700">{localError}</p>}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={submit}
            disabled={saving}
            className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700 disabled:opacity-60"
          >
            {saving ? 'Salvando…' : 'Adicionar'}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="rounded border px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-60"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}

function toDraft(section: SectionKey, data: any): DraftObj {
  if (section === 'summary') return { text: data.text ?? '' };
  if (section === 'skills') return { name: data.name ?? '', level: data.level ?? '' };
  if (section === 'experiences')
    return {
      company: data.company ?? '',
      role: data.role ?? '',
      location: data.location ?? '',
      start: dateParts(data.startDate),
      end: dateParts(data.endDate),
      isCurrent: !!data.isCurrent,
      bullets: (data.bullets ?? []).join('\n'),
      skillsMentioned: (data.skillsMentioned ?? []).join(', '),
    };
  if (section === 'educations')
    return {
      institution: data.institution ?? '',
      degree: data.degree ?? '',
      fieldOfStudy: data.fieldOfStudy ?? '',
      start: dateParts(data.startDate),
      end: dateParts(data.endDate),
    };
  if (section === 'certifications')
    return {
      name: data.name ?? '',
      issuer: data.issuer ?? '',
      issuedAt: dateParts(data.issuedAt),
      expiresAt: dateParts(data.expiresAt),
      credentialId: data.credentialId ?? '',
    };
  if (section === 'languages')
    return { language: data.language ?? '', proficiency: data.proficiency ?? '' };
  if (section === 'projects')
    return {
      name: data.name ?? '',
      description: data.description ?? '',
      url: data.url ?? '',
      start: dateParts(data.startDate),
      end: dateParts(data.endDate),
      skillsMentioned: (data.skillsMentioned ?? []).join(', '),
    };
  return {};
}
function emptyDraft(section: SectionKey): DraftObj {
  if (section === 'summary') return { text: '' };
  if (section === 'skills') return { name: '', level: '' };
  if (section === 'experiences')
    return {
      company: '',
      role: '',
      location: '',
      start: { year: '', month: '', day: '' },
      end: { year: '', month: '', day: '' },
      isCurrent: false,
      bullets: '',
      skillsMentioned: '',
    };
  if (section === 'educations')
    return {
      institution: '',
      degree: '',
      fieldOfStudy: '',
      start: { year: '', month: '', day: '' },
      end: { year: '', month: '', day: '' },
    };
  if (section === 'certifications')
    return {
      name: '',
      issuer: '',
      issuedAt: { year: '', month: '', day: '' },
      expiresAt: { year: '', month: '', day: '' },
      credentialId: '',
    };
  if (section === 'languages') return { language: '', proficiency: '' };
  if (section === 'projects')
    return {
      name: '',
      description: '',
      url: '',
      start: { year: '', month: '', day: '' },
      end: { year: '', month: '', day: '' },
      skillsMentioned: '',
    };
  return {};
}

function buildDateFromDraft(d: any): any | null | 'invalid' {
  if (!d) return null;
  return parsePartialDateInput(d.year ?? '', d.month ?? '', d.day ?? '');
}

function linesToList(v: string): string[] {
  return v
    .split(/\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}
function commaToList(v: string): string[] {
  return v
    .split(/,/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function buildValue(
  section: SectionKey,
  draft: DraftObj,
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const err = (m: string) => ({ ok: false as const, error: m });
  if (section === 'summary') {
    if (!draft.text.trim()) return err('Resumo é obrigatório.');
    return { ok: true, value: { text: draft.text } };
  }
  if (section === 'skills') {
    if (!draft.name.trim()) return err('Nome da habilidade é obrigatório.');
    const v: any = { name: draft.name };
    if (draft.level) v.level = draft.level;
    return { ok: true, value: v };
  }
  if (section === 'experiences') {
    if (!draft.company.trim()) return err('Empresa é obrigatória.');
    if (!draft.role.trim()) return err('Cargo é obrigatório.');
    const start = buildDateFromDraft(draft.start);
    const end = buildDateFromDraft(draft.end);
    if (start === 'invalid' || end === 'invalid')
      return err('Data inválida. Use ano/mês/dia numéricos.');
    if (draft.isCurrent && end) return err('Experiência atual não deve ter data de fim.');
    const v: any = {
      company: draft.company,
      role: draft.role,
      isCurrent: !!draft.isCurrent,
      bullets: linesToList(draft.bullets || ''),
      skillsMentioned: commaToList(draft.skillsMentioned || ''),
    };
    if (draft.location.trim()) v.location = draft.location;
    if (start) v.startDate = start;
    if (end) v.endDate = end;
    return { ok: true, value: v };
  }
  if (section === 'educations') {
    if (!draft.institution.trim()) return err('Instituição é obrigatória.');
    const start = buildDateFromDraft(draft.start);
    const end = buildDateFromDraft(draft.end);
    if (start === 'invalid' || end === 'invalid') return err('Data inválida.');
    const v: any = { institution: draft.institution };
    if (draft.degree.trim()) v.degree = draft.degree;
    if (draft.fieldOfStudy.trim()) v.fieldOfStudy = draft.fieldOfStudy;
    if (start) v.startDate = start;
    if (end) v.endDate = end;
    return { ok: true, value: v };
  }
  if (section === 'certifications') {
    if (!draft.name.trim()) return err('Nome da certificação é obrigatório.');
    const issuedAt = buildDateFromDraft(draft.issuedAt);
    const expiresAt = buildDateFromDraft(draft.expiresAt);
    if (issuedAt === 'invalid' || expiresAt === 'invalid') return err('Data inválida.');
    const v: any = { name: draft.name };
    if (draft.issuer.trim()) v.issuer = draft.issuer;
    if (draft.credentialId.trim()) v.credentialId = draft.credentialId;
    if (issuedAt) v.issuedAt = issuedAt;
    if (expiresAt) v.expiresAt = expiresAt;
    return { ok: true, value: v };
  }
  if (section === 'languages') {
    if (!draft.language.trim()) return err('Idioma é obrigatório.');
    const v: any = { language: draft.language };
    if (draft.proficiency) v.proficiency = draft.proficiency;
    return { ok: true, value: v };
  }
  if (section === 'projects') {
    if (!draft.name.trim()) return err('Nome do projeto é obrigatório.');
    const start = buildDateFromDraft(draft.start);
    const end = buildDateFromDraft(draft.end);
    if (start === 'invalid' || end === 'invalid') return err('Data inválida.');
    const v: any = { name: draft.name };
    if (draft.description.trim()) v.description = draft.description;
    if (draft.url.trim()) v.url = draft.url;
    if (start) v.startDate = start;
    if (end) v.endDate = end;
    const sm = commaToList(draft.skillsMentioned || '');
    if (sm.length > 0) v.skillsMentioned = sm;
    return { ok: true, value: v };
  }
  return err('Seção inválida.');
}

function sameJson(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function buildPatch(
  section: SectionKey,
  initial: any,
  draft: DraftObj,
): { ok: true; patch: Record<string, unknown> } | { ok: false; error: string } {
  const err = (m: string) => ({ ok: false as const, error: m });
  const patch: Record<string, unknown> = {};
  if (section === 'summary') {
    if (!draft.text.trim()) return err('Resumo é obrigatório.');
    if (draft.text !== initial.text) patch.text = draft.text;
    return { ok: true, patch };
  }
  if (section === 'skills') {
    if (!draft.name.trim()) return err('Nome da habilidade é obrigatório.');
    if (draft.name !== initial.name) patch.name = draft.name;
    const oldLevel = initial.level ?? '';
    if (draft.level !== oldLevel) patch.level = draft.level ? draft.level : null;
    return { ok: true, patch };
  }
  if (section === 'experiences') {
    if (!draft.company.trim()) return err('Empresa é obrigatória.');
    if (!draft.role.trim()) return err('Cargo é obrigatório.');
    const start = buildDateFromDraft(draft.start);
    const end = buildDateFromDraft(draft.end);
    if (start === 'invalid' || end === 'invalid')
      return err('Data inválida. Use ano/mês/dia numéricos.');
    if (draft.isCurrent && end) return err('Experiência atual não deve ter data de fim.');
    if (draft.company !== initial.company) patch.company = draft.company;
    if (draft.role !== initial.role) patch.role = draft.role;
    if ((draft.location ?? '') !== (initial.location ?? ''))
      patch.location = emptyToNull(draft.location ?? '');
    if (!sameJson(start, initial.startDate ?? null)) patch.startDate = start;
    if (!sameJson(end, initial.endDate ?? null)) patch.endDate = end;
    if (!!draft.isCurrent !== !!initial.isCurrent) patch.isCurrent = !!draft.isCurrent;
    const bullets = linesToList(draft.bullets || '');
    if (!sameJson(bullets, initial.bullets ?? [])) patch.bullets = bullets;
    const sm = commaToList(draft.skillsMentioned || '');
    if (!sameJson(sm, initial.skillsMentioned ?? [])) patch.skillsMentioned = sm;
    return { ok: true, patch };
  }
  if (section === 'educations') {
    if (!draft.institution.trim()) return err('Instituição é obrigatória.');
    const start = buildDateFromDraft(draft.start);
    const end = buildDateFromDraft(draft.end);
    if (start === 'invalid' || end === 'invalid') return err('Data inválida.');
    if (draft.institution !== initial.institution) patch.institution = draft.institution;
    if ((draft.degree ?? '') !== (initial.degree ?? ''))
      patch.degree = emptyToNull(draft.degree ?? '');
    if ((draft.fieldOfStudy ?? '') !== (initial.fieldOfStudy ?? ''))
      patch.fieldOfStudy = emptyToNull(draft.fieldOfStudy ?? '');
    if (!sameJson(start, initial.startDate ?? null)) patch.startDate = start;
    if (!sameJson(end, initial.endDate ?? null)) patch.endDate = end;
    return { ok: true, patch };
  }
  if (section === 'certifications') {
    if (!draft.name.trim()) return err('Nome da certificação é obrigatório.');
    const issuedAt = buildDateFromDraft(draft.issuedAt);
    const expiresAt = buildDateFromDraft(draft.expiresAt);
    if (issuedAt === 'invalid' || expiresAt === 'invalid') return err('Data inválida.');
    if (draft.name !== initial.name) patch.name = draft.name;
    if ((draft.issuer ?? '') !== (initial.issuer ?? ''))
      patch.issuer = emptyToNull(draft.issuer ?? '');
    if ((draft.credentialId ?? '') !== (initial.credentialId ?? ''))
      patch.credentialId = emptyToNull(draft.credentialId ?? '');
    if (!sameJson(issuedAt, initial.issuedAt ?? null)) patch.issuedAt = issuedAt;
    if (!sameJson(expiresAt, initial.expiresAt ?? null)) patch.expiresAt = expiresAt;
    return { ok: true, patch };
  }
  if (section === 'languages') {
    if (!draft.language.trim()) return err('Idioma é obrigatório.');
    if (draft.language !== initial.language) patch.language = draft.language;
    const old = initial.proficiency ?? '';
    if (draft.proficiency !== old) patch.proficiency = draft.proficiency ? draft.proficiency : null;
    return { ok: true, patch };
  }
  if (section === 'projects') {
    if (!draft.name.trim()) return err('Nome do projeto é obrigatório.');
    const start = buildDateFromDraft(draft.start);
    const end = buildDateFromDraft(draft.end);
    if (start === 'invalid' || end === 'invalid') return err('Data inválida.');
    if (draft.name !== initial.name) patch.name = draft.name;
    if ((draft.description ?? '') !== (initial.description ?? ''))
      patch.description = emptyToNull(draft.description ?? '');
    if ((draft.url ?? '') !== (initial.url ?? '')) patch.url = emptyToNull(draft.url ?? '');
    if (!sameJson(start, initial.startDate ?? null)) patch.startDate = start;
    if (!sameJson(end, initial.endDate ?? null)) patch.endDate = end;
    const sm = commaToList(draft.skillsMentioned || '');
    if (!sameJson(sm, initial.skillsMentioned ?? [])) patch.skillsMentioned = sm;
    return { ok: true, patch };
  }
  return err('Seção inválida.');
}

function ItemFormFields({
  section,
  draft,
  setDraft,
}: {
  section: SectionKey;
  draft: DraftObj;
  setDraft: (d: DraftObj) => void;
}) {
  const set = (k: string, v: any) => setDraft({ ...draft, [k]: v });
  const setDate = (k: string, part: 'year' | 'month' | 'day', v: string) =>
    setDraft({ ...draft, [k]: { ...(draft[k] ?? { year: '', month: '', day: '' }), [part]: v } });

  if (section === 'summary') {
    return (
      <div>
        <label className="block text-sm font-medium text-slate-700" htmlFor="summary-text">
          Resumo
        </label>
        <textarea
          id="summary-text"
          className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
          rows={5}
          value={draft.text ?? ''}
          onChange={(e) => set('text', e.target.value)}
        />
      </div>
    );
  }
  if (section === 'skills') {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="skill-name">
            Nome
          </label>
          <input
            id="skill-name"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.name ?? ''}
            onChange={(e) => set('name', e.target.value)}
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="skill-level">
            Nível (opcional)
          </label>
          <select
            id="skill-level"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.level ?? ''}
            onChange={(e) => set('level', e.target.value)}
          >
            <option value="">(não informado)</option>
            <option value="basic">Básico</option>
            <option value="intermediate">Intermediário</option>
            <option value="advanced">Avançado</option>
            <option value="expert">Especialista</option>
          </select>
        </div>
      </div>
    );
  }
  if (section === 'experiences') {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="exp-company">
            Empresa
          </label>
          <input
            id="exp-company"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.company ?? ''}
            onChange={(e) => set('company', e.target.value)}
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="exp-role">
            Cargo
          </label>
          <input
            id="exp-role"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.role ?? ''}
            onChange={(e) => set('role', e.target.value)}
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="exp-location">
            Local (opcional)
          </label>
          <input
            id="exp-location"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.location ?? ''}
            onChange={(e) => set('location', e.target.value)}
          />
        </div>
        <div className="flex items-center gap-2 pt-6">
          <input
            id="exp-current"
            type="checkbox"
            checked={!!draft.isCurrent}
            onChange={(e) => {
              const checked = e.target.checked;
              setDraft({
                ...draft,
                isCurrent: checked,
                end: checked ? { year: '', month: '', day: '' } : draft.end,
              });
            }}
          />
          <label htmlFor="exp-current" className="text-sm text-slate-700">
            Emprego atual
          </label>
        </div>
        <DateFields
          label="Início"
          value={draft.start}
          onChange={(p, v) => setDate('start', p, v)}
        />
        {!draft.isCurrent && (
          <DateFields label="Fim" value={draft.end} onChange={(p, v) => setDate('end', p, v)} />
        )}
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-slate-700" htmlFor="exp-bullets">
            Bullets (uma por linha)
          </label>
          <textarea
            id="exp-bullets"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            rows={4}
            value={draft.bullets ?? ''}
            onChange={(e) => set('bullets', e.target.value)}
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-slate-700" htmlFor="exp-skills">
            Skills mencionadas (separadas por vírgula)
          </label>
          <input
            id="exp-skills"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.skillsMentioned ?? ''}
            onChange={(e) => set('skillsMentioned', e.target.value)}
          />
        </div>
      </div>
    );
  }
  if (section === 'educations') {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="edu-inst">
            Instituição
          </label>
          <input
            id="edu-inst"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.institution ?? ''}
            onChange={(e) => set('institution', e.target.value)}
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="edu-degree">
            Grau (opcional)
          </label>
          <input
            id="edu-degree"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.degree ?? ''}
            onChange={(e) => set('degree', e.target.value)}
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="edu-field">
            Área de estudo (opcional)
          </label>
          <input
            id="edu-field"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.fieldOfStudy ?? ''}
            onChange={(e) => set('fieldOfStudy', e.target.value)}
          />
        </div>
        <div />
        <DateFields
          label="Início"
          value={draft.start}
          onChange={(p, v) => setDate('start', p, v)}
        />
        <DateFields label="Fim" value={draft.end} onChange={(p, v) => setDate('end', p, v)} />
      </div>
    );
  }
  if (section === 'certifications') {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="cert-name">
            Nome
          </label>
          <input
            id="cert-name"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.name ?? ''}
            onChange={(e) => set('name', e.target.value)}
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="cert-issuer">
            Emissor (opcional)
          </label>
          <input
            id="cert-issuer"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.issuer ?? ''}
            onChange={(e) => set('issuer', e.target.value)}
          />
        </div>
        <DateFields
          label="Emissão"
          value={draft.issuedAt}
          onChange={(p, v) => setDate('issuedAt', p, v)}
        />
        <DateFields
          label="Expiração"
          value={draft.expiresAt}
          onChange={(p, v) => setDate('expiresAt', p, v)}
        />
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="cert-id">
            ID da credencial (opcional)
          </label>
          <input
            id="cert-id"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.credentialId ?? ''}
            onChange={(e) => set('credentialId', e.target.value)}
          />
        </div>
      </div>
    );
  }
  if (section === 'languages') {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="lang-name">
            Idioma
          </label>
          <input
            id="lang-name"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.language ?? ''}
            onChange={(e) => set('language', e.target.value)}
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="lang-prof">
            Proficiência (opcional)
          </label>
          <select
            id="lang-prof"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.proficiency ?? ''}
            onChange={(e) => set('proficiency', e.target.value)}
          >
            <option value="">(não informado)</option>
            <option value="basic">Básico</option>
            <option value="intermediate">Intermediário</option>
            <option value="advanced">Avançado</option>
            <option value="fluent">Fluente</option>
            <option value="native">Nativo</option>
            <option value="unknown">Desconhecido</option>
          </select>
        </div>
      </div>
    );
  }
  if (section === 'projects') {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="proj-name">
            Nome
          </label>
          <input
            id="proj-name"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.name ?? ''}
            onChange={(e) => set('name', e.target.value)}
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="proj-url">
            URL (opcional)
          </label>
          <input
            id="proj-url"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.url ?? ''}
            onChange={(e) => set('url', e.target.value)}
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-slate-700" htmlFor="proj-desc">
            Descrição (opcional)
          </label>
          <textarea
            id="proj-desc"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            rows={3}
            value={draft.description ?? ''}
            onChange={(e) => set('description', e.target.value)}
          />
        </div>
        <DateFields
          label="Início"
          value={draft.start}
          onChange={(p, v) => setDate('start', p, v)}
        />
        <DateFields label="Fim" value={draft.end} onChange={(p, v) => setDate('end', p, v)} />
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-slate-700" htmlFor="proj-skills">
            Skills mencionadas (separadas por vírgula)
          </label>
          <input
            id="proj-skills"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={draft.skillsMentioned ?? ''}
            onChange={(e) => set('skillsMentioned', e.target.value)}
          />
        </div>
      </div>
    );
  }
  return null;
}

function DateFields({
  label,
  value,
  onChange,
}: {
  label: string;
  value: any;
  onChange: (part: 'year' | 'month' | 'day', v: string) => void;
}) {
  const v = value ?? { year: '', month: '', day: '' };
  return (
    <fieldset className="rounded border p-2">
      <legend className="px-1 text-xs font-medium text-slate-600">{label} (ano/mês/dia)</legend>
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="block text-[11px] text-slate-500">Ano</label>
          <input
            className="mt-0.5 w-full rounded border px-2 py-1 text-sm"
            inputMode="numeric"
            value={v.year ?? ''}
            onChange={(e) => onChange('year', e.target.value)}
            placeholder="YYYY"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500">Mês</label>
          <input
            className="mt-0.5 w-full rounded border px-2 py-1 text-sm"
            inputMode="numeric"
            value={v.month ?? ''}
            onChange={(e) => onChange('month', e.target.value)}
            placeholder="MM"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500">Dia</label>
          <input
            className="mt-0.5 w-full rounded border px-2 py-1 text-sm"
            inputMode="numeric"
            value={v.day ?? ''}
            onChange={(e) => onChange('day', e.target.value)}
            placeholder="DD"
          />
        </div>
      </div>
    </fieldset>
  );
}
