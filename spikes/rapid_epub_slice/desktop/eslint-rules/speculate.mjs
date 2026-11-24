// Local ESLint plugin: Speculate's wording rules over the strings people read (JSX text, label-like attributes and
// `label` / `title` properties of action objects).
//   speculate/sentence-case  Sentence case: "Add to zine", never "Add To Zine". Proper nouns and acronyms are allowed.
//   speculate/one-verb       One verb per action: "Delete", never "Erase"/"Trash"/"Destroy"; "Close", never "Dismiss".
//
// Allowlist: add words to PROPER (capitalised mid-sentence on purpose) or VERBS. A single line can opt out with
// `// eslint-disable-next-line speculate/sentence-case`.

/** Words that are capitalised wherever they appear: product, format, ink and screen names. */
export const PROPER = new Set([
  'Speculate',
  'Wiki',
  'Ollama',
  'Godot',
  'Electron',
  'Markdown',
  'Word',
  'Calibre',
  'Kindle',
  'Riso',
  'Risograph',
  'Figma',
  'Inter',
  'Newsreader',
  'Fraunces',
  'Observe',
  'Compose',
  'Overview',
  'Positions',
  'Zines',
  'Texts',
  'Sources',
  'Collections',
  'Databases',
  'Projects',
  'Trash',
  'Settings',
  'Welcome',
  'Light',
  'Night',
  'System',
  'Windows',
  'Escape',
  'Enter',
  'Tab',
  'Shift',
  'Ctrl',
  'Alt',
  'Delete',
  'Space',
  'Backspace',
  'Home',
  'End',
  'Mod',
  'Cmd',
  'Control',
  'Option',
  'Up',
  'Down',
  'Left',
  'Right',
  'PageUp',
  'PageDown',
  'Python',
  'JavaScript',
  'TypeScript',
  'React',
  'Radix',
  'Moveable',
  'TipTap',
  'Chromium',
  'Unicode',
  'English',
  'Letter',
  'Half',
  'Legal',
  'Tabloid',
  'Reader',
  'Booklet',
  'Mini',
  'Black',
  'Blue',
  'Red',
  'Green',
  'Yellow',
  'Pink',
  'Orange',
  'Purple',
  'Teal',
  'Fluorescent',
  'Medium',
  'Federal',
  'Burgundy',
  'Bright',
  'Sky',
  'Mint',
  'Gold',
  'Violet',
  'Brown',
  'Gray',
  'Grey',
  'Steel',
  'Aqua',
  'Peacock',
  'Scarlet',
  'Cornflower',
  'Marine',
  'Lilac',
  'Hunter',
  // UI names that prose points at ("choose Test connection", "in Jobs", "Show in Explorer")
  'Explorer',
  'Jobs',
  'Library',
  'Models',
  'Embed',
  'Terms',
  'Test',
  'Add',
  'New',
  'Effects',
  'Mono',
  'Moss',
  'Mist',
  'Kelly',
  'Apricot',
  'Sunflower',
  'Ink',
  'Paper',
  'Dark',
  'Raspberry',
  'Cranberry',
  'Cobalt',
]);

/** Verb families: the first entry is the one verb we use; the rest are rewritten to it. */
export const VERBS = {
  Delete: ['Erase', 'Destroy'],
  Close: ['Dismiss', 'Exit'],
  Cancel: ['Abort', 'Nevermind'],
  Save: ['Store', 'Persist'],
  Choose: ['Pick', 'Browse'],
  Add: ['Insert', 'Attach', 'Append'],
  Open: ['Launch'],
  Rename: ['Retitle'],
  Remove: ['Withdraw'],
};
const BANNED = new Map(Object.entries(VERBS).flatMap(([good, bad]) => bad.map((b) => [b, good])));

const TEXT_ATTRS = new Set([
  'label',
  'aria-label',
  'title',
  'placeholder',
  'description',
  'content',
  'confirmLabel',
  'disabledReason',
  'tooltip',
  'alt',
  'emptyText',
  'heading',
]);
const TEXT_PROPS = new Set([
  'label',
  'title',
  'confirmLabel',
  'disabledReason',
  'description',
  'placeholder',
]);

const isWord = (w) => /^[A-Za-z][A-Za-z'’-]*$/.test(w);
const isAcronym = (w) => /^[A-Z0-9]{2,}s?$/.test(w) || /^[A-Z][a-z]*[A-Z]/.test(w); // PDF, EPUBs, iOS, TipTap

/** Words (after the first) that start a capital without being a name, acronym or a new sentence. */
export function titleCaseOffenders(text) {
  const out = [];
  // each sentence starts fresh
  for (const sentence of text.split(/(?<=[.!?:;])\s+|\n+/)) {
    const words = sentence
      .trim()
      .replace(/^[+\-–—•·*]+\s*/, '')
      .split(/\s+/);
    words.forEach((raw, i) => {
      if (i === 0) return;
      const w = raw.split('-')[0].replace(/^[("“‘'[]+|[)"”’'\].,:;!?…]+$/g, '');
      if (!isWord(w) || w.length < 2) return;
      if (!/^[A-Z]/.test(w) || isAcronym(w) || PROPER.has(w)) return;
      out.push(w);
    });
  }
  return out;
}

function stringOf(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0)
    return node.quasis[0].value.cooked;
  return null;
}

const ACTION_ELEMENTS = new Set(['Button', 'IconButton', 'MenuItem']);

function check(context, node, text, { action }) {
  if (!text || /^[\s\d.,:;!?/\\|·•–—-]*$/.test(text)) return;
  const bad = titleCaseOffenders(text);
  if (bad.length >= 1 && context.id === 'sentence-case')
    context.report({
      node,
      messageId: 'case',
      data: { text: text.trim().slice(0, 50), words: bad.join(', ') },
    });
  if (context.id === 'one-verb' && action) {
    const first = text
      .trim()
      .split(/\s+/)[0]
      .replace(/[…:]+$/, '');
    const good = BANNED.get(first);
    if (good) context.report({ node, messageId: 'verb', data: { bad: first, good } });
  }
}

function makeRule(id, messages, description) {
  return {
    meta: { type: 'suggestion', docs: { description }, schema: [], messages },
    create(ctx) {
      const context = { id, report: (d) => ctx.report(d) };
      return {
        JSXText(node) {
          const text = node.value.replace(/\s+/g, ' ').trim();
          const parent = node.parent;
          const el = parent?.type === 'JSXElement' ? parent.openingElement.name : null;
          const name = el && el.type === 'JSXIdentifier' ? el.name : '';
          // Only prose and labels: skip code-like elements
          if (['code', 'kbd', 'pre', 'samp', 'Kbd'].includes(name)) return;
          check(context, node, text, { action: ACTION_ELEMENTS.has(name) });
        },
        JSXAttribute(node) {
          if (node.name.type !== 'JSXIdentifier' || !TEXT_ATTRS.has(node.name.name)) return;
          const v = node.value;
          const s =
            v?.type === 'Literal'
              ? v.value
              : v?.type === 'JSXExpressionContainer'
                ? stringOf(v.expression)
                : null;
          if (typeof s === 'string')
            check(context, node, s, { action: ['label', 'aria-label'].includes(node.name.name) });
        },
        Property(node) {
          if (node.key.type !== 'Identifier' || !TEXT_PROPS.has(node.key.name)) return;
          const s = stringOf(node.value);
          if (s) check(context, node, s, { action: node.key.name === 'label' });
        },
      };
    },
  };
}

export default {
  rules: {
    'sentence-case': makeRule(
      'sentence-case',
      {
        case: 'Use sentence case: "{{text}}" has capitalised {{words}}. Add it to PROPER in eslint-rules/speculate.mjs if it is a name.',
      },
      'Sentence case for strings people read',
    ),
    'one-verb': makeRule(
      'one-verb',
      { verb: 'Use "{{good}}", not "{{bad}}": one verb per action.' },
      'One verb per action',
    ),
  },
};
