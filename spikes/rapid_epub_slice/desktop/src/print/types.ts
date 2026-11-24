// Request and result of PrintService (S7), shared by the renderer (export dialog) and the Electron main process.
// The shared `PrintZineOptions` of the platform layer only knows reader and imposed; these are supersets that travel
// through the same `printZine` channel (the main process reads the extra fields).
export type PrintKind = 'reader' | 'imposed' | 'separations';

export interface PrintRequest {
  kind: PrintKind;
  paper?: string | { w_mm: number; h_mm: number };
  /** Where to write the result (a .pdf path chosen in the save dialog). */
  outputPath?: string;
  /** Folder for one-file-per-ink separations. */
  outputDir?: string;
  /** Crop, fold and cut marks (and registration crosses on separations). Default true. */
  marks?: boolean;
  perInk?: boolean;
  /** Separations: halftone dots (default) or solid areas for pictures. */
  halftone?: boolean;
  overwrite?: boolean;
  /** Riso inks of the zine, in print order (separations). */
  inks?: string[];
  /** Page count, finished size in mm and revision, for sanity checks. */
  pages?: number;
  /** Test hook: render a different route query (e.g. debug=1). */
  query?: string;
}

export type PrintResult =
  | {
      ok: true;
      path: string;
      paths: string[];
      pages: number;
      sheets: number;
      outputPages: number;
      /** The page PDF(s) the print window produced, before imposition. */
      sourcePdfs: string[];
    }
  | { ok: false; code: string; message: string };

/** What the print route puts on `window.__speculatePrint` for the main process to poll. */
export interface PrintSignal {
  ready: boolean;
  error: string | null;
  pages: number;
  /** Finished page size in mm. */
  width: number;
  height: number;
  title: string;
  /** Number of text frames that still overflow after fitting. */
  overflow: number;
}

export function asPrintRequest(v: unknown): PrintRequest {
  return v as PrintRequest;
}
