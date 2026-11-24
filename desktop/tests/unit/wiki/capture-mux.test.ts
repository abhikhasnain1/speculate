import { describe, expect, it } from 'vitest';
import { muxAnimatedWebp } from '../../../scripts/wiki-capture.mjs';

// A minimal lossy WebP: RIFF header and one 'VP8 ' chunk (the payload is not decoded here).
function fakeWebp(payload: number): Buffer {
  const body = Buffer.alloc(payload, 7);
  const head = Buffer.alloc(8);
  head.write('VP8 ', 0, 'latin1');
  head.writeUInt32LE(payload, 4);
  const chunk = Buffer.concat([head, body, payload % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'latin1');
  riff.writeUInt32LE(chunk.length + 4, 4);
  riff.write('WEBP', 8, 'latin1');
  return Buffer.concat([riff, chunk]);
}

describe('wiki capture: animated WebP muxer', () => {
  it('writes a RIFF/WEBP with VP8X (animation flag), ANIM and one ANMF per frame', () => {
    const out = muxAnimatedWebp(
      [
        { data: fakeWebp(11), w: 640, h: 360, ms: 100 },
        { data: fakeWebp(20), w: 640, h: 360, ms: 120 },
      ],
      640,
      360,
    );
    expect(out.toString('latin1', 0, 4)).toBe('RIFF');
    expect(out.readUInt32LE(4)).toBe(out.length - 8);
    expect(out.toString('latin1', 8, 16)).toBe('WEBPVP8X');
    expect(out[20]! & 0x02).toBe(0x02);
    const text = out.toString('latin1');
    expect(text.includes('ANIM')).toBe(true);
    expect(text.split('ANMF').length - 1).toBe(2);
  });

  it('rejects a frame that is not a WebP', () => {
    expect(() =>
      muxAnimatedWebp([{ data: Buffer.from('nope'), w: 2, h: 2, ms: 10 }], 2, 2),
    ).toThrow();
  });
});
