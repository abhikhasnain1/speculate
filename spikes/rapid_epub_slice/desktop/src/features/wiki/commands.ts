import type { Command } from '../../ui';
import { navigate } from '../../app/router';
import { ARTICLES, wikiPath } from './articles';

/** Palette commands for the Wiki: "Open Wiki" (F1) and one per article. Registered by the shell, so they are global. */
export function wikiCommands(): Command[] {
  return [
    {
      id: 'nav.wiki',
      title: 'Open Wiki',
      section: 'Help',
      icon: 'help',
      shortcut: 'F1',
      keywords: ['help', 'guide', 'manual', 'documentation', 'how to'],
      run: () => navigate('/wiki'),
    },
    ...ARTICLES.map((a): Command => ({
      id: `wiki.${a.slug}`,
      title: `Wiki: ${a.meta.title}`,
      section: 'Help',
      icon: 'help',
      keywords: ['help', 'guide', a.meta.section, a.meta.summary],
      run: () => navigate(wikiPath(a.slug)),
    })),
  ];
}
