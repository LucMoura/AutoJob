import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigError, ErrorCode } from '@autojob/shared';

export interface ResolveStorageRootOptions {
  envDir?: string;
  repoRoot?: string;
}

function findRepoRoot(startDir: string): string {
  let current = path.resolve(startDir);
  for (let i = 0; i < 20; i++) {
    const pkgPath = path.join(current, 'package.json');
    if (fsSync.existsSync(pkgPath)) {
      try {
        const raw = fsSync.readFileSync(pkgPath, 'utf8');
        const pkg = JSON.parse(raw) as { workspaces?: unknown };
        if (pkg.workspaces !== undefined) {
          return current;
        }
      } catch {
        // ignore and continue walking up
      }
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new ConfigError({
    code: ErrorCode.CONFIG_INVALID,
    message: 'Não foi possível localizar a raiz do repositório',
    statusCode: 500,
    retryable: false,
    details: { reason: 'STORAGE_DIR_INVALID' },
  });
}

export function getDefaultRepoRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return findRepoRoot(here);
}

export function resolveStorageRoot(options: ResolveStorageRootOptions = {}): string {
  const envDir = options.envDir;
  if (envDir === undefined || envDir.trim() === '') {
    const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : getDefaultRepoRoot();
    const resolved = path.resolve(repoRoot, 'storage');
    return assertAbsoluteDir(resolved);
  }
  const trimmed = envDir.trim();
  if (!trimmed) {
    throw invalidStorageDir();
  }
  if (path.isAbsolute(trimmed)) {
    return assertAbsoluteDir(path.resolve(trimmed));
  }
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : getDefaultRepoRoot();
  return assertAbsoluteDir(path.resolve(repoRoot, trimmed));
}

function assertAbsoluteDir(resolved: string): string {
  if (!resolved || !path.isAbsolute(resolved)) {
    throw invalidStorageDir();
  }
  return resolved;
}

function invalidStorageDir(): ConfigError {
  return new ConfigError({
    code: ErrorCode.CONFIG_INVALID,
    message: 'AUTOJOB_STORAGE_DIR inválido',
    statusCode: 500,
    retryable: false,
    details: { reason: 'STORAGE_DIR_INVALID' },
  });
}

export function resolveStoredPath(rel: string, root: string): string {
  if (typeof rel !== 'string' || rel.length === 0) {
    throw invalidStoragePath();
  }
  if (rel.includes('\0') || rel.includes('\\')) {
    throw invalidStoragePath();
  }
  // Strip single legacy prefix
  let normalizedRel = rel;
  if (normalizedRel.startsWith('storage/')) {
    normalizedRel = normalizedRel.slice('storage/'.length);
  }
  if (!normalizedRel || normalizedRel.startsWith('/')) {
    throw invalidStoragePath();
  }
  const segments = normalizedRel.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw invalidStoragePath();
  }
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, ...segments);
  if (resolved === resolvedRoot || !resolved.startsWith(resolvedRoot + path.sep)) {
    throw invalidStoragePath();
  }
  return resolved;
}

function invalidStoragePath(): ConfigError {
  return new ConfigError({
    code: ErrorCode.CONFIG_INVALID,
    message: 'Caminho de storage inválido',
    statusCode: 500,
    retryable: false,
    details: { reason: 'STORAGE_PATH_INVALID' },
  });
}

export async function ensureStorageLayout(root: string): Promise<void> {
  const dirs = [
    root,
    path.join(root, 'resumes'),
    path.join(root, 'resumes', 'original'),
    path.join(root, 'resumes', 'raw'),
    path.join(root, 'resumes', 'tailored'),
  ];
  for (const dir of dirs) {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.chmod(dir, 0o700).catch(() => undefined);
  }
}

export async function writeFileAtomic(
  absolutePath: string,
  data: Uint8Array | string,
  mode = 0o600,
): Promise<void> {
  const dir = path.dirname(absolutePath);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700).catch(() => undefined);
  const tmp = `${absolutePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  await fs.writeFile(tmp, data, { mode });
  await fs.chmod(tmp, mode).catch(() => undefined);
  await fs.rename(tmp, absolutePath);
  await fs.chmod(absolutePath, mode).catch(() => undefined);
}

export async function removeFileIfExists(absolutePath: string): Promise<void> {
  try {
    await fs.unlink(absolutePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    // best-effort cleanup
  }
}

export function toPosixRelative(...segments: string[]): string {
  return segments.filter((s) => s.length > 0).join('/');
}

export function canonicalResumeOriginalPath(resumeId: string, ext: 'pdf' | 'docx'): string {
  return toPosixRelative('resumes', 'original', `${resumeId}.${ext}`);
}

export function canonicalResumeRawPath(resumeId: string): string {
  return toPosixRelative('resumes', 'raw', `${resumeId}.txt`);
}

export function resumeExtensionFromMime(mime: string): 'pdf' | 'docx' | null {
  if (mime === 'application/pdf') return 'pdf';
  if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    return 'docx';
  return null;
}

export function basenamePosix(p: string): string {
  const normalized = p.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}
