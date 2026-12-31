import type { MatrixEncryptedFile } from '../types/matrix';
import { readCachedMedia, storeCachedMedia } from './mediaCache';
import { endMediaProgress, readBodyWithProgress, reportMediaProgress } from './mediaProgress';

// ==================== Base64 helpers (Matrix unpadded standard base64) ====================

function bytesToUnpaddedBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/=+$/, '');
}

function unpaddedBase64ToBytes(b64: string): Uint8Array {
  const normalized = b64.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// ==================== Matrix E2EE Attachment Crypto (Spec v2) ====================

export async function encryptMatrixAttachment(
  plaintextBuffer: ArrayBuffer
): Promise<{ ciphertext: Blob; encryptedFile: Omit<MatrixEncryptedFile, 'url'> }> {
  const key = await crypto.subtle.generateKey(
    { name: 'AES-CTR', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );

  // Matrix spec: 16-byte IV with 8 random bytes + 8 zero bytes for the 64-bit counter
  const iv = new Uint8Array(16);
  crypto.getRandomValues(iv.subarray(0, 8));

  const ciphertextBuf = await crypto.subtle.encrypt(
    { name: 'AES-CTR', counter: iv, length: 64 },
    key,
    plaintextBuffer
  );

  const hashBuf = await crypto.subtle.digest('SHA-256', ciphertextBuf);
  const jwk = await crypto.subtle.exportKey('jwk', key);

  return {
    ciphertext: new Blob([ciphertextBuf], { type: 'application/octet-stream' }),
    encryptedFile: {
      v: 'v2',
      iv: bytesToUnpaddedBase64(iv),
      hashes: {
        sha256: bytesToUnpaddedBase64(new Uint8Array(hashBuf)),
      },
      key: {
        kty: 'oct',
        key_ops: ['encrypt', 'decrypt'],
        alg: 'A256CTR',
        k: jwk.k ?? '',
        ext: true,
      },
    },
  };
}

export async function decryptMatrixAttachment(
  ciphertextBuffer: ArrayBuffer,
  file: MatrixEncryptedFile,
  mimeType = 'application/octet-stream'
): Promise<Blob> {
  // Verify SHA-256 integrity over ciphertext before decrypting
  const hashBuf = await crypto.subtle.digest('SHA-256', ciphertextBuffer);
  const actualSha = bytesToUnpaddedBase64(new Uint8Array(hashBuf));
  const expectedSha = file.hashes.sha256.replace(/=+$/, '');
  if (actualSha !== expectedSha) {
    throw new Error('Encrypted attachment SHA-256 hash verification failed.');
  }

  const key = await crypto.subtle.importKey(
    'jwk',
    {
      kty: file.key.kty,
      alg: file.key.alg,
      k: file.key.k,
      ext: true,
      key_ops: ['encrypt', 'decrypt'],
    },
    { name: 'AES-CTR', length: 256 },
    false,
    ['decrypt']
  );

  const iv = unpaddedBase64ToBytes(file.iv);
  const ivBytes = new Uint8Array(16);
  ivBytes.set(iv.subarray(0, 16));
  const plaintextBuf = await crypto.subtle.decrypt(
    { name: 'AES-CTR', counter: ivBytes, length: 64 },
    key,
    ciphertextBuffer
  );

  return new Blob([plaintextBuf], { type: mimeType });
}

// ==================== Authenticated Media Download & Upload ====================

export function parseMxcUri(mxcUrl: string): { serverName: string; mediaId: string } | null {
  if (!mxcUrl.startsWith('mxc://')) return null;
  const rest = mxcUrl.slice('mxc://'.length);
  const slashIdx = rest.indexOf('/');
  if (slashIdx <= 0 || slashIdx === rest.length - 1) return null;
  return {
    serverName: rest.slice(0, slashIdx),
    mediaId: rest.slice(slashIdx + 1),
  };
}

// Decoded media is kept in a least-recently-resolved order and evicted once it outgrows either
// limit. The limits are generous because callers keep resolved blob URLs around after the fact
// (the lightbox, profile dialogs), and a revoked URL no longer loads.
const MAX_CACHED_MEDIA_ENTRIES = 400;
const MAX_CACHED_MEDIA_BYTES = 256 * 1024 * 1024;

interface CachedBlob {
  url: string;
  bytes: number;
}

const blobUrlCache = new Map<string, CachedBlob>();
let cachedMediaBytes = 0;
const blobMimeByUrl = new Map<string, string>();
const inflightDownloads = new Map<string, Promise<string>>();

export function getCachedBlobMime(url?: string | null): string | undefined {
  if (!url) return undefined;
  return blobMimeByUrl.get(url);
}

/**
 * Addresses at which a browser can play a media file by itself, asking for the parts it needs as it
 * goes instead of waiting for the whole file (src/components/LightboxVideo.tsx starts and seeks on
 * the first bytes this way).
 *
 * Only for media that needs no decryption: an encrypted file is readable once all of it has arrived,
 * so there is nothing to stream, and this answers nothing for it. The access token goes in the query
 * string because a <video> element cannot send a header; it stays inside the app's own web view, and
 * the homeserver is the same party that sees it in a header anyway.
 *
 * Two homeserver generations, newest first: the caller tries them in order and falls back to
 * downloading when neither plays.
 */
export function streamableMediaUrls(params: {
  baseUrl: string;
  accessToken: string;
  mxcUrl: string;
}): string[] {
  const parsed = parseMxcUri(params.mxcUrl);
  if (!parsed) return [];
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const server = encodeURIComponent(parsed.serverName);
  const media = encodeURIComponent(parsed.mediaId);
  const token = encodeURIComponent(params.accessToken);
  return [
    `${cleanBase}/_matrix/client/v1/media/download/${server}/${media}?access_token=${token}`,
    `${cleanBase}/_matrix/media/v3/download/${server}/${media}?access_token=${token}`,
  ];
}

function evictOldestCachedMedia(): void {
  const oldest = blobUrlCache.entries().next();
  if (oldest.done) return;
  const [key, entry] = oldest.value;
  blobUrlCache.delete(key);
  cachedMediaBytes -= entry.bytes;
  blobMimeByUrl.delete(entry.url);
  URL.revokeObjectURL(entry.url);
}

function sniffBinaryMime(bytes: Uint8Array): string | undefined {
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return 'image/webp';
  }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return 'video/webm';
  }
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    return 'video/mp4';
  }
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return 'application/x-tgsticker';
  }
  return undefined;
}

/**
 * The bytes of a media file as the homeserver serves them (still encrypted for E2EE media): from
 * the device's media cache when it has them (src/services/mediaCache.ts), otherwise from the first
 * of `candidates` that answers, which then go into the cache. `cacheKey` names the file and its
 * size (thumbnail or original).
 */
async function fetchMediaBytes(
  candidates: string[],
  accessToken: string,
  cacheKey: string,
  /** The `mxc://` address to report download progress under (src/services/mediaProgress.ts) */
  progressKey?: string,
): Promise<{ buf: ArrayBuffer; responseMime?: string }> {
  const cached = await readCachedMedia(cacheKey);
  if (cached) {
    return { buf: cached.bytes, responseMime: cached.contentType?.split(';')[0]?.trim().toLowerCase() };
  }

  let res: Response | null = null;
  let lastStatus = 0;
  for (const candidateUrl of candidates) {
    const attempt = await fetch(candidateUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (attempt.ok) {
      res = attempt;
      break;
    }
    lastStatus = attempt.status;
  }
  if (!res) {
    throw new Error(`Media download failed (HTTP ${lastStatus || 0})`);
  }

  let buf: ArrayBuffer;
  if (progressKey) {
    try {
      buf = await readBodyWithProgress(res, (p) => reportMediaProgress(progressKey, p));
    } finally {
      endMediaProgress(progressKey);
    }
  } else {
    buf = await res.arrayBuffer();
  }
  const contentType = res.headers.get('content-type');
  void storeCachedMedia(cacheKey, buf, contentType);
  return { buf, responseMime: contentType?.split(';')[0]?.trim().toLowerCase() };
}

/** The media cache's name for a file in one size: the server's thumbnail or the original */
const persistentMediaKey = (mxcUrl: string, size: 'thumb' | 'full') => `${mxcUrl}|${size}`;

export function clearMediaCache() {
  for (const entry of blobUrlCache.values()) {
    URL.revokeObjectURL(entry.url);
  }
  blobUrlCache.clear();
  cachedMediaBytes = 0;
  blobMimeByUrl.clear();
  inflightDownloads.clear();
}

export async function downloadMatrixMedia(params: {
  baseUrl: string;
  accessToken: string;
  mxcUrl: string;
  encryptedFile?: MatrixEncryptedFile;
  mimeType?: string;
  thumbnail?: boolean;
}): Promise<string> {
  const { baseUrl, accessToken, mxcUrl, encryptedFile, mimeType, thumbnail } = params;
  const parsed = parseMxcUri(mxcUrl);
  if (!parsed) return mxcUrl;

  const cacheKey = `${mxcUrl}|${encryptedFile ? 'enc' : 'raw'}|${thumbnail && !encryptedFile ? 'thumb' : 'full'}`;
  const cached = blobUrlCache.get(cacheKey);
  if (cached) {
    // Re-insert so the entry counts as recently used and eviction reaches the oldest first
    blobUrlCache.delete(cacheKey);
    blobUrlCache.set(cacheKey, cached);
    return cached.url;
  }

  const existing = inflightDownloads.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const encServer = encodeURIComponent(parsed.serverName);
    const encMedia = encodeURIComponent(parsed.mediaId);

    // Prefer Matrix v1.11+ authenticated media endpoints.
    // If a homeserver cannot thumbnail a format (e.g. WebP/SVG), fall back to full v1 download,
    // and finally to legacy v3 endpoints for older homeservers.
    const candidates =
      thumbnail && !encryptedFile
        ? [
            `${cleanBase}/_matrix/client/v1/media/thumbnail/${encServer}/${encMedia}?width=640&height=640&method=scale`,
            `${cleanBase}/_matrix/client/v1/media/download/${encServer}/${encMedia}`,
            `${cleanBase}/_matrix/media/v3/thumbnail/${encServer}/${encMedia}?width=640&height=640&method=scale`,
            `${cleanBase}/_matrix/media/v3/download/${encServer}/${encMedia}`,
          ]
        : [
            `${cleanBase}/_matrix/client/v1/media/download/${encServer}/${encMedia}`,
            `${cleanBase}/_matrix/media/v3/download/${encServer}/${encMedia}`,
          ];

    const fullSize = !(thumbnail && !encryptedFile);
    const { buf, responseMime } = await fetchMediaBytes(
      candidates,
      accessToken,
      persistentMediaKey(mxcUrl, fullSize ? 'full' : 'thumb'),
      // Only the original is worth a progress bar; thumbnails are small
      fullSize ? mxcUrl : undefined,
    );
    let blob: Blob;
    let effectiveMime: string;

    if (encryptedFile) {
      const decrypted = await decryptMatrixAttachment(buf, encryptedFile, mimeType || 'application/octet-stream');
      const head = new Uint8Array(await decrypted.slice(0, 16).arrayBuffer());
      const sniffed = sniffBinaryMime(head);
      effectiveMime =
        sniffed ?? (mimeType && mimeType !== 'application/octet-stream' ? mimeType : decrypted.type || 'application/octet-stream');
      blob = decrypted.type === effectiveMime ? decrypted : new Blob([decrypted], { type: effectiveMime });
    } else {
      const sniffed = sniffBinaryMime(new Uint8Array(buf, 0, Math.min(16, buf.byteLength)));
      effectiveMime =
        sniffed ??
        (responseMime && responseMime !== 'application/octet-stream'
          ? responseMime
          : mimeType || responseMime || 'application/octet-stream');
      blob = new Blob([buf], { type: effectiveMime });
    }

    const objectUrl = URL.createObjectURL(blob);
    blobUrlCache.set(cacheKey, { url: objectUrl, bytes: blob.size });
    cachedMediaBytes += blob.size;
    blobMimeByUrl.set(objectUrl, effectiveMime);
    // The entry just added is the newest one, so it is never the one dropped here
    while (
      blobUrlCache.size > MAX_CACHED_MEDIA_ENTRIES ||
      (cachedMediaBytes > MAX_CACHED_MEDIA_BYTES && blobUrlCache.size > 1)
    ) {
      evictOldestCachedMedia();
    }
    return objectUrl;
  })().finally(() => {
    inflightDownloads.delete(cacheKey);
  });

  inflightDownloads.set(cacheKey, promise);
  return promise;
}

/**
 * Downloads raw plaintext bytes (decrypting if `encryptedFile` is provided) for an `mxc://` URI.
 * Used when encrypting outgoing stickers in E2EE rooms or re-encrypting forwarded media.
 */
export async function downloadMatrixMediaBytes(params: {
  baseUrl: string;
  accessToken: string;
  mxcUrl: string;
  encryptedFile?: MatrixEncryptedFile;
  mimeType?: string;
}): Promise<{ bytes: ArrayBuffer; mimeType: string }> {
  const { baseUrl, accessToken, mxcUrl, encryptedFile, mimeType } = params;
  const parsed = parseMxcUri(mxcUrl);
  if (!parsed) {
    throw new Error(`Invalid mxc:// URI: ${mxcUrl}`);
  }
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const encServer = encodeURIComponent(parsed.serverName);
  const encMedia = encodeURIComponent(parsed.mediaId);
  const candidates = [
    `${cleanBase}/_matrix/client/v1/media/download/${encServer}/${encMedia}`,
    `${cleanBase}/_matrix/media/v3/download/${encServer}/${encMedia}`,
  ];

  const { buf: rawBuf, responseMime } = await fetchMediaBytes(
    candidates,
    accessToken,
    persistentMediaKey(mxcUrl, 'full'),
  );

  if (encryptedFile) {
    const decrypted = await decryptMatrixAttachment(
      rawBuf,
      encryptedFile,
      mimeType || 'application/octet-stream'
    );
    const bytes = await decrypted.arrayBuffer();
    const sniffed = sniffBinaryMime(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
    return {
      bytes,
      mimeType: sniffed ?? (mimeType || decrypted.type || 'application/octet-stream'),
    };
  }

  const sniffed = sniffBinaryMime(new Uint8Array(rawBuf, 0, Math.min(16, rawBuf.byteLength)));
  return {
    bytes: rawBuf,
    mimeType:
      sniffed ??
      (responseMime && responseMime !== 'application/octet-stream'
        ? responseMime
        : mimeType || responseMime || 'application/octet-stream'),
  };
}

export async function uploadMatrixMedia(params: {
  baseUrl: string;
  accessToken: string;
  blob: Blob;
  filename: string;
  contentType?: string;
}): Promise<string> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const url = `${cleanBase}/_matrix/media/v3/upload?filename=${encodeURIComponent(params.filename)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': params.contentType || params.blob.type || 'application/octet-stream',
    },
    body: params.blob,
  });

  if (!res.ok) {
    throw new Error(`Media upload failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { content_uri?: string };
  if (!data.content_uri) {
    throw new Error('Homeserver did not return content_uri on upload.');
  }
  return data.content_uri;
}

// ==================== Browser Media Inspection Helpers ====================

export function readImageDimensions(blob: Blob): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

export interface VideoMetadataResult {
  width: number;
  height: number;
  durationSec: number;
  thumbnailBlob?: Blob;
  thumbnailMimeType?: string;
  thumbnailWidth?: number;
  thumbnailHeight?: number;
  thumbnailPreviewUrl?: string;
}

/**
 * Extracts video dimensions, duration, and a JPEG poster thumbnail frame in-browser
 * so `m.video` uploads carry full Matrix metadata & thumbnails compatible with Element.
 */
export async function readVideoMetadata(blob: Blob): Promise<VideoMetadataResult | null> {
  const url = URL.createObjectURL(blob);
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Video metadata timeout')), 8000);
      video.onloadeddata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Could not decode video'));
      };
    });

    const width = video.videoWidth || 640;
    const height = video.videoHeight || 360;
    const durationSec =
      Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration) : 0;

    // Seek slightly forward if possible to avoid a pure black frame 0
    if (video.duration > 0.4) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 900);
        video.onseeked = () => {
          window.clearTimeout(timer);
          resolve();
        };
        try {
          video.currentTime = Math.min(0.3, video.duration / 4);
        } catch {
          window.clearTimeout(timer);
          resolve();
        }
      });
    }

    const maxThumb = 640;
    const scale = Math.min(1, maxThumb / Math.max(width, height));
    const tw = Math.max(1, Math.round(width * scale));
    const th = Math.max(1, Math.round(height * scale));

    let thumbnailBlob: Blob | undefined;
    let thumbnailPreviewUrl: string | undefined;
    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, 0, 0, tw, th);
      const captured = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.84)
      );
      if (captured) {
        thumbnailBlob = captured;
        thumbnailPreviewUrl = URL.createObjectURL(captured);
      }
    }

    return {
      width,
      height,
      durationSec,
      thumbnailBlob,
      thumbnailMimeType: thumbnailBlob ? 'image/jpeg' : undefined,
      thumbnailWidth: thumbnailBlob ? tw : undefined,
      thumbnailHeight: thumbnailBlob ? th : undefined,
      thumbnailPreviewUrl,
    };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function readAudioDuration(blob: Blob): Promise<number | undefined> {
  const url = URL.createObjectURL(blob);
  try {
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    audio.src = url;
    const duration = await new Promise<number | undefined>((resolve) => {
      const timer = window.setTimeout(() => resolve(undefined), 5000);
      audio.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve(Number.isFinite(audio.duration) && audio.duration > 0 ? Math.round(audio.duration) : undefined);
      };
      audio.onerror = () => {
        window.clearTimeout(timer);
        resolve(undefined);
      };
    });
    return duration;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function extractAudioWaveform(blob: Blob, bars = 26): Promise<number[]> {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) throw new Error('No AudioContext');
    const ctx = new AudioCtx();
    try {
      const arrayBuf = await blob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      const channel = decoded.getChannelData(0);
      const blockSize = Math.max(1, Math.floor(channel.length / bars));
      const raw: number[] = [];
      let maxRms = 0.001;
      for (let i = 0; i < bars; i++) {
        let sum = 0;
        const start = i * blockSize;
        const end = Math.min(channel.length, start + blockSize);
        for (let j = start; j < end; j++) {
          sum += channel[j] * channel[j];
        }
        const rms = Math.sqrt(sum / Math.max(1, end - start));
        raw.push(rms);
        if (rms > maxRms) maxRms = rms;
      }
      return raw.map((v) => Math.max(16, Math.min(100, Math.round((v / maxRms) * 95))));
    } finally {
      await ctx.close().catch(() => {});
    }
  } catch {
    return Array.from({ length: bars }, (_, i) => {
      const wave = Math.sin((i / bars) * Math.PI) * 58;
      return Math.max(18, Math.min(95, Math.round(24 + wave + (i % 3) * 8)));
    });
  }
}
