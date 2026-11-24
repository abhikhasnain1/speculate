/** Client-side text exports: TXT and Markdown. (PDF goes through the print service.) */
export function exportName(title: string, kind: 'txt' | 'md'): string {
  const safe = title
    .replace(/[<>:"/|?*]/g, '')
    .split('\\')
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return `${safe || 'Untitled'}.${kind}`;
}

export function toMarkdown(title: string, authors: readonly string[], body: string): string {
  const by = authors.length ? `\n*${authors.join(', ')}*\n` : '';
  return `# ${title}\n${by}\n${body.replace(/\r\n/g, '\n')}\n`;
}
