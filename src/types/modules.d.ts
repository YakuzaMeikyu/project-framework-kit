declare module 'x11' {
  export interface X11Tree {
    root: number;
    parent: number;
    children: number[];
  }
  export interface X11Geometry {
    depth: number;
    windowid: number;
    xPos: number;
    yPos: number;
    width: number;
    height: number;
    borderWidth: number;
  }
  export interface X11WindowAttributes {
    mapState: number;
    klass: number;
    visual: number;
  }
  export interface X11Image {
    depth: number;
    visualId: number;
    data: Buffer;
  }
  export interface X11Client {
    terminate(): void;
    on(event: string, listener: (...args: unknown[]) => void): unknown;
    QueryTree(wid: number, cb: (err: Error | null, tree: X11Tree) => void): void;
    GetGeometry(drawable: number, cb: (err: Error | null, geom: X11Geometry) => void): void;
    GetWindowAttributes(wid: number, cb: (err: Error | null, attrs: X11WindowAttributes) => void): void;
    GetImage(format: number, drawable: number, x: number, y: number, width: number, height: number, planeMask: number, cb: (err: Error | null, image: X11Image) => void): void;
  }
  export interface X11Visual {
    vid: number;
    class: number;
    red_mask: number;
    green_mask: number;
    blue_mask: number;
  }
  export interface X11Screen {
    root: number;
    root_depth: number;
    root_visual: number;
    depths: Record<string, Record<string, X11Visual>>;
  }
  export interface X11Display {
    client: X11Client;
    screen: X11Screen[];
    format: Record<string, { bits_per_pixel: number; scanline_pad: number }>;
    image_byte_order: number;
  }
  export function createClient(options: Record<string, unknown>, callback: (err: Error | null, display: X11Display) => void): X11Client;
}

declare module 'gifenc' {
  export interface GifEncoderLike {
    writeFrame(index: Uint8Array, width: number, height: number, opts?: Record<string, unknown>): void;
    finish(): void;
    bytes(): Uint8Array;
  }
  export function GIFEncoder(options?: Record<string, unknown>): GifEncoderLike;
  export function quantize(rgba: Uint8Array, maxColors: number, opts?: Record<string, unknown>): number[][];
  export function applyPalette(rgba: Uint8Array, palette: number[][], format?: string): Uint8Array;
  const fallback: Record<string, unknown>;
  export default fallback;
}
