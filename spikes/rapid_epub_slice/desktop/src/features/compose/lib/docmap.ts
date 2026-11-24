// Maps engine character offsets to ProseMirror positions and back. The sheet's document is one paragraph per line of
// text, so a character offset is "paragraph start + offset within it", and a position is "paragraph content start + the
// same offset". Line-break characters ("\n", "\r\n", "\r") are not part of any paragraph; their length is kept so
// engine offsets stay exact.

export interface Para {
  /** Absolute engine offset of the first character. */
  cs: number;
  /** Absolute engine offset just past the last character (the line break, if any, follows). */
  ce: number;
  /** ProseMirror position of the paragraph node (its content starts at pos + 1). */
  pos: number;
}

export interface LineSplit {
  lines: string[];
  /** Length of the break after each line (the last is 0). */
  breaks: number[];
}

export function splitLines(text: string): LineSplit {
  const lines: string[] = [];
  const breaks: number[] = [];
  let start = 0;
  const rx = /\r\n|\n|\r/g;
  for (let m = rx.exec(text); m; m = rx.exec(text)) {
    lines.push(text.slice(start, m.index));
    breaks.push(m[0].length);
    start = m.index + m[0].length;
  }
  lines.push(text.slice(start));
  breaks.push(0);
  return { lines, breaks };
}

export class DocMap {
  readonly paras: Para[];

  constructor(paras: Para[]) {
    this.paras = paras;
  }

  /** From each paragraph's text length and the break lengths (default 1) that follow it. */
  static fromLengths(lengths: readonly number[], breaks: readonly number[], base = 0): DocMap {
    const paras: Para[] = [];
    let cs = base;
    let pos = 0;
    for (let i = 0; i < lengths.length; i++) {
      const len = lengths[i] as number;
      paras.push({ cs, ce: cs + len, pos });
      cs += len + (i < lengths.length - 1 ? ((breaks[i] as number | undefined) ?? 1) : 0);
      pos += len + 2;
    }
    return new DocMap(paras);
  }

  static fromText(text: string, base = 0): DocMap {
    const { lines, breaks } = splitLines(text);
    return DocMap.fromLengths(
      lines.map((l) => l.length),
      breaks,
      base,
    );
  }

  get size(): number {
    const last = this.paras[this.paras.length - 1];
    return last ? last.pos + (last.ce - last.cs) + 2 : 0;
  }

  private paraForChar(c: number): Para | undefined {
    let lo = 0;
    let hi = this.paras.length - 1;
    let found: Para | undefined = this.paras[0];
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const p = this.paras[mid] as Para;
      if (c < p.cs) hi = mid - 1;
      else {
        found = p;
        lo = mid + 1;
      }
    }
    return found;
  }

  /** Character offset to document position. A break character maps to the end of its paragraph. */
  charToPos(c: number): number {
    const p = this.paraForChar(c);
    if (!p) return 0;
    return p.pos + 1 + Math.min(Math.max(c - p.cs, 0), p.ce - p.cs);
  }

  /** Document position to character offset. Between paragraphs it snaps to the nearest content edge. */
  posToChar(pos: number): number {
    let lo = 0;
    let hi = this.paras.length - 1;
    let found: Para | undefined = this.paras[0];
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const p = this.paras[mid] as Para;
      if (pos < p.pos) hi = mid - 1;
      else {
        found = p;
        lo = mid + 1;
      }
    }
    if (!found) return 0;
    return found.cs + Math.min(Math.max(pos - found.pos - 1, 0), found.ce - found.cs);
  }
}
