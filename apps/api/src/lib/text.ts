export function normalizeN5(value: string): string {
  // Trim, collapse whitespace, remove control chars (except we already trim/collapse)
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      // treat control chars as space separators (collapse later)
      out += ' ';
    } else {
      out += value[i];
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function isBlank(value: string | undefined | null): boolean {
  return !value || normalizeN5(value).length === 0;
}
