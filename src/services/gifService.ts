import type { MatrixEncryptedFile } from '../types/matrix';

const SAVED_GIFS_KEY = 'neogram:saved-gifs';
const GIF_API_CONFIG_KEY = 'neogram:gif-api-config';

export type GifSearchProvider = 'giphy' | 'tenor';

export interface GifApiConfig {
  provider: GifSearchProvider;
  apiKey: string;
}

export interface SavedGifItem {
  id: string;
  title: string;
  /** Direct https:/data: URL (for remote or Demo Mode GIFs) */
  url?: string;
  /** Matrix mxc:// URI (for GIFs saved from Matrix chats) */
  mxcUrl?: string;
  /** E2EE file descriptor if saved from an encrypted Matrix room */
  encryptedFile?: MatrixEncryptedFile;
  mimeType: string;
  width?: number;
  height?: number;
  isVideo: boolean;
  savedAt: number;
}

export interface RemoteGifResult {
  id: string;
  title: string;
  previewUrl: string;
  previewIsVideo: boolean;
  sendUrl: string;
  sendMimeType: string;
  sendIsVideo: boolean;
  width: number;
  height: number;
}

export function loadSavedGifs(): SavedGifItem[] {
  try {
    const raw = window.localStorage.getItem(SAVED_GIFS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is SavedGifItem =>
        Boolean(x) &&
        typeof x.id === 'string' &&
        typeof x.mimeType === 'string' &&
        (typeof x.url === 'string' || typeof x.mxcUrl === 'string' || Boolean(x.encryptedFile))
    );
  } catch {
    return [];
  }
}

export function persistSavedGifs(items: SavedGifItem[]): void {
  try {
    // Keep up to 48 saved GIFs (drop oversized data: URIs only if storage quota is exceeded)
    const trimmed = items.slice(0, 48);
    window.localStorage.setItem(SAVED_GIFS_KEY, JSON.stringify(trimmed));
  } catch {
    try {
      const compact = items.filter((i) => !i.url?.startsWith('data:')).slice(0, 48);
      window.localStorage.setItem(SAVED_GIFS_KEY, JSON.stringify(compact));
    } catch {
      // ignore quota errors
    }
  }
}

export function loadGifApiConfig(): GifApiConfig {
  try {
    const raw = window.localStorage.getItem(GIF_API_CONFIG_KEY);
    if (!raw) return { provider: 'giphy', apiKey: '' };
    const parsed = JSON.parse(raw) as Partial<GifApiConfig>;
    return {
      provider: parsed.provider === 'tenor' ? 'tenor' : 'giphy',
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '',
    };
  } catch {
    return { provider: 'giphy', apiKey: '' };
  }
}

export function saveGifApiConfig(config: GifApiConfig): void {
  try {
    window.localStorage.setItem(
      GIF_API_CONFIG_KEY,
      JSON.stringify({
        provider: config.provider,
        apiKey: config.apiKey.trim(),
      })
    );
  } catch {
    // ignore storage errors
  }
}

interface GiphyImageVariant {
  url?: string;
  mp4?: string;
  width?: string;
  height?: string;
}

interface GiphyItemRaw {
  id: string;
  title?: string;
  images?: {
    fixed_width?: GiphyImageVariant;
    fixed_width_small?: GiphyImageVariant;
    downsized_medium?: GiphyImageVariant;
    original?: GiphyImageVariant;
  };
}

interface TenorMediaFormat {
  url?: string;
  dims?: [number, number];
}

interface TenorItemRaw {
  id: string;
  content_description?: string;
  media_formats?: {
    nanomp4?: TenorMediaFormat;
    tinymp4?: TenorMediaFormat;
    mp4?: TenorMediaFormat;
    tinygif?: TenorMediaFormat;
    gif?: TenorMediaFormat;
  };
}

/**
 * Fetches trending or searched GIFs from Giphy v1 or Tenor v2 directly from the browser.
 */
export async function searchRemoteGifs(opts: {
  query: string;
  config: GifApiConfig;
  limit?: number;
  signal?: AbortSignal;
}): Promise<RemoteGifResult[]> {
  const { query, config, limit = 24, signal } = opts;
  const key = config.apiKey.trim();
  if (!key) return [];
  const q = query.trim();

  if (config.provider === 'giphy') {
    const params = new URLSearchParams({
      api_key: key,
      limit: String(limit),
      rating: 'pg-13',
      ...(q ? { q } : {}),
    });
    const endpoint = q
      ? `https://api.giphy.com/v1/gifs/search?${params}`
      : `https://api.giphy.com/v1/gifs/trending?${params}`;
    const res = await fetch(endpoint, { signal });
    if (!res.ok) {
      throw new Error(
        res.status === 401 || res.status === 403
          ? 'Invalid Giphy API key. Check your key in GIF settings.'
          : `Giphy request failed (HTTP ${res.status})`
      );
    }
    const json = (await res.json()) as { data?: GiphyItemRaw[] };
    const list = Array.isArray(json.data) ? json.data : [];
    const results: RemoteGifResult[] = [];
    for (const item of list) {
      const previewMp4 = item.images?.fixed_width?.mp4 || item.images?.fixed_width_small?.mp4;
      const previewGif = item.images?.fixed_width?.url || item.images?.fixed_width_small?.url;
      const sendMp4 = item.images?.original?.mp4 || item.images?.fixed_width?.mp4;
      const sendGif = item.images?.downsized_medium?.url || item.images?.original?.url || previewGif;
      const previewUrl = previewMp4 || previewGif;
      const sendUrl = sendMp4 || sendGif;
      if (!previewUrl || !sendUrl) continue;
      const w = Number(item.images?.fixed_width?.width || item.images?.original?.width) || 240;
      const h = Number(item.images?.fixed_width?.height || item.images?.original?.height) || 180;
      results.push({
        id: `giphy_${item.id}`,
        title: item.title?.trim() || 'GIF',
        previewUrl,
        previewIsVideo: Boolean(previewMp4),
        sendUrl,
        sendMimeType: sendMp4 ? 'video/mp4' : 'image/gif',
        sendIsVideo: Boolean(sendMp4),
        width: w,
        height: h,
      });
    }
    return results;
  }

  // Tenor v2
  const params = new URLSearchParams({
    key,
    client_key: 'neogram_web',
    limit: String(limit),
    media_filter: 'tinymp4,mp4,tinygif,gif',
    ...(q ? { q } : {}),
  });
  const endpoint = q
    ? `https://tenor.googleapis.com/v2/search?${params}`
    : `https://tenor.googleapis.com/v2/featured?${params}`;
  const res = await fetch(endpoint, { signal });
  if (!res.ok) {
    throw new Error(
      res.status === 400 || res.status === 401 || res.status === 403
        ? 'Invalid Tenor API key. Check your key in GIF settings.'
        : `Tenor request failed (HTTP ${res.status})`
    );
  }
  const json = (await res.json()) as { results?: TenorItemRaw[] };
  const list = Array.isArray(json.results) ? json.results : [];
  const results: RemoteGifResult[] = [];
  for (const item of list) {
    const fmts = item.media_formats;
    const previewMp4 = fmts?.tinymp4?.url || fmts?.nanomp4?.url;
    const previewGif = fmts?.tinygif?.url || fmts?.gif?.url;
    const sendMp4 = fmts?.mp4?.url || fmts?.tinymp4?.url;
    const sendGif = fmts?.gif?.url || fmts?.tinygif?.url;
    const previewUrl = previewMp4 || previewGif;
    const sendUrl = sendMp4 || sendGif;
    if (!previewUrl || !sendUrl) continue;
    const dims = fmts?.tinymp4?.dims ?? fmts?.mp4?.dims ?? fmts?.gif?.dims ?? [240, 180];
    results.push({
      id: `tenor_${item.id}`,
      title: item.content_description?.trim() || 'GIF',
      previewUrl,
      previewIsVideo: Boolean(previewMp4),
      sendUrl,
      sendMimeType: sendMp4 ? 'video/mp4' : 'image/gif',
      sendIsVideo: Boolean(sendMp4),
      width: dims[0] || 240,
      height: dims[1] || 180,
    });
  }
  return results;
}
