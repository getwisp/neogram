import { useEffect, useState } from 'react';
import { useChatStore } from '../store/useChatStore';
import type { MediaSourceDescriptor } from '../types/matrix';

/**
 * Resolves a Matrix media source (direct previewUrl, authenticated mxc://, or E2EE encryptedFile)
 * into a browser-renderable URL (cached blob: URL for authenticated/decrypted Matrix assets).
 */
export function useMatrixMedia(source?: MediaSourceDescriptor | null): {
  url: string | null;
  loading: boolean;
  error: boolean;
} {
  const resolveMediaUrl = useChatStore((s) => s.resolveMediaUrl);

  const directUrl =
    source?.previewUrl && !source.previewUrl.startsWith('mxc://') ? source.previewUrl : null;
  const mxcKey = source?.encryptedFile?.url ?? source?.mxcUrl ?? null;
  const needsAsync = !directUrl && Boolean(mxcKey);

  const [resolvedUrl, setResolvedUrl] = useState<string | null>(directUrl);
  const [loading, setLoading] = useState<boolean>(needsAsync);
  const [error, setError] = useState<boolean>(false);

  useEffect(() => {
    if (directUrl) {
      setResolvedUrl(directUrl);
      setLoading(false);
      setError(false);
      return;
    }
    if (!source || !mxcKey) {
      setResolvedUrl(null);
      setLoading(false);
      setError(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(false);

    void resolveMediaUrl(source)
      .then((url) => {
        if (!cancelled) {
          setResolvedUrl(url);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError(true);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [directUrl, mxcKey, source?.thumbnail, source?.mimeType, resolveMediaUrl]);

  return { url: resolvedUrl, loading, error };
}

export function triggerBlobDownload(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
