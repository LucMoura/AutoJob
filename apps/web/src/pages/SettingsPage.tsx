import { useEffect, useMemo, useState } from 'react';
import type { SettingsDto, SettingsInput } from '@autojob/shared';
import { DEFAULT_SETTINGS } from '@autojob/shared';
import { getSettings, hasApiToken, putSettings } from '../api/client';
import { formatApiError, getIssues } from '../api/errors';
import { Banner, Card, FieldError, Loading, PageTitle, formatDate } from '../components/Ui';
import { TokenBanner } from '../components/TokenBanner';

const WEIGHT_KEYS = [
  'required_skills',
  'preferred_skills',
  'experience_years',
  'education',
  'languages',
  'location_workmode',
  'certifications',
] as const;

const WEIGHT_LABELS: Record<(typeof WEIGHT_KEYS)[number], string> = {
  required_skills: 'Skills obrigatórias',
  preferred_skills: 'Skills desejáveis',
  experience_years: 'Anos de experiência',
  education: 'Formação',
  languages: 'Idiomas',
  location_workmode: 'Local/modalidade',
  certifications: 'Certificações',
};

const QUEUES = ['discover', 'analyze', 'tailor', 'apply', 'maintenance'] as const;
const QUEUE_LABELS: Record<(typeof QUEUES)[number], string> = {
  discover: 'Descoberta (discover)',
  analyze: 'Análise (analyze)',
  tailor: 'Personalização (tailor)',
  apply: 'Candidatura (apply)',
  maintenance: 'Manutenção (maintenance)',
};

function toInput(dto: SettingsDto): SettingsInput {
  const { updatedAt: _ignoredUpdatedAt, ...rest } = dto;
  void _ignoredUpdatedAt;
  return rest;
}

function cloneDefaults(): SettingsInput {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as SettingsInput;
}

export function SettingsPage() {
  const tokenOk = hasApiToken();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveIssues, setSaveIssues] = useState<{ path: string; message: string }[]>([]);
  const [success, setSuccess] = useState<string | null>(null);
  const [form, setForm] = useState<SettingsInput>(cloneDefaults());
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const load = async () => {
    if (!tokenOk) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const dto = await getSettings();
      setForm(toInput(dto));
      setUpdatedAt(dto.updatedAt);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [tokenOk]);

  const weightSum = useMemo(() => {
    return WEIGHT_KEYS.reduce((acc, k) => acc + (Number(form.matching.weights[k]) || 0), 0);
  }, [form]);

  const set = <K extends keyof SettingsInput>(key: K, value: SettingsInput[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const onSave = async () => {
    setSaving(true);
    setSaveError(null);
    setSaveIssues([]);
    setSuccess(null);
    try {
      // ensure numeric fields are numbers
      const payload: SettingsInput = {
        ...form,
        discovery: { ...form.discovery, intervalMinutes: Number(form.discovery.intervalMinutes) },
        matching: {
          ...form.matching,
          eligibleThreshold: Number(form.matching.eligibleThreshold),
          reviewThreshold: Number(form.matching.reviewThreshold),
          weights: {
            required_skills: Number(form.matching.weights.required_skills),
            preferred_skills: Number(form.matching.weights.preferred_skills),
            experience_years: Number(form.matching.weights.experience_years),
            education: Number(form.matching.weights.education),
            languages: Number(form.matching.weights.languages),
            location_workmode: Number(form.matching.weights.location_workmode),
            certifications: Number(form.matching.weights.certifications),
          },
        },
        apply: { ...form.apply, dailyLimit: Number(form.apply.dailyLimit) },
        tailoring: {
          ...form.tailoring,
          maxExperiences: Number(form.tailoring.maxExperiences),
          maxBulletsPerExperience: Number(form.tailoring.maxBulletsPerExperience),
          maxSkillsListed: Number(form.tailoring.maxSkillsListed),
        },
      };
      const dto = await putSettings(payload);
      setForm(toInput(dto));
      setUpdatedAt(dto.updatedAt);
      setSuccess('Configurações salvas.');
    } catch (err) {
      setSaveError(formatApiError(err));
      setSaveIssues(
        getIssues((err as any)?.details).map((i) => ({ path: i.path, message: i.message })),
      );
    } finally {
      setSaving(false);
    }
  };

  const issue = (path: string) =>
    saveIssues.find((i) => i.path === path || i.path.endsWith(path))?.message;

  if (!tokenOk) {
    return (
      <div>
        <PageTitle
          title="Configurações"
          subtitle="Ajuste preferências de descoberta, matching e aplicação."
        />
        <TokenBanner />
      </div>
    );
  }

  if (loading)
    return (
      <Card>
        <Loading label="Carregando configurações…" />
      </Card>
    );

  if (error) {
    return (
      <div className="space-y-4">
        <PageTitle title="Configurações" />
        <Banner
          kind="error"
          title="Não foi possível carregar as configurações"
          onRetry={() => void load()}
        >
          <p>{error}</p>
        </Banner>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageTitle
        title="Configurações"
        subtitle="Ajuste preferências de descoberta, matching e aplicação."
      />

      {saveError && (
        <Banner kind="error" title="Não foi possível salvar as configurações">
          <p>{saveError}</p>
          {saveIssues.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-xs">
              {saveIssues.map((i, idx) => (
                <li key={idx}>
                  <span className="font-mono">{i.path || 'campo'}</span>: {i.message}
                </li>
              ))}
            </ul>
          )}
        </Banner>
      )}
      {success && (
        <Banner kind="success" title={success}>
          <p>Última atualização: {formatDate(updatedAt ?? undefined)}</p>
        </Banner>
      )}

      <Card>
        <h2 className="text-lg font-medium text-slate-900">Geral</h2>
        <div className="mt-3 flex items-center gap-2">
          <input
            id="killSwitch"
            type="checkbox"
            checked={form.killSwitch}
            onChange={(e) => set('killSwitch', e.target.checked)}
          />
          <label htmlFor="killSwitch" className="text-sm text-slate-700">
            Kill switch global (pausa ações automáticas)
          </label>
        </div>
        <FieldError message={issue('killSwitch')} />
      </Card>

      <Card>
        <h2 className="text-lg font-medium text-slate-900">Descoberta</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div className="flex items-center gap-2">
            <input
              id="discovery-enabled"
              type="checkbox"
              checked={form.discovery.enabled}
              onChange={(e) => set('discovery', { ...form.discovery, enabled: e.target.checked })}
            />
            <label htmlFor="discovery-enabled" className="text-sm text-slate-700">
              Habilitar descoberta
            </label>
          </div>
          <div>
            <label
              htmlFor="discovery-interval"
              className="block text-sm font-medium text-slate-700"
            >
              Intervalo (minutos, 5–1440)
            </label>
            <input
              id="discovery-interval"
              type="number"
              min={5}
              max={1440}
              className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
              value={form.discovery.intervalMinutes}
              onChange={(e) =>
                set('discovery', { ...form.discovery, intervalMinutes: Number(e.target.value) })
              }
            />
            <FieldError message={issue('discovery.intervalMinutes')} />
          </div>
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-medium text-slate-900">Matching</h2>
        <p className="mt-1 text-sm text-slate-600">
          Pesos por dimensão (soma deve ser 1.0). Thresholds 0–100; review ≤ eligible.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {WEIGHT_KEYS.map((k) => (
            <div key={k}>
              <label htmlFor={`w-${k}`} className="block text-sm font-medium text-slate-700">
                {WEIGHT_LABELS[k]}
              </label>
              <input
                id={`w-${k}`}
                type="number"
                min={0}
                max={1}
                step={0.01}
                className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
                value={form.matching.weights[k]}
                onChange={(e) =>
                  set('matching', {
                    ...form.matching,
                    weights: { ...form.matching.weights, [k]: Number(e.target.value) },
                  })
                }
              />
              <FieldError message={issue(`matching.weights.${k}`)} />
            </div>
          ))}
        </div>
        <div className="mt-3 text-sm">
          <span
            className={`font-medium ${Math.abs(weightSum - 1) < 0.001 ? 'text-green-700' : 'text-amber-700'}`}
          >
            Soma dos pesos: {weightSum.toFixed(2)}
          </span>
          {Math.abs(weightSum - 1) >= 0.001 && (
            <span className="ml-2 text-amber-700">(deve ser 1.0)</span>
          )}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="eligible-th" className="block text-sm font-medium text-slate-700">
              Threshold elegível (0–100)
            </label>
            <input
              id="eligible-th"
              type="number"
              min={0}
              max={100}
              className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
              value={form.matching.eligibleThreshold}
              onChange={(e) =>
                set('matching', { ...form.matching, eligibleThreshold: Number(e.target.value) })
              }
            />
            <FieldError message={issue('matching.eligibleThreshold')} />
          </div>
          <div>
            <label htmlFor="review-th" className="block text-sm font-medium text-slate-700">
              Threshold revisão (0–100)
            </label>
            <input
              id="review-th"
              type="number"
              min={0}
              max={100}
              className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
              value={form.matching.reviewThreshold}
              onChange={(e) =>
                set('matching', { ...form.matching, reviewThreshold: Number(e.target.value) })
              }
            />
            <FieldError message={issue('matching.reviewThreshold') || issue('matching')} />
          </div>
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-medium text-slate-900">Aplicação</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="apply-mode" className="block text-sm font-medium text-slate-700">
              Modo
            </label>
            <select
              id="apply-mode"
              className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
              value={form.apply.mode}
              onChange={(e) =>
                set('apply', {
                  ...form.apply,
                  mode: e.target.value as SettingsInput['apply']['mode'],
                })
              }
            >
              <option value="manual">Manual</option>
              <option value="approved">Aprovado (approved)</option>
              <option value="auto">Automático (auto)</option>
            </select>
            <FieldError message={issue('apply.mode')} />
          </div>
          <div>
            <label htmlFor="daily-limit" className="block text-sm font-medium text-slate-700">
              Limite diário (1–200)
            </label>
            <input
              id="daily-limit"
              type="number"
              min={1}
              max={200}
              className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
              value={form.apply.dailyLimit}
              onChange={(e) => set('apply', { ...form.apply, dailyLimit: Number(e.target.value) })}
            />
            <FieldError message={issue('apply.dailyLimit')} />
          </div>
        </div>
        <div className="mt-4">
          <p className="text-sm font-medium text-slate-700">Filas pausadas</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {QUEUES.map((q) => {
              const checked = form.apply.pausedQueues.includes(q);
              return (
                <label key={q} className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...form.apply.pausedQueues, q]
                        : form.apply.pausedQueues.filter((x) => x !== q);
                      set('apply', {
                        ...form.apply,
                        pausedQueues: next as SettingsInput['apply']['pausedQueues'],
                      });
                    }}
                  />
                  {QUEUE_LABELS[q]}
                </label>
              );
            })}
          </div>
          <FieldError message={issue('apply.pausedQueues')} />
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-medium text-slate-900">Personalização (tailoring)</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <NumField
            id="t-max-exp"
            label="Máx. experiências (1–20)"
            value={form.tailoring.maxExperiences}
            min={1}
            max={20}
            onChange={(v) => set('tailoring', { ...form.tailoring, maxExperiences: v })}
            error={issue('tailoring.maxExperiences')}
          />
          <NumField
            id="t-max-bullets"
            label="Máx. bullets por experiência (1–20)"
            value={form.tailoring.maxBulletsPerExperience}
            min={1}
            max={20}
            onChange={(v) => set('tailoring', { ...form.tailoring, maxBulletsPerExperience: v })}
            error={issue('tailoring.maxBulletsPerExperience')}
          />
          <NumField
            id="t-max-skills"
            label="Máx. skills listadas (1–100)"
            value={form.tailoring.maxSkillsListed}
            min={1}
            max={100}
            onChange={(v) => set('tailoring', { ...form.tailoring, maxSkillsListed: v })}
            error={issue('tailoring.maxSkillsListed')}
          />
          <div>
            <label htmlFor="t-order" className="block text-sm font-medium text-slate-700">
              Ordenar experiências por
            </label>
            <select
              id="t-order"
              className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
              value={form.tailoring.orderExperiencesBy}
              onChange={(e) =>
                set('tailoring', {
                  ...form.tailoring,
                  orderExperiencesBy: e.target.value as 'recency' | 'relevance',
                })
              }
            >
              <option value="relevance">Relevância</option>
              <option value="recency">Recência</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={form.tailoring.includeProjects}
              onChange={(e) =>
                set('tailoring', { ...form.tailoring, includeProjects: e.target.checked })
              }
            />
            Incluir projetos
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={form.tailoring.includeCertifications}
              onChange={(e) =>
                set('tailoring', { ...form.tailoring, includeCertifications: e.target.checked })
              }
            />
            Incluir certificações
          </label>
        </div>
      </Card>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void onSave()}
          disabled={saving}
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-60"
        >
          {saving ? 'Salvando…' : 'Salvar configurações'}
        </button>
        {updatedAt && (
          <span className="text-xs text-slate-500">
            Última atualização: {formatDate(updatedAt)}
          </span>
        )}
      </div>
    </div>
  );
}

function NumField({
  id,
  label,
  value,
  min,
  max,
  onChange,
  error,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  error?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <input
        id={id}
        type="number"
        min={min}
        max={max}
        className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <FieldError message={error} />
    </div>
  );
}
