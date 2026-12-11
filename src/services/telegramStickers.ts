import type { ImportStickerDraftItem } from '../types/matrix';

const BOT_TOKEN_STORAGE_KEY = 'neogram:telegram-bot-token';

export interface ParsedTelegramPackLink {
  shortName: string;
  kind: 'stickers' | 'emoji';
  canonicalUrl: string;
  matchedText: string;
}

export interface FetchedTelegramPack {
  shortName: string;
  title: string;
  stickerType: string;
  totalCount: number;
  animatedCount: number;
  animatedFallbackCount: number;
  skippedCount: number;
  items: ImportStickerDraftItem[];
}

interface TelegramFileRef {
  file_id: string;
  file_unique_id?: string;
  width?: number;
  height?: number;
  file_size?: number;
}

interface TelegramStickerRaw {
  file_id: string;
  file_unique_id?: string;
  type?: string;
  width: number;
  height: number;
  is_animated?: boolean;
  is_video?: boolean;
  emoji?: string;
  thumbnail?: TelegramFileRef;
  thumb?: TelegramFileRef;
}

interface TelegramStickerSetRaw {
  name: string;
  title: string;
  sticker_type?: string;
  stickers: TelegramStickerRaw[];
}

/**
 * Detects Telegram sticker/emoji pack links in pasted or typed text:
 * - https://t.me/addstickers/<name>
 * - https://telegram.me/addstickers/<name>
 * - https://t.me/addemoji/<name>
 * - tg://addstickers?set=<name>
 * - tg://addemoji?set=<name>
 */
export function parseTelegramStickerLink(text: string): ParsedTelegramPackLink | null {
  if (!text) return null;

  const webMatch =
    /(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)\/(addstickers|addemoji)\/([A-Za-z0-9_]{1,64})/i.exec(
      text
    );
  if (webMatch) {
    const kind = webMatch[1].toLowerCase() === 'addemoji' ? 'emoji' : 'stickers';
    const shortName = webMatch[2];
    return {
      shortName,
      kind,
      canonicalUrl: `https://t.me/${webMatch[1].toLowerCase()}/${shortName}`,
      matchedText: webMatch[0],
    };
  }

  const tgMatch = /tg:\/\/(addstickers|addemoji)\?set=([A-Za-z0-9_]{1,64})/i.exec(text);
  if (tgMatch) {
    const kind = tgMatch[1].toLowerCase() === 'addemoji' ? 'emoji' : 'stickers';
    const shortName = tgMatch[2];
    return {
      shortName,
      kind,
      canonicalUrl: `https://t.me/${tgMatch[1].toLowerCase()}/${shortName}`,
      matchedText: tgMatch[0],
    };
  }

  return null;
}

/**
 * Accepts either a full t.me/addstickers/... link OR a bare pack short name (e.g. "Animals").
 */
export function extractPackShortName(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const parsed = parseTelegramStickerLink(trimmed);
  if (parsed) return parsed.shortName;
  if (/^[A-Za-z][A-Za-z0-9_]{1,63}$/.test(trimmed)) return trimmed;
  return null;
}

export function loadTelegramBotToken(): string {
  try {
    return window.localStorage.getItem(BOT_TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveTelegramBotToken(token: string): void {
  try {
    const clean = token.trim();
    if (!clean) {
      window.localStorage.removeItem(BOT_TOKEN_STORAGE_KEY);
    } else {
      window.localStorage.setItem(BOT_TOKEN_STORAGE_KEY, clean);
    }
  } catch {
    // ignore storage errors
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read sticker blob'));
    reader.readAsDataURL(blob);
  });
}

function sanitizeShortcode(raw: string, fallbackIndex: number): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return cleaned || `sticker_${fallbackIndex + 1}`;
}

function sanitizeBotToken(token: string): string {
  const clean = token.trim();
  if (!clean || /[\s/?#]/.test(clean)) {
    throw new Error('Invalid Telegram Bot Token format. Paste the exact token from @BotFather.');
  }
  return clean;
}

function guessMimeFromPath(filePath: string, headerType?: string): string {
  const cleanHeader = headerType?.split(';')[0].trim().toLowerCase() ?? '';
  if (
    cleanHeader.startsWith('image/') ||
    cleanHeader.startsWith('video/') ||
    cleanHeader === 'application/x-tgsticker'
  ) {
    return cleanHeader;
  }
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.tgs')) return 'application/x-tgsticker';
  return 'image/webp';
}

function isSupportedStickerMime(mime: string): boolean {
  return (
    mime.startsWith('image/') ||
    mime.startsWith('video/') ||
    mime === 'application/x-tgsticker'
  );
}

async function detectMimeFromBlob(blob: Blob, filePath: string, headerType?: string): Promise<string> {
  try {
    const buf = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    if (
      buf.length >= 12 &&
      buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
    ) {
      return 'image/webp';
    }
    if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return 'image/png';
    }
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return 'image/jpeg';
    }
    if (buf.length >= 4 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
      return 'image/gif';
    }
    if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
      return 'video/webm';
    }
    if (
      buf.length >= 8 &&
      buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70
    ) {
      return 'video/mp4';
    }
    if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
      return 'application/x-tgsticker';
    }
  } catch {
    // fall back to path/header sniffing
  }
  return guessMimeFromPath(filePath, headerType);
}

async function readBlobVideoDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<{ width: number; height: number }>((resolve) => {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'metadata';
      const timer = window.setTimeout(() => resolve({ width: 512, height: 512 }), 4000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve({ width: video.videoWidth || 512, height: video.videoHeight || 512 });
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        resolve({ width: 512, height: 512 });
      };
      video.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Captures the first visible frame of a .webm video sticker onto a transparent PNG/WebP canvas
 * when Telegram doesn't provide a separate static thumbnail.
 */
async function captureVideoFirstFrame(
  blob: Blob
): Promise<{ blob: Blob; mimeType: string; width: number; height: number } | null> {
  const url = URL.createObjectURL(blob);
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Video frame timeout')), 5000);
      video.onloadeddata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Could not decode video sticker'));
      };
    });

    const w = Math.min(512, video.videoWidth || 512);
    const h = Math.min(512, video.videoHeight || 512);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, w, h);

    const outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.92)
    );
    if (!outBlob) return null;
    return { blob: outBlob, mimeType: outBlob.type || 'image/webp', width: w, height: h };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function readBlobImageDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<{ width: number; height: number }>((resolve) => {
      const img = new Image();
      img.onload = () =>
        resolve({ width: img.naturalWidth || 512, height: img.naturalHeight || 512 });
      img.onerror = () => resolve({ width: 512, height: 512 });
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function telegramApiCall<T>(
  botToken: string,
  method: string,
  params: Record<string, string>,
  signal?: AbortSignal
): Promise<T> {
  const cleanToken = sanitizeBotToken(botToken);
  const qs = new URLSearchParams(params).toString();
  const relPath = `/bot${cleanToken}/${method}?${qs}`;

  let res: Response | null = null;
  // Prefer same-origin Vite/reverse proxy (`/_tg-api`) to avoid any browser CORS restrictions,
  // falling back directly to `https://api.telegram.org` if not proxied.
  try {
    const proxied = await fetch(`/_tg-api${relPath}`, { signal });
    const ct = proxied.headers.get('content-type') ?? '';
    if (ct.includes('application/json')) {
      res = proxied;
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
  }

  if (!res) {
    res = await fetch(`https://api.telegram.org${relPath}`, { signal });
  }

  const data = (await res.json().catch(() => null)) as
    | { ok?: boolean; result?: T; description?: string; error_code?: number }
    | null;

  if (!res.ok || !data?.ok || !data.result) {
    const desc = data?.description || `HTTP ${res.status}`;
    if (res.status === 401 || /unauthorized/i.test(desc)) {
      throw new Error('Invalid Telegram Bot Token. Double-check the token from @BotFather.');
    }
    if (/STICKERSET_INVALID/i.test(desc)) {
      throw new Error('Sticker pack not found on Telegram. Check the pack link or short name.');
    }
    throw new Error(`Telegram API error: ${desc}`);
  }
  return data.result;
}

async function downloadTelegramFile(
  botToken: string,
  fileId: string,
  signal?: AbortSignal
): Promise<{ blob: Blob; mimeType: string; filePath: string }> {
  const fileInfo = await telegramApiCall<{ file_path?: string }>(
    botToken,
    'getFile',
    { file_id: fileId },
    signal
  );
  if (!fileInfo.file_path) {
    throw new Error('Telegram did not return a downloadable file path.');
  }
  const cleanToken = sanitizeBotToken(botToken);
  const relPath = `/file/bot${cleanToken}/${fileInfo.file_path}`;

  // Telegram's `/file/bot...` endpoint omits Access-Control-Allow-Origin on 200 OK binary responses,
  // so use our same-origin `/_tg-api` proxy first and only fall back to direct fetch if unproxied.
  let res: Response | null = null;
  let lastErr: unknown = null;

  try {
    const proxied = await fetch(`/_tg-api${relPath}`, { signal });
    const ct = (proxied.headers.get('content-type') ?? '').toLowerCase();
    // Guard against Vite SPA fallback serving index.html
    if (proxied.ok && !ct.includes('text/html')) {
      res = proxied;
    } else if (!proxied.ok) {
      lastErr = new Error(`Telegram file download failed (HTTP ${proxied.status})`);
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    lastErr = err;
  }

  if (!res) {
    try {
      const direct = await fetch(`https://api.telegram.org${relPath}`, { signal });
      if (!direct.ok) {
        throw new Error(`Telegram file download failed (HTTP ${direct.status})`);
      }
      res = direct;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      throw new Error(
        lastErr instanceof Error
          ? `${lastErr.message}. (Telegram's /file/ endpoint blocks direct browser CORS — make sure the /_tg-api proxy is running.)`
          : 'Browser blocked downloading sticker file from api.telegram.org/file (CORS). Run Neogram via Vite dev/preview or configure a /_tg-api proxy.'
      );
    }
  }

  const rawBlob = await res.blob();
  const mimeType = await detectMimeFromBlob(
    rawBlob,
    fileInfo.file_path,
    res.headers.get('content-type') ?? undefined
  );
  const blob =
    rawBlob.type === mimeType ? rawBlob : new Blob([rawBlob], { type: mimeType });
  return { blob, mimeType, filePath: fileInfo.file_path };
}

/**
 * Fetches a full Telegram sticker pack directly from the browser via Telegram's
 * CORS-enabled Bot API (`getStickerSet` + `getFile`).
 */
export async function fetchTelegramStickerSet(opts: {
  shortName: string;
  botToken: string;
  maxStickers?: number;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number, label: string) => void;
}): Promise<FetchedTelegramPack> {
  const { shortName, botToken, maxStickers = 60, signal, onProgress } = opts;
  onProgress?.(0, 1, `Looking up "${shortName}" on Telegram…`);

  const set = await telegramApiCall<TelegramStickerSetRaw>(
    botToken,
    'getStickerSet',
    { name: shortName },
    signal
  );

  const stickersToFetch = set.stickers.slice(0, maxStickers);
  const total = stickersToFetch.length;
  const items: (ImportStickerDraftItem | null)[] = new Array(total).fill(null);

  let completed = 0;
  let animatedCount = 0;
  let animatedFallbackCount = 0;
  let skippedCount = 0;
  let firstError: string | null = null;

  const hasAnimatedStickers = stickersToFetch.some((st) => Boolean(st.is_animated || st.is_video));
  const CONCURRENCY = hasAnimatedStickers ? 2 : 4;
  let cursor = 0;

  async function worker() {
    while (cursor < total) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const idx = cursor++;
      const st = stickersToFetch[idx];
      const isAnimatedOrVideo = Boolean(st.is_animated || st.is_video);
      const thumbRef = st.thumbnail ?? st.thumb;

      try {
        let finalBlob: Blob | null = null;
        let finalMime = 'image/webp';
        let width = st.width || 512;
        let height = st.height || 512;
        let thumbnailBlob: Blob | undefined;
        let thumbnailMimeType: string | undefined;
        let thumbnailWidth: number | undefined;
        let thumbnailHeight: number | undefined;
        let fellBackToStatic = false;
        let transcodedAnimatedImage = false;

        // Always download the REAL original sticker file first so video (.webm),
        // Lottie vector (.tgs), and animated/static (.webp/.gif) stickers stay animated!
        try {
          const dl = await downloadTelegramFile(botToken, st.file_id, signal);
          if (isSupportedStickerMime(dl.mimeType)) {
            finalBlob = dl.blob;
            finalMime = dl.mimeType;
          }
        } catch (primaryErr) {
          if (primaryErr instanceof DOMException && primaryErr.name === 'AbortError') {
            throw primaryErr;
          }
          // Fall back to static thumbnail below if the original file failed
          if (!firstError) {
            firstError = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
          }
        }

        // Transcode Telegram `.webm` / `.tgs` stickers into standards-compliant Animated WebP
        // (`image/webp`, or transparent APNG on Safari) so they render AND animate natively in
        // BOTH Neogram AND Element / Element X / Cinny / FluffyChat / Nheko!
        if (finalBlob && (finalMime.startsWith('video/') || finalMime === 'application/x-tgsticker')) {
          try {
            const { transcodeToAnimatedImageSticker } = await import(
              '../utils/animatedStickerEncoder'
            );
            const encoded = await transcodeToAnimatedImageSticker(finalBlob, finalMime, signal);
            finalBlob = encoded.blob;
            finalMime = encoded.mimeType;
            width = encoded.width;
            height = encoded.height;
            transcodedAnimatedImage = true;
          } catch (encodeErr) {
            if (encodeErr instanceof DOMException && encodeErr.name === 'AbortError') {
              throw encodeErr;
            }
            // If transcoding fails, keep native `.webm`/`.tgs` (still animates in Neogram)
            // and attach a static fallback thumbnail if available.
            if (thumbRef?.file_id) {
              try {
                const thumbDl = await downloadTelegramFile(botToken, thumbRef.file_id, signal);
                if (thumbDl.mimeType.startsWith('image/')) {
                  thumbnailBlob = thumbDl.blob;
                  thumbnailMimeType = thumbDl.mimeType;
                  thumbnailWidth = thumbRef.width || 128;
                  thumbnailHeight = thumbRef.height || 128;
                }
              } catch (thumbErr) {
                if (thumbErr instanceof DOMException && thumbErr.name === 'AbortError') {
                  throw thumbErr;
                }
              }
            } else if (finalMime.startsWith('video/')) {
              const frame = await captureVideoFirstFrame(finalBlob).catch(() => null);
              if (frame) {
                thumbnailBlob = frame.blob;
                thumbnailMimeType = frame.mimeType;
                thumbnailWidth = frame.width;
                thumbnailHeight = frame.height;
              }
            }
          }
        }

        // If downloading the original animated sticker failed, fall back to static thumbnail
        if (!finalBlob && thumbRef?.file_id) {
          const thumbDl = await downloadTelegramFile(botToken, thumbRef.file_id, signal);
          if (thumbDl.mimeType.startsWith('image/')) {
            finalBlob = thumbDl.blob;
            finalMime = thumbDl.mimeType;
            width = thumbRef.width || width;
            height = thumbRef.height || height;
            fellBackToStatic = isAnimatedOrVideo;
            if (fellBackToStatic) animatedFallbackCount += 1;
          }
        }

        if (!finalBlob || !isSupportedStickerMime(finalMime)) {
          skippedCount += 1;
        } else {
          let dims = { width, height };
          if (!transcodedAnimatedImage) {
            if (finalMime.startsWith('image/')) {
              dims = await readBlobImageDimensions(finalBlob);
            } else if (finalMime.startsWith('video/')) {
              dims = await readBlobVideoDimensions(finalBlob);
            }
          }
          const emoji = st.emoji?.trim();
          const shortcode = `${sanitizeShortcode(set.name, idx)}_${String(idx + 1).padStart(2, '0')}`;
          const previewUrl = URL.createObjectURL(finalBlob);
          const isAnimatedPayload =
            !fellBackToStatic &&
            (transcodedAnimatedImage ||
              finalMime.startsWith('video/') ||
              finalMime === 'application/x-tgsticker' ||
              finalMime === 'image/gif');
          if (isAnimatedPayload) {
            animatedCount += 1;
          }

          items[idx] = {
            id: st.file_unique_id || `${set.name}_${idx}`,
            shortcode,
            body: emoji ? `${emoji} ${set.title}` : `${set.title} #${idx + 1}`,
            emoji,
            blob: finalBlob,
            previewUrl,
            mimeType: finalMime,
            width: dims.width || width,
            height: dims.height || height,
            thumbnailBlob,
            thumbnailMimeType,
            thumbnailWidth,
            thumbnailHeight,
            keywords: [
              set.name.toLowerCase(),
              set.title.toLowerCase(),
              ...(emoji ? [emoji] : []),
            ],
            wasAnimated: isAnimatedPayload || isAnimatedOrVideo,
            fellBackToStatic,
            selected: true,
          };
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        if (!firstError) {
          firstError = err instanceof Error ? err.message : String(err);
        }
        skippedCount += 1;
      } finally {
        completed += 1;
        onProgress?.(
          completed,
          total,
          hasAnimatedStickers
            ? `Converting animated stickers (${completed} / ${total})…`
            : `Downloading stickers (${completed} / ${total})…`
        );
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, total)) }, () => worker()));

  const validItems = items.filter((it): it is ImportStickerDraftItem => it !== null);
  if (validItems.length === 0) {
    throw new Error(
      firstError ||
        'No compatible stickers could be extracted from this pack.'
    );
  }

  return {
    shortName: set.name,
    title: set.title,
    stickerType: set.sticker_type || 'regular',
    totalCount: set.stickers.length,
    animatedCount,
    animatedFallbackCount,
    skippedCount,
    items: validItems,
  };
}

/**
 * Local fallback: converts dropped or selected sticker files
 * (.webp, .png, .gif, .svg, .jpg, .webm, .mp4, .tgs) into sticker draft items
 * ready for Matrix upload or local IndexedDB saving.
 */
export async function buildStickersFromFiles(
  files: File[],
  packName: string
): Promise<ImportStickerDraftItem[]> {
  const stickerFiles = files.filter(
    (f) =>
      f.type.startsWith('image/') ||
      f.type === 'video/webm' ||
      f.type === 'video/mp4' ||
      f.type === 'application/x-tgsticker' ||
      /\.(webp|png|gif|svg|jpe?g|webm|mp4|tgs)$/i.test(f.name)
  );
  const slug = sanitizeShortcode(packName, 0);
  const results: ImportStickerDraftItem[] = [];

  for (let i = 0; i < stickerFiles.length; i += 1) {
    const file = stickerFiles[i];
    const detectedMime = await detectMimeFromBlob(file, file.name, file.type);
    let finalBlob: Blob = file.type === detectedMime ? file : new Blob([file], { type: detectedMime });
    let finalMime = detectedMime;
    let width = 512;
    let height = 512;
    let transcodedAnimated = false;

    let thumbnailBlob: Blob | undefined;
    let thumbnailMimeType: string | undefined;
    let thumbnailWidth: number | undefined;
    let thumbnailHeight: number | undefined;

    if (finalMime.startsWith('video/') || finalMime === 'application/x-tgsticker') {
      try {
        const { transcodeToAnimatedImageSticker } = await import(
          '../utils/animatedStickerEncoder'
        );
        const encoded = await transcodeToAnimatedImageSticker(finalBlob, finalMime);
        finalBlob = encoded.blob;
        finalMime = encoded.mimeType;
        width = encoded.width;
        height = encoded.height;
        transcodedAnimated = true;
      } catch {
        const dims = finalMime.startsWith('video/')
          ? await readBlobVideoDimensions(finalBlob)
          : { width: 512, height: 512 };
        width = dims.width;
        height = dims.height;
        if (finalMime.startsWith('video/')) {
          const frame = await captureVideoFirstFrame(finalBlob).catch(() => null);
          if (frame) {
            thumbnailBlob = frame.blob;
            thumbnailMimeType = frame.mimeType;
            thumbnailWidth = frame.width;
            thumbnailHeight = frame.height;
          }
        }
      }
    } else if (finalMime.startsWith('image/')) {
      const dims = await readBlobImageDimensions(finalBlob);
      width = dims.width;
      height = dims.height;
    }

    const stem = file.name.replace(/\.[^.]+$/, '');
    const shortcode = `${slug}_${sanitizeShortcode(stem, i)}_${i + 1}`;
    const isAnimated =
      transcodedAnimated ||
      finalMime.startsWith('video/') ||
      finalMime === 'application/x-tgsticker' ||
      finalMime === 'image/gif';

    results.push({
      id: `local_${Date.now()}_${i}`,
      shortcode,
      body: stem || `${packName} #${i + 1}`,
      blob: finalBlob,
      previewUrl: URL.createObjectURL(finalBlob),
      mimeType: finalMime,
      width,
      height,
      thumbnailBlob,
      thumbnailMimeType,
      thumbnailWidth,
      thumbnailHeight,
      keywords: [packName.toLowerCase(), stem.toLowerCase()].filter(Boolean),
      wasAnimated: isAnimated,
      selected: true,
    });
  }
  return results;
}
