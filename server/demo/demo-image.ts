import { deflateSync } from "node:zlib";

/**
 * Phase DEMO: the demo cast's photo for its paid post, drawn in code (a
 * sunset over water with a bridge), so the demo uses no image anyone else
 * owns. A plain PNG encoder: RGB, no filtering, one IDAT chunk.
 */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 0);
  return Buffer.concat([head, data, crc]);
}

export function encodePng(width: number, height: number, rgb: Uint8Array): Uint8Array {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    Buffer.from(rgb.buffer, rgb.byteOffset + y * width * 3, width * 3).copy(raw, y * (width * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))]);
}

const mix = (a: number, b: number, t: number) => Math.round(a + (b - a) * t);

/** 1200 x 800: an orange sky going dark, the sun on the horizon, its light on the water, and a bridge across. */
export function sunsetPng(width = 1200, height = 800): Uint8Array {
  const rgb = new Uint8Array(width * height * 3);
  const horizon = Math.round(height * 0.62);
  const sun = { x: width * 0.62, y: horizon - 10, r: height * 0.09 };
  const deckTop = Math.round(horizon + height * 0.05);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r: number, g: number, b: number;
      if (y < horizon) {
        const t = y / horizon;
        r = mix(34, 242, t);
        g = mix(38, 107, t);
        b = mix(58, 29, t);
        const d = Math.hypot(x - sun.x, y - sun.y);
        if (d < sun.r) [r, g, b] = [255, 214, 140];
        else if (d < sun.r * 2.4) {
          const glow = 1 - (d - sun.r) / (sun.r * 1.4);
          r = mix(r, 255, glow * 0.6);
          g = mix(g, 190, glow * 0.6);
          b = mix(b, 120, glow * 0.6);
        }
      } else {
        const t = (y - horizon) / (height - horizon);
        r = mix(120, 22, t);
        g = mix(60, 28, t);
        b = mix(40, 44, t);
        // The sun's light on the water: broken horizontal strokes under it.
        const spread = sun.r * (1 + t * 2.5);
        if (Math.abs(x - sun.x) < spread && (y + Math.round(x / 37)) % 9 < 3) {
          r = mix(r, 255, 0.55);
          g = mix(g, 200, 0.55);
          b = mix(b, 130, 0.55);
        }
      }
      // The bridge: a deck and its piers, in silhouette.
      const onDeck = y >= deckTop && y < deckTop + 14;
      const onPier = y >= deckTop && y < height * 0.78 && x % 140 < 16;
      if (onDeck || onPier) [r, g, b] = [18, 18, 22];
      const i = (y * width + x) * 3;
      rgb[i] = r;
      rgb[i + 1] = g;
      rgb[i + 2] = b;
    }
  }
  return encodePng(width, height, rgb);
}
