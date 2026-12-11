/**
 * Client-side Animated Sticker Transcoder (`.webm` / `.mp4` / `.tgs` -> Animated WebP / APNG).
 *
 * Why: Matrix's `m.sticker` event is rendered by Element Web, Element X, Cinny, FluffyChat,
 * and Nheko strictly as an `image/*` asset (non-image MIME types like `video/webm` or
 * `application/x-tgsticker` degrade to downloadable file pills in Element).
 *
 * By encoding each frame natively with `<canvas>` and muxing the frames into a standards-
 * compliant Animated WebP (`image/webp`, RFC 9649) — or transparent APNG (`image/png`) on
 * browsers without native canvas WebP encoding (Safari) — animated Telegram stickers animate
 * smoothly with full alpha transparency across Neogram AND Element/Element X with zero WASM.
 */

export interface EncodedAnimatedSticker {
  blob: Blob;
  mimeType: 'image/webp' | 'image/png';
  width: number;
  height: number;
  frameCount: number;
}

interface EncodedFrame {
  bytes: Uint8Array;
  durationMs: number;
}

const MAX_STICKER_SIDE = 256;
const TARGET_FPS = 20;
const MAX_FRAMES = 55;
const WEBP_QUALITY = 0.82;

let cachedWebpEncodeSupport: boolean | null = null;

/** Detects whether the browser's HTMLCanvasElement natively encodes `image/webp` (Chrome/Edge/Firefox). */
export function supportsCanvasWebpEncoding(): boolean {
  if (cachedWebpEncodeSupport !== null) return cachedWebpEncodeSupport;
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    cachedWebpEncodeSupport = c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    cachedWebpEncodeSupport = false;
  }
  return cachedWebpEncodeSupport;
}

function computeTargetDimensions(srcW: number, srcH: number): { width: number; height: number } {
  const safeW = Math.max(1, srcW || 512);
  const safeH = Math.max(1, srcH || 512);
  const scale = Math.min(1, MAX_STICKER_SIDE / Math.max(safeW, safeH));
  // Keep even dimensions (WebP/video-friendly)
  const width = Math.max(32, Math.round((safeW * scale) / 2) * 2);
  const height = Math.max(32, Math.round((safeH * scale) / 2) * 2);
  return { width, height };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function appendOrDedupeFrame(frames: EncodedFrame[], bytes: Uint8Array, durationMs: number): void {
  const prev = frames[frames.length - 1];
  if (prev && bytesEqual(prev.bytes, bytes)) {
    prev.durationMs += durationMs;
    return;
  }
  frames.push({ bytes, durationMs });
}

function canvasToBytes(
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/png',
  quality: number
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode sticker frame'));
          return;
        }
        void blob
          .arrayBuffer()
          .then((buf) => resolve(new Uint8Array(buf)))
          .catch(reject);
      },
      mimeType,
      mimeType === 'image/webp' ? quality : undefined
    );
  });
}

// ==================== Animated WebP RIFF Muxer (RFC 9649) ====================

function writeAscii(buf: Uint8Array, offset: number, str: string): void {
  for (let i = 0; i < str.length; i += 1) {
    buf[offset + i] = str.charCodeAt(i);
  }
}

function readAscii(buf: Uint8Array, offset: number, len: number): string {
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += String.fromCharCode(buf[offset + i]);
  }
  return out;
}

function writeUint16LE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
}

function writeUint24LE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
  buf[offset + 2] = (val >>> 16) & 0xff;
}

function writeUint32LE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
  buf[offset + 2] = (val >>> 16) & 0xff;
  buf[offset + 3] = (val >>> 24) & 0xff;
}

function readUint32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset] |
      (buf[offset + 1] << 8) |
      (buf[offset + 2] << 16) |
      (buf[offset + 3] << 24)) >>>
    0
  );
}

/**
 * Extracts raw bitstream sub-chunks (`ALPH`, `VP8 `, `VP8L`) from a single-frame WebP file
 * so they can be embedded directly inside an `ANMF` animation frame chunk.
 */
export function extractWebpFrameBitstream(webpBytes: Uint8Array): {
  bitstream: Uint8Array;
  hasAlpha: boolean;
} {
  if (
    webpBytes.length < 20 ||
    readAscii(webpBytes, 0, 4) !== 'RIFF' ||
    readAscii(webpBytes, 8, 4) !== 'WEBP'
  ) {
    throw new Error('Invalid WebP frame bytes');
  }

  const slices: Uint8Array[] = [];
  let hasAlpha = false;
  let offset = 12;

  while (offset + 8 <= webpBytes.length) {
    const fourCC = readAscii(webpBytes, offset, 4);
    const chunkSize = readUint32LE(webpBytes, offset + 4);
    const paddedSize = chunkSize + (chunkSize & 1);
    const end = offset + 8 + chunkSize;
    if (end > webpBytes.length) break;

    if (fourCC === 'ALPH' || fourCC === 'VP8 ' || fourCC === 'VP8L') {
      if (fourCC === 'ALPH' || fourCC === 'VP8L') {
        hasAlpha = true;
      }
      // Preserve exact sub-chunk header + payload + even RIFF pad byte
      const subChunk = new Uint8Array(8 + paddedSize);
      subChunk.set(webpBytes.subarray(offset, end), 0);
      slices.push(subChunk);
    }

    offset += 8 + paddedSize;
  }

  if (slices.length === 0) {
    throw new Error('WebP frame contained no VP8/VP8L bitstream');
  }

  const totalLen = slices.reduce((sum, s) => sum + s.length, 0);
  const combined = new Uint8Array(totalLen);
  let pos = 0;
  for (const s of slices) {
    combined.set(s, pos);
    pos += s.length;
  }
  return { bitstream: combined, hasAlpha };
}

/**
 * Muxes single-frame WebP blobs into a standards-compliant looping Animated WebP (RFC 9649).
 */
export function muxAnimatedWebp(
  frames: EncodedFrame[],
  width: number,
  height: number
): Uint8Array {
  if (frames.length === 0) throw new Error('No frames to mux into Animated WebP');
  if (frames.length === 1) return frames[0].bytes;

  const extracted = frames.map((f) => ({
    ...extractWebpFrameBitstream(f.bytes),
    durationMs: Math.max(16, Math.min(10_000, Math.round(f.durationMs))),
  }));
  const hasAlpha = extracted.some((f) => f.hasAlpha);

  // Header sizes:
  // RIFF header: 12 bytes ('RIFF' + size + 'WEBP')
  // VP8X chunk: 8 + 10 = 18 bytes
  // ANIM chunk: 8 + 6 = 14 bytes
  // Each ANMF chunk: 8 + 16 + bitstream.length (always even because sub-chunks are even-padded)
  let totalSize = 12 + 18 + 14;
  for (const f of extracted) {
    const payloadLen = 16 + f.bitstream.length;
    totalSize += 8 + payloadLen + (payloadLen & 1);
  }

  const out = new Uint8Array(totalSize);
  let pos = 0;

  // RIFF header
  writeAscii(out, pos, 'RIFF');
  writeUint32LE(out, pos + 4, totalSize - 8);
  writeAscii(out, pos + 8, 'WEBP');
  pos += 12;

  // VP8X chunk (Flags: 0x02 = Animation, 0x10 = Alpha)
  writeAscii(out, pos, 'VP8X');
  writeUint32LE(out, pos + 4, 10);
  out[pos + 8] = 0x02 | (hasAlpha ? 0x10 : 0x00);
  // Bytes 9..11 reserved (0)
  writeUint24LE(out, pos + 12, width - 1);
  writeUint24LE(out, pos + 15, height - 1);
  pos += 18;

  // ANIM chunk (transparent BGRA background + loop count 0 = infinite)
  writeAscii(out, pos, 'ANIM');
  writeUint32LE(out, pos + 4, 6);
  // BGRA = 0,0,0,0 (already zero-initialized)
  writeUint16LE(out, pos + 12, 0);
  pos += 14;

  // ANMF chunks
  for (const f of extracted) {
    const payloadLen = 16 + f.bitstream.length;
    writeAscii(out, pos, 'ANMF');
    writeUint32LE(out, pos + 4, payloadLen);
    // Frame X/2 = 0, Frame Y/2 = 0 (bytes 8..13 stay 0)
    writeUint24LE(out, pos + 14, width - 1);
    writeUint24LE(out, pos + 17, height - 1);
    writeUint24LE(out, pos + 20, f.durationMs);
    // Flags: bit 1 = Do not blend (replace), bit 0 = Dispose to background => 0x03
    out[pos + 23] = 0x03;
    out.set(f.bitstream, pos + 24);
    pos += 8 + payloadLen + (payloadLen & 1);
  }

  return out;
}

// ==================== Animated PNG (APNG) Muxer (Safari Fallback) ====================

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeUint32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function writeUint16BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 8) & 0xff;
  buf[offset + 1] = val & 0xff;
}

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  writeUint32BE(out, 0, data.length);
  writeAscii(out, 4, type);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  writeUint32BE(out, 8 + data.length, crc);
  return out;
}

function parsePngChunks(png: Uint8Array): { ihdr: Uint8Array; idats: Uint8Array[] } {
  if (png.length < 33) throw new Error('Invalid PNG frame bytes');
  let offset = 8;
  let ihdr: Uint8Array | null = null;
  const idats: Uint8Array[] = [];

  while (offset + 12 <= png.length) {
    const len = readUint32BE(png, offset);
    const type = readAscii(png, offset + 4, 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > png.length) break;

    if (type === 'IHDR') {
      ihdr = png.subarray(offset, dataEnd + 4);
    } else if (type === 'IDAT') {
      idats.push(png.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4;
  }

  if (!ihdr || idats.length === 0) {
    throw new Error('PNG frame missing IHDR or IDAT');
  }
  return { ihdr, idats };
}

function makeFctlChunk(
  seq: number,
  width: number,
  height: number,
  durationMs: number
): Uint8Array {
  const data = new Uint8Array(26);
  writeUint32BE(data, 0, seq);
  writeUint32BE(data, 4, width);
  writeUint32BE(data, 8, height);
  // x_offset = 0, y_offset = 0
  writeUint16BE(data, 20, Math.max(16, Math.min(65535, Math.round(durationMs))));
  writeUint16BE(data, 22, 1000);
  data[24] = 1; // APNG_DISPOSE_OP_BACKGROUND
  data[25] = 0; // APNG_BLEND_OP_SOURCE (replace)
  return makePngChunk('fcTL', data);
}

/**
 * Muxes single-frame PNG blobs into a standards-compliant looping APNG (`image/png`).
 */
export function muxApng(frames: EncodedFrame[], width: number, height: number): Uint8Array {
  if (frames.length === 0) throw new Error('No frames to mux into APNG');
  if (frames.length === 1) return frames[0].bytes;

  const parsedFrames = frames.map((f) => ({
    ...parsePngChunks(f.bytes),
    durationMs: f.durationMs,
  }));

  const parts: Uint8Array[] = [PNG_SIG, parsedFrames[0].ihdr];

  // acTL (Animation Control: num_frames, num_plays=0 infinite)
  const actlData = new Uint8Array(8);
  writeUint32BE(actlData, 0, parsedFrames.length);
  writeUint32BE(actlData, 4, 0);
  parts.push(makePngChunk('acTL', actlData));

  let seq = 0;

  // Frame 0 uses standard IDAT chunks after its fcTL
  parts.push(makeFctlChunk(seq++, width, height, parsedFrames[0].durationMs));
  for (const idat of parsedFrames[0].idats) {
    parts.push(makePngChunk('IDAT', idat));
  }

  // Subsequent frames use fdAT chunks (uint32 BE seq + IDAT payload)
  for (let i = 1; i < parsedFrames.length; i += 1) {
    const f = parsedFrames[i];
    parts.push(makeFctlChunk(seq++, width, height, f.durationMs));
    for (const idat of f.idats) {
      const fdatData = new Uint8Array(4 + idat.length);
      writeUint32BE(fdatData, 0, seq++);
      fdatData.set(idat, 4);
      parts.push(makePngChunk('fdAT', fdatData));
    }
  }

  parts.push(makePngChunk('IEND', new Uint8Array(0)));

  const totalLen = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

// ==================== Video (.webm / .mp4) -> Animated Image ====================

function seekVideo(video: HTMLVideoElement, targetTime: number, timeoutMs = 800): Promise<void> {
  return new Promise((resolve) => {
    if (Math.abs(video.currentTime - targetTime) < 0.002 && video.readyState >= 2) {
      resolve();
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener('seeked', finish);
      video.removeEventListener('error', finish);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    video.addEventListener('seeked', finish, { once: true });
    video.addEventListener('error', finish, { once: true });
    try {
      video.currentTime = targetTime;
    } catch {
      finish();
    }
  });
}

async function transcodeVideoSticker(
  blob: Blob,
  signal?: AbortSignal
): Promise<EncodedAnimatedSticker> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  try {
    video.src = url;
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Video sticker load timeout')), 6000);
      video.onloadeddata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Could not decode video sticker'));
      };
    });

    // Some WebM files report Infinity duration until sought once
    if (!Number.isFinite(video.duration) || video.duration <= 0) {
      await seekVideo(video, 10, 1000);
      await seekVideo(video, 0, 1000);
    }

    const durationSec = Math.min(
      3.5,
      Math.max(0.2, Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 2.0)
    );
    const { width, height } = computeTargetDimensions(video.videoWidth, video.videoHeight);

    const frameCount = Math.max(2, Math.min(MAX_FRAMES, Math.round(durationSec * TARGET_FPS)));
    const frameDurationMs = Math.max(33, Math.round((durationSec * 1000) / frameCount));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not acquire 2D canvas context');

    const targetMime: 'image/webp' | 'image/png' = supportsCanvasWebpEncoding()
      ? 'image/webp'
      : 'image/png';
    const frames: EncodedFrame[] = [];

    for (let i = 0; i < frameCount; i += 1) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const t = Math.min(Math.max(0, durationSec - 0.005), (i * frameDurationMs) / 1000);
      await seekVideo(video, t);
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(video, 0, 0, width, height);
      const frameBytes = await canvasToBytes(canvas, targetMime, WEBP_QUALITY);
      appendOrDedupeFrame(frames, frameBytes, frameDurationMs);
    }

    const muxed =
      targetMime === 'image/webp'
        ? muxAnimatedWebp(frames, width, height)
        : muxApng(frames, width, height);

    const outBytes = new Uint8Array(muxed.byteLength);
    outBytes.set(muxed);
    return {
      blob: new Blob([outBytes], { type: targetMime }),
      mimeType: targetMime,
      width,
      height,
      frameCount: frames.length,
    };
  } finally {
    video.src = '';
    URL.revokeObjectURL(url);
  }
}

// ==================== Lottie (.tgs) -> Animated Image ====================

async function decompressTgsJson(blob: Blob): Promise<Record<string, unknown>> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let jsonText: string;

  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Browser does not support DecompressionStream for .tgs stickers');
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    jsonText = await new Response(stream).text();
  } else {
    jsonText = new TextDecoder().decode(bytes);
  }

  return JSON.parse(jsonText) as Record<string, unknown>;
}

async function transcodeTgsSticker(
  blob: Blob,
  signal?: AbortSignal
): Promise<EncodedAnimatedSticker> {
  const animationData = await decompressTgsJson(blob);
  const fr = Math.max(1, Number(animationData.fr) || 60);
  const ip = Number(animationData.ip) || 0;
  const op = Number(animationData.op) || fr;
  const srcW = Number(animationData.w) || 512;
  const srcH = Number(animationData.h) || 512;

  const totalLottieFrames = Math.max(1, op - ip);
  const durationSec = Math.min(3.5, Math.max(0.2, totalLottieFrames / fr));
  const { width, height } = computeTargetDimensions(srcW, srcH);

  const frameCount = Math.max(2, Math.min(MAX_FRAMES, Math.round(durationSec * TARGET_FPS)));
  const frameDurationMs = Math.max(33, Math.round((durationSec * 1000) / frameCount));

  const lottieMod = await import('lottie-web/build/player/lottie_light_canvas');
  const lottie = lottieMod.default ?? lottieMod;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not acquire 2D canvas context');

  const anim = lottie.loadAnimation({
    renderer: 'canvas',
    loop: false,
    autoplay: false,
    animationData: structuredClone(animationData),
    rendererSettings: {
      context: ctx,
      clearCanvas: true,
      dpr: 1,
    },
  } as never);
  anim.resize(width, height);

  const targetMime: 'image/webp' | 'image/png' = supportsCanvasWebpEncoding()
    ? 'image/webp'
    : 'image/png';
  const frames: EncodedFrame[] = [];

  try {
    for (let i = 0; i < frameCount; i += 1) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const progress = i / frameCount;
      // lottie-web's goToAndStop expects a 0-based frame offset relative to `ip` (`firstFrame`)
      const relativeFrame = progress * totalLottieFrames;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      anim.goToAndStop(relativeFrame, true);
      const frameBytes = await canvasToBytes(canvas, targetMime, WEBP_QUALITY);
      appendOrDedupeFrame(frames, frameBytes, frameDurationMs);
    }
  } finally {
    anim.destroy();
  }

  const outW = canvas.width || width;
  const outH = canvas.height || height;
  const muxed =
    targetMime === 'image/webp'
      ? muxAnimatedWebp(frames, outW, outH)
      : muxApng(frames, outW, outH);

  const outBytes = new Uint8Array(muxed.byteLength);
  outBytes.set(muxed);
  return {
    blob: new Blob([outBytes], { type: targetMime }),
    mimeType: targetMime,
    width: outW,
    height: outH,
    frameCount: frames.length,
  };
}

/**
 * Transcodes a Telegram `.webm`/`.mp4` video sticker or `.tgs` Lottie sticker into a
 * universally-compatible transparent Animated WebP (`image/webp`, or APNG on Safari).
 */
export async function transcodeToAnimatedImageSticker(
  blob: Blob,
  mimeType: string,
  signal?: AbortSignal
): Promise<EncodedAnimatedSticker> {
  const m = mimeType.toLowerCase();
  if (m.startsWith('video/')) {
    return transcodeVideoSticker(blob, signal);
  }
  if (m === 'application/x-tgsticker' || m.includes('tgsticker') || m.includes('gzip')) {
    return transcodeTgsSticker(blob, signal);
  }
  throw new Error(`Unsupported source MIME for animated sticker transcoding: ${mimeType}`);
}
