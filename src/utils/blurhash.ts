/**
 * Lightweight zero-dependency BlurHash (`xyz.amorgan.blurhash`) decoder
 * for instant Telegram-style blurred photo/video placeholders while E2EE media downloads.
 */

const DIGIT_CHARS =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';

const DIGIT_LOOKUP = (() => {
  const map = new Int8Array(128).fill(-1);
  for (let i = 0; i < DIGIT_CHARS.length; i++) {
    map[DIGIT_CHARS.charCodeAt(i)] = i;
  }
  return map;
})();

function decode83(str: string, start: number, end: number): number {
  let value = 0;
  for (let i = start; i < end; i++) {
    const code = str.charCodeAt(i);
    const digit = code < 128 ? DIGIT_LOOKUP[code] : -1;
    if (digit < 0) return 0;
    value = value * 83 + digit;
  }
  return value;
}

function sRGBToLinear(val: number): number {
  const v = val / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSRGB(val: number): number {
  const v = Math.max(0, Math.min(1, val));
  return v <= 0.0031308
    ? Math.round(v * 12.92 * 255 + 0.5)
    : Math.round((1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255 + 0.5);
}

function signPow(val: number, exp: number): number {
  return Math.sign(val) * Math.pow(Math.abs(val), exp);
}

function decodeDC(val: number): [number, number, number] {
  return [sRGBToLinear(val >> 16), sRGBToLinear((val >> 8) & 255), sRGBToLinear(val & 255)];
}

function decodeAC(val: number, maxVal: number): [number, number, number] {
  const quantR = Math.floor(val / (19 * 19));
  const quantG = Math.floor(val / 19) % 19;
  const quantB = val % 19;
  return [
    signPow((quantR - 9) / 9, 2.0) * maxVal,
    signPow((quantG - 9) / 9, 2.0) * maxVal,
    signPow((quantB - 9) / 9, 2.0) * maxVal,
  ];
}

export function decodeBlurHashPixels(
  blurhash: string,
  width: number,
  height: number
): Uint8ClampedArray | null {
  if (!blurhash || blurhash.length < 6) return null;
  const sizeFlag = decode83(blurhash, 0, 1);
  const numY = Math.floor(sizeFlag / 9) + 1;
  const numX = (sizeFlag % 9) + 1;
  if (blurhash.length !== 4 + 2 * numX * numY) return null;

  const quantMax = decode83(blurhash, 1, 2);
  const maxVal = (quantMax + 1) / 166;

  const colors: [number, number, number][] = new Array(numX * numY);
  colors[0] = decodeDC(decode83(blurhash, 2, 6));
  for (let i = 1; i < colors.length; i++) {
    colors[i] = decodeAC(decode83(blurhash, 4 + i * 2, 6 + i * 2), maxVal);
  }

  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let j = 0; j < numY; j++) {
        const cosY = Math.cos((Math.PI * y * j) / height);
        for (let i = 0; i < numX; i++) {
          const basis = Math.cos((Math.PI * x * i) / width) * cosY;
          const color = colors[i + j * numX];
          r += color[0] * basis;
          g += color[1] * basis;
          b += color[2] * basis;
        }
      }
      const idx = 4 * (x + y * width);
      pixels[idx] = linearToSRGB(r);
      pixels[idx + 1] = linearToSRGB(g);
      pixels[idx + 2] = linearToSRGB(b);
      pixels[idx + 3] = 255;
    }
  }
  return pixels;
}

const dataUrlCache = new Map<string, string | null>();

/**
 * Decodes a Matrix `xyz.amorgan.blurhash` string into a tiny cached PNG data URL
 * suitable as an instant blurred background preview.
 */
export function blurHashToDataUrl(blurhash?: string, width = 24, height = 24): string | null {
  if (!blurhash || typeof document === 'undefined') return null;
  const key = `${blurhash}:${width}x${height}`;
  if (dataUrlCache.has(key)) return dataUrlCache.get(key) ?? null;

  const pixels = decodeBlurHashPixels(blurhash, width, height);
  if (!pixels) {
    dataUrlCache.set(key, null);
    return null;
  }

  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const imgData = ctx.createImageData(width, height);
    imgData.data.set(pixels);
    ctx.putImageData(imgData, 0, 0);
    const url = canvas.toDataURL();
    if (dataUrlCache.size > 160) dataUrlCache.clear();
    dataUrlCache.set(key, url);
    return url;
  } catch {
    dataUrlCache.set(key, null);
    return null;
  }
}
