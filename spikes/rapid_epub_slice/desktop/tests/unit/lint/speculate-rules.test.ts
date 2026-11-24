import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import plugin, { titleCaseOffenders } from '../../../eslint-rules/speculate.mjs';

const linter = new Linter();
const config = [
  {
    files: ['**/*.tsx'],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { speculate: plugin },
    rules: { 'speculate/sentence-case': 'error' as const, 'speculate/one-verb': 'error' as const },
  },
];
const lint = (code: string) => linter.verify(code, config, 'x.tsx').map((m) => m.message);

describe('titleCaseOffenders', () => {
  it('allows sentence case, names, acronyms and a new sentence', () => {
    expect(titleCaseOffenders('Add to zine')).toEqual([]);
    expect(titleCaseOffenders('Export as PDF')).toEqual([]);
    expect(titleCaseOffenders('Open in Compose. Then press Enter')).toEqual([]);
    expect(titleCaseOffenders('Shift-drag to pan')).toEqual([]);
  });
  it('flags title case', () => {
    expect(titleCaseOffenders('Add To Zine')).toEqual(['To', 'Zine']);
    expect(titleCaseOffenders('Save Group Now')).toEqual(['Group', 'Now']);
  });
});

describe('speculate/sentence-case', () => {
  it('checks JSX text, label-like attributes and label properties', () => {
    expect(lint('const a = <p>Add to zine</p>;')).toEqual([]);
    expect(lint('const a = <p>Add To Zine</p>;')).toHaveLength(1);
    expect(lint('const a = <b aria-label="Save Group" />;')).toHaveLength(1);
    expect(lint("const a = { label: 'Open Variant' };")).toHaveLength(1);
    expect(lint("const a = { label: 'Open variant' };")).toEqual([]);
  });
  it('can be switched off for one line', () => {
    expect(
      lint(
        '// eslint-disable-next-line speculate/sentence-case\nconst a = { label: "Open Variant" };',
      ),
    ).toEqual([]);
  });
});

describe('speculate/one-verb', () => {
  it('rewrites near-synonyms to the one verb', () => {
    expect(lint('const a = <Button>Dismiss</Button>;')).toEqual([
      'Use "Close", not "Dismiss": one verb per action.',
    ]);
    expect(lint("const a = { label: 'Erase page' };")).toEqual([
      'Use "Delete", not "Erase": one verb per action.',
    ]);
    expect(lint('const a = <Button>Delete</Button>;')).toEqual([]);
  });
  it('does not touch plain prose', () => {
    expect(lint('const a = <p>Dismiss the banner</p>;')).toEqual([]);
  });
});
