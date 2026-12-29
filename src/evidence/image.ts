export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function parseCrop(value: string): CropRect {
  const parts = value.split(',').map((item) => Number(item.trim()));
  if (parts.length !== 4 || parts.some((item) => !Number.isInteger(item))) throw new Error('裁剪参数必须是 x,y,w,h 四个整数: ' + value);
  const [x, y, width, height] = parts;
  if (x < 0 || y < 0 || width <= 0 || height <= 0) throw new Error('裁剪参数需满足 x>=0, y>=0, w>0, h>0: ' + value);
  return { x, y, width, height };
}

export function cropRgb(rgb: Uint8Array, width: number, height: number, rect: CropRect): Uint8Array {
  if (rect.x + rect.width > width || rect.y + rect.height > height) {
    throw new Error('裁剪区域超出窗口范围: ' + rect.width + 'x' + rect.height + '+' + rect.x + '+' + rect.y + ' 超出 ' + width + 'x' + height);
  }
  const out = Buffer.alloc(rect.width * rect.height * 3);
  for (let y = 0; y < rect.height; y++) {
    const src = ((rect.y + y) * width + rect.x) * 3;
    Buffer.from(rgb.buffer, rgb.byteOffset + src, rect.width * 3).copy(out, y * rect.width * 3);
  }
  return out;
}

export function resizeRgb(rgb: Uint8Array, width: number, height: number, targetWidth: number, targetHeight: number): Uint8Array {
  if (targetWidth === width && targetHeight === height) return Buffer.from(rgb);
  const src = rgb instanceof Buffer ? rgb : Buffer.from(rgb.buffer, rgb.byteOffset, rgb.byteLength);
  const out = Buffer.alloc(targetWidth * targetHeight * 3);
  for (let y = 0; y < targetHeight; y++) {
    const fy = ((y + 0.5) * height) / targetHeight - 0.5;
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(fy)));
    const y1 = Math.max(0, Math.min(height - 1, y0 + 1));
    const wy = Math.max(0, Math.min(1, fy - y0));
    for (let x = 0; x < targetWidth; x++) {
      const fx = ((x + 0.5) * width) / targetWidth - 0.5;
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(fx)));
      const x1 = Math.max(0, Math.min(width - 1, x0 + 1));
      const wx = Math.max(0, Math.min(1, fx - x0));
      for (let c = 0; c < 3; c++) {
        const p00 = src[(y0 * width + x0) * 3 + c];
        const p10 = src[(y0 * width + x1) * 3 + c];
        const p01 = src[(y1 * width + x0) * 3 + c];
        const p11 = src[(y1 * width + x1) * 3 + c];
        const top = p00 + (p10 - p00) * wx;
        const bottom = p01 + (p11 - p01) * wx;
        out[(y * targetWidth + x) * 3 + c] = Math.round(top + (bottom - top) * wy);
      }
    }
  }
  return out;
}

export function rgbToRgba(rgb: Uint8Array, pixelCount: number): Uint8Array {
  const out = new Uint8Array(pixelCount * 4);
  for (let i = 0, j = 0; i < pixelCount; i++, j += 3) {
    out[i * 4] = rgb[j];
    out[i * 4 + 1] = rgb[j + 1];
    out[i * 4 + 2] = rgb[j + 2];
    out[i * 4 + 3] = 255;
  }
  return out;
}

export function grayThumb(rgb: Uint8Array, width: number, height: number, thumbWidth: number, thumbHeight: number): Uint8Array {
  const out = new Uint8Array(thumbWidth * thumbHeight);
  for (let ty = 0; ty < thumbHeight; ty++) {
    const sy0 = Math.min(height - 1, Math.floor((ty * height) / thumbHeight));
    const sy1 = Math.max(sy0 + 1, Math.min(height, Math.ceil(((ty + 1) * height) / thumbHeight)));
    for (let tx = 0; tx < thumbWidth; tx++) {
      const sx0 = Math.min(width - 1, Math.floor((tx * width) / thumbWidth));
      const sx1 = Math.max(sx0 + 1, Math.min(width, Math.ceil(((tx + 1) * width) / thumbWidth)));
      let sum = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const idx = (sy * width + sx) * 3;
          sum += rgb[idx] * 0.299 + rgb[idx + 1] * 0.587 + rgb[idx + 2] * 0.114;
          count++;
        }
      }
      out[ty * thumbWidth + tx] = Math.round(sum / Math.max(1, count));
    }
  }
  return out;
}
