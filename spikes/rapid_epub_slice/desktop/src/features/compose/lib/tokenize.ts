// Port of godot/speculate/text/sp_text_tokens.gd: mirrors the engine's tokenizer (text_ops.py). Used for read-only
// text (passages, the Original before any variant exists). Variant text uses the engine's tokens (with POS).
import type { Token } from '../deps';

const WORD = /[\p{L}\p{N}\p{M}]+(?:['’-][\p{L}\p{N}\p{M}]+)*/gu;

export function isSpaceCode(c: number): boolean {
  return (
    c === 32 ||
    (c >= 9 && c <= 13) ||
    (c >= 28 && c <= 31) ||
    c === 0x85 ||
    c === 0xa0 ||
    c === 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) ||
    c === 0x2028 ||
    c === 0x2029 ||
    c === 0x202f ||
    c === 0x205f ||
    c === 0x3000
  );
}

function tok(i: number, cs: number, ce: number, text: string, word: boolean): Token {
  return { occurrence_id: i, char_start: cs, char_end: ce, text, pos: null, is_word: word };
}

function gap(text: string, start: number, end: number, out: Token[]): void {
  let i = start;
  while (i < end) {
    let j = i + 1;
    if (isSpaceCode(text.charCodeAt(i))) while (j < end && isSpaceCode(text.charCodeAt(j))) j++;
    out.push(tok(out.length, i, j, text.slice(i, j), false));
    i = j;
  }
}

/** Tokens cover the whole text with no gaps. */
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let pos = 0;
  for (const m of text.matchAll(WORD)) {
    const s = m.index ?? 0;
    if (s > pos) gap(text, pos, s, out);
    out.push(tok(out.length, s, s + m[0].length, m[0], true));
    pos = s + m[0].length;
  }
  if (pos < text.length) gap(text, pos, text.length, out);
  return out;
}
