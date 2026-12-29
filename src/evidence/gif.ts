import * as gifencModule from 'gifenc';

interface GifEncoderInstance {
  writeFrame(index: Uint8Array, width: number, height: number, opts?: Record<string, unknown>): void;
  finish(): void;
  bytes(): Uint8Array;
}

interface GifencApi {
  GIFEncoder: () => GifEncoderInstance;
  quantize: (rgba: Uint8Array, maxColors: number, opts?: Record<string, unknown>) => number[][];
  applyPalette: (rgba: Uint8Array, palette: number[][], format?: string) => Uint8Array;
}

function gifencApi(): GifencApi {
  const mod = gifencModule as unknown as Record<string, unknown>;
  const candidate = (mod.GIFEncoder ? mod : (mod.default as Record<string, unknown> | undefined) ?? {}) as unknown as GifencApi;
  if (typeof candidate.GIFEncoder !== 'function' || typeof candidate.quantize !== 'function' || typeof candidate.applyPalette !== 'function') {
    throw new Error('gifenc 模块导出不完整');
  }
  return candidate;
}

export interface GifFrameInput {
  rgba: Uint8Array;
  width: number;
  height: number;
  delayMs: number;
}

export interface GifOptions {
  colors?: number;
  loop?: number;
}

export function encodeAnimatedGif(frames: GifFrameInput[], options: GifOptions = {}): Uint8Array {
  if (!frames.length) throw new Error('没有可编码的 GIF 帧');
  const colors = Math.max(2, Math.min(256, Math.floor(options.colors ?? 128)));
  const api = gifencApi();
  const gif = api.GIFEncoder();
  for (const frame of frames) {
    if (frame.rgba.length !== frame.width * frame.height * 4) throw new Error('GIF 帧像素缓冲尺寸不匹配');
    const palette = api.quantize(frame.rgba, colors, { format: 'rgb565' });
    const index = api.applyPalette(frame.rgba, palette, 'rgb565');
    gif.writeFrame(index, frame.width, frame.height, { palette, delay: Math.max(20, Math.round(frame.delayMs)) });
  }
  gif.finish();
  return gif.bytes();
}
