import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pythonExe } from '../../../scripts/engine-harness.mjs';

const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pdf_tools.py');

function run<T>(args: string[]): T {
  const out = execFileSync(pythonExe(), ['-I', tool, ...args], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  return JSON.parse(out) as T;
}
export const pdfInfo = (pdf: string) =>
  run<{ pages: number; sizes_mm: [number, number][] }>(['info', pdf]);
export const pdfWords = (pdf: string, page: number) =>
  run<[number, number, number, number, string][]>(['words', pdf, String(page)]);
export const pdfRaster = (pdf: string, page: number, dpi: number, png: string) =>
  run<{ ok: boolean }>(['raster', pdf, String(page), String(dpi), png]);
export const pdfGrey = (pdf: string, page: number) =>
  run<{ spread: number; width: number; height: number }>(['grey', pdf, String(page)]);
export const pdfCoverage = (
  pdf: string,
  page: number,
  r: { x: number; y: number; w: number; h: number },
) =>
  run<{ dark: number; pixels: number }>([
    'coverage',
    pdf,
    String(page),
    String(r.x),
    String(r.y),
    String(r.w),
    String(r.h),
  ]);
export const compareImages = (a: string, b: string) =>
  run<{ size: [number, number]; mean: number; strong: number }>(['compare', a, b]);
