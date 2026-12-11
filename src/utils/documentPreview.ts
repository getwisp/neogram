export type DocumentPreviewKind = 'pdf' | 'svg' | 'text';

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'json', 'yaml', 'yml', 'toml', 'xml', 'csv', 'tsv', 'log',
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rs', 'go', 'java', 'kt', 'swift',
  'c', 'cpp', 'cc', 'h', 'hpp', 'cs', 'rb', 'php', 'sh', 'bash', 'zsh', 'fish',
  'html', 'htm', 'css', 'scss', 'less', 'sql', 'graphql', 'ini', 'conf', 'cfg', 'env',
  'dockerfile', 'gitignore', 'diff', 'patch',
]);

export function getDocumentPreviewKind(
  filename: string,
  mimeType?: string
): DocumentPreviewKind | null {
  const cleanName = filename.trim().toLowerCase();
  const mime = (mimeType ?? '').toLowerCase();
  const extMatch = /\.([a-z0-9]+)$/.exec(cleanName);
  const ext = extMatch ? extMatch[1] : '';

  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (mime === 'image/svg+xml' || ext === 'svg') return 'svg';
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript' ||
    mime === 'application/typescript' ||
    TEXT_EXTENSIONS.has(ext)
  ) {
    return 'text';
  }
  return null;
}
