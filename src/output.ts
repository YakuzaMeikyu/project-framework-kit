export function excerpt(text: string, max = 1200): string {
  const normalized = text.replace(/\r/g, '').trim();
  return normalized.length > max ? normalized.slice(0, max) + '…' : normalized;
}

export function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function stamp(date: Date): string {
  return String(date.getFullYear()) + pad2(date.getMonth() + 1) + pad2(date.getDate()) + '-' + pad2(date.getHours()) + pad2(date.getMinutes()) + pad2(date.getSeconds());
}

export function safeSlug(value: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return slug || 'check';
}
