import { connect } from 'node:net';
import * as x11Module from 'x11';
import type { X11Client, X11Display, X11Geometry, X11Image, X11WindowAttributes } from 'x11';
import type { CropRect } from './image.js';
import { sleep } from './process.js';

interface X11CreateClient {
  createClient: (options: Record<string, unknown>, callback: (err: Error | null, display: X11Display) => void) => X11Client;
}

function x11Api(): X11CreateClient {
  const mod = x11Module as unknown as Record<string, unknown>;
  const candidate = (typeof mod.createClient === 'function' ? mod : (mod.default as Record<string, unknown> | undefined) ?? {}) as unknown as X11CreateClient;
  if (typeof candidate.createClient !== 'function') throw new Error('x11 模块缺少 createClient');
  return candidate;
}

export interface X11Connection {
  display: X11Display;
  client: X11Client;
  root: number;
  queryTree(wid?: number): Promise<number[]>;
  getGeometry(wid: number): Promise<X11Geometry>;
  getAttributes(wid: number): Promise<X11WindowAttributes>;
  getImage(wid: number, x: number, y: number, width: number, height: number): Promise<X11Image>;
  close(): void;
}

function wrapDisplay(display: X11Display): X11Connection {
  const client = display.client;
  const root = display.screen[0].root;
  return {
    display,
    client,
    root,
    queryTree(wid = root) {
      return new Promise((resolve, reject) => {
        client.QueryTree(wid, (err, tree) => (err ? reject(err) : resolve(tree.children ?? [])));
      });
    },
    getGeometry(wid) {
      return new Promise((resolve, reject) => {
        client.GetGeometry(wid, (err, geom) => (err ? reject(err) : resolve(geom)));
      });
    },
    getAttributes(wid) {
      return new Promise((resolve, reject) => {
        client.GetWindowAttributes(wid, (err, attrs) => (err ? reject(err) : resolve(attrs)));
      });
    },
    getImage(wid, x, y, width, height) {
      return new Promise((resolve, reject) => {
        client.GetImage(2, wid, x, y, width, height, 0xffffffff, (err, image) => (err ? reject(err) : resolve(image)));
      });
    },
    close() {
      try {
        client.terminate();
      } catch {
        return;
      }
    },
  };
}

export function connectDisplay(displayName: string, timeoutMs = 5000): Promise<X11Connection> {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    let client: X11Client | null = null;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        client?.terminate();
      } catch {
        void 0;
      }
      rejectPromise(new Error('连接 X11 display ' + displayName + ' 超时'));
    }, timeoutMs);
    try {
      const returned = x11Api().createClient({ display: displayName, shm: false }, (error, display) => {
        if (settled) {
          if (!error) {
            try {
              display.client.terminate();
            } catch {
              void 0;
            }
          }
          return;
        }
        settled = true;
        clearTimeout(timer);
        if (error) {
          rejectPromise(error);
          return;
        }
        resolvePromise(wrapDisplay(display));
      });
      client = returned;
      if (returned && typeof returned.on === 'function') {
        returned.on('error', (error: unknown) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          rejectPromise(error instanceof Error ? error : new Error(String(error)));
        });
      }
    } catch (error) {
      settled = true;
      clearTimeout(timer);
      rejectPromise(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

export function waitForDisplaySocket(displayNumber: number, timeoutMs = 10000): Promise<void> {
  const socketPath = '/tmp/.X11-unix/X' + displayNumber;
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = (): void => {
      const socket = connect(socketPath);
      let settled = false;
      socket.once('connect', () => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve();
      });
      socket.once('error', () => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (Date.now() >= deadline) {
          reject(new Error('等待 Xvfb socket 超时: ' + socketPath));
          return;
        }
        setTimeout(attempt, 100);
      });
    };
    attempt();
  });
}

export interface PixelFormat {
  bytesPerPixel: number;
  scanlinePadBytes: number;
  redMask: number;
  greenMask: number;
  blueMask: number;
  byteOrder: 'little' | 'big';
  depth: number;
}

function lookupFormat(display: X11Display, depth: number): { bitsPerPixel: number; scanlinePad: number } {
  const formats = (display.format ?? {}) as Record<string, { bits_per_pixel?: number; scanline_pad?: number }>;
  const found = formats[String(depth)] ?? formats[depth as unknown as string];
  if (found && found.bits_per_pixel && found.scanline_pad) return { bitsPerPixel: found.bits_per_pixel, scanlinePad: found.scanline_pad };
  return { bitsPerPixel: 32, scanlinePad: 32 };
}

function lookupVisual(display: X11Display, depth: number, visualId: number) {
  const screen = display.screen[0];
  const depths = screen.depths as unknown as Record<string, Record<string, { red_mask: number; green_mask: number; blue_mask: number; vid: number }>>;
  const depthEntry = depths[String(depth)] ?? depths[depth as unknown as string];
  if (!depthEntry) return null;
  const byId = depthEntry[String(visualId)] ?? depthEntry[visualId as unknown as string];
  if (byId) return byId;
  const values = Object.values(depthEntry);
  return values.length ? values[0] : null;
}

export function pixelFormatFor(display: X11Display, depth: number, visualId: number): PixelFormat {
  const format = lookupFormat(display, depth);
  const visual = lookupVisual(display, depth, visualId);
  if (format.bitsPerPixel !== 16 && format.bitsPerPixel !== 24 && format.bitsPerPixel !== 32) throw new Error('不支持的 X11 像素位宽: ' + format.bitsPerPixel);
  return {
    bytesPerPixel: Math.ceil(format.bitsPerPixel / 8),
    scanlinePadBytes: Math.max(1, Math.ceil(format.scanlinePad / 8)),
    redMask: (visual?.red_mask ?? 0xff0000) >>> 0,
    greenMask: (visual?.green_mask ?? 0x00ff00) >>> 0,
    blueMask: (visual?.blue_mask ?? 0x0000ff) >>> 0,
    byteOrder: display.image_byte_order === 1 ? 'big' : 'little',
    depth,
  };
}

function shiftFor(mask: number): number {
  let shift = 0;
  while (shift < 32 && ((mask >>> shift) & 1) === 0) shift++;
  return shift;
}

export function rawToRgb(raw: Uint8Array, width: number, height: number, format: PixelFormat): Buffer {
  const rowBytes = Math.ceil((width * format.bytesPerPixel) / format.scanlinePadBytes) * format.scanlinePadBytes;
  if (raw.length < rowBytes * height) throw new Error('XGetImage 像素数据不足: 期望至少 ' + rowBytes * height + ' 字节，实际 ' + raw.length);
  const out = Buffer.alloc(width * height * 3);
  const rShift = shiftFor(format.redMask);
  const gShift = shiftFor(format.greenMask);
  const bShift = shiftFor(format.blueMask);
  const rMax = format.redMask >>> rShift;
  const gMax = format.greenMask >>> gShift;
  const bMax = format.blueMask >>> bShift;
  const buffer = raw instanceof Buffer ? raw : Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    for (let x = 0; x < width; x++) {
      const offset = row + x * format.bytesPerPixel;
      const value = format.byteOrder === 'little' ? buffer.readUIntLE(offset, format.bytesPerPixel) : buffer.readUIntBE(offset, format.bytesPerPixel);
      const r = rMax > 0 ? Math.round(((value >>> rShift) & rMax) * 255 / rMax) : 0;
      const g = gMax > 0 ? Math.round(((value >>> gShift) & gMax) * 255 / gMax) : 0;
      const b = bMax > 0 ? Math.round(((value >>> bShift) & bMax) * 255 / bMax) : 0;
      const target = (y * width + x) * 3;
      out[target] = r;
      out[target + 1] = g;
      out[target + 2] = b;
    }
  }
  return out;
}

export interface CapturedWindow {
  width: number;
  height: number;
  fullWidth: number;
  fullHeight: number;
  rgb: Buffer;
}

export async function captureWindow(connection: X11Connection, windowId: number, crop?: CropRect): Promise<CapturedWindow> {
  const geom = await connection.getGeometry(windowId);
  const rect = crop ?? { x: 0, y: 0, width: geom.width, height: geom.height };
  if (rect.x + rect.width > geom.width || rect.y + rect.height > geom.height) {
    throw new Error('裁剪区域超出窗口范围: ' + rect.width + 'x' + rect.height + '+' + rect.x + '+' + rect.y + ' 超出 ' + geom.width + 'x' + geom.height);
  }
  const image = await connection.getImage(windowId, rect.x, rect.y, rect.width, rect.height);
  const format = pixelFormatFor(connection.display, image.depth, image.visualId);
  const rgb = rawToRgb(image.data, rect.width, rect.height, format);
  return { width: rect.width, height: rect.height, fullWidth: geom.width, fullHeight: geom.height, rgb };
}

export interface WindowCandidate {
  windowId: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export async function waitForChromeWindow(
  displayName: string,
  expectedWidth: number,
  expectedHeight: number,
  options: { timeoutMs?: number; isChromeAlive?: () => boolean } = {},
): Promise<WindowCandidate> {
  const timeoutMs = options.timeoutMs ?? 20000;
  const deadline = Date.now() + timeoutMs;
  let connection: X11Connection | null = null;
  let lastError: unknown = null;
  try {
    while (Date.now() < deadline) {
      if (options.isChromeAlive && !options.isChromeAlive()) throw new Error('Chrome 在窗口出现前退出');
      try {
        if (!connection) connection = await connectDisplay(displayName, 2500);
        const children = await connection.queryTree();
        const candidates: Array<{ candidate: WindowCandidate; score: number; area: number }> = [];
        for (const wid of [...children].reverse()) {
          try {
            const attrs = await connection.getAttributes(wid);
            if (attrs.klass !== 1 || attrs.mapState !== 2) continue;
            const geom = await connection.getGeometry(wid);
            if (geom.width < 40 || geom.height < 40) continue;
            candidates.push({
              candidate: { windowId: wid, x: geom.xPos, y: geom.yPos, width: geom.width, height: geom.height },
              score: Math.abs(geom.width - expectedWidth) + Math.abs(geom.height - expectedHeight),
              area: geom.width * geom.height,
            });
          } catch {
            continue;
          }
        }
        if (candidates.length) {
          candidates.sort((a, b) => a.score - b.score || b.area - a.area);
          return candidates[0].candidate;
        }
      } catch (error) {
        lastError = error;
        if (connection) {
          connection.close();
          connection = null;
        }
      }
      await sleep(200);
    }
    throw new Error('等待 Chrome 窗口超时（' + timeoutMs + 'ms）' + (lastError instanceof Error ? '：' + lastError.message : ''));
  } finally {
    if (connection) connection.close();
  }
}
