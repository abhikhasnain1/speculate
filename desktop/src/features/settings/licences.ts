/** Bundled assets and the main libraries. The full generated notices file ships with the packaging phase (S8). */
export const LICENCES: readonly { name: string; licence: string; note: string }[] = [
  {
    name: 'Inter',
    licence: 'SIL OFL 1.1',
    note: 'Interface typeface (assets/fonts/OFL-Inter.txt).',
  },
  {
    name: 'Archivo Black',
    licence: 'SIL OFL 1.1',
    note: 'Display typeface (assets/fonts/OFL-ArchivoBlack.txt).',
  },
  {
    name: 'Fraunces',
    licence: 'SIL OFL 1.1',
    note: 'Zine and poem display typeface (assets/fonts/OFL-Fraunces.txt).',
  },
  { name: 'Newsreader', licence: 'SIL OFL 1.1', note: 'Reading typeface.' },
  {
    name: 'JetBrains Mono',
    licence: 'SIL OFL 1.1',
    note: 'Monospace typeface (assets/fonts/OFL-JetBrainsMono.txt).',
  },
  {
    name: 'Ambient and interaction sounds',
    licence: 'Project original',
    note: 'Synthesised for Speculate; no third-party samples.',
  },
  { name: 'Electron', licence: 'MIT', note: 'Desktop runtime.' },
  {
    name: 'React, TanStack Query, Radix UI, cmdk, Tiptap',
    licence: 'MIT',
    note: 'Interface libraries.',
  },
];
