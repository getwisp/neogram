import { useEffect, useRef, useState } from 'react';
import type { AnimationItem } from 'lottie-web';

interface LottieStickerPlayerProps {
  src: string;
  alt: string;
  className?: string;
}

const lottieJsonCache = new Map<string, Record<string, unknown>>();

async function loadTgsAnimationData(src: string): Promise<Record<string, unknown>> {
  const cached = lottieJsonCache.get(src);
  if (cached) return cached;

  const res = await fetch(src);
  const buf = await res.arrayBuffer();
  const bytes = new Uint8Array(buf);

  let jsonText: string;
  // Telegram .tgs files are gzip-compressed Lottie JSON (magic bytes 0x1f 0x8b)
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Browser does not support DecompressionStream for .tgs stickers');
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    jsonText = await new Response(stream).text();
  } else {
    jsonText = new TextDecoder().decode(bytes);
  }

  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  if (lottieJsonCache.size > 120) lottieJsonCache.clear();
  lottieJsonCache.set(src, parsed);
  return parsed;
}

/**
 * Lazily renders Telegram `.tgs` (gzipped Lottie JSON) animated vector stickers
 * at 60fps using `lottie-web/build/player/lottie_light`.
 */
export function LottieStickerPlayer({ src, alt, className }: LottieStickerPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let anim: AnimationItem | null = null;
    setFailed(false);

    void Promise.all([
      loadTgsAnimationData(src),
      import('lottie-web/build/player/lottie_light'),
    ])
      .then(([animationData, lottieMod]) => {
        if (cancelled || !containerRef.current) return;
        const lottie = lottieMod.default ?? lottieMod;
        containerRef.current.innerHTML = '';
        anim = lottie.loadAnimation({
          container: containerRef.current,
          renderer: 'svg',
          loop: true,
          autoplay: true,
          animationData: structuredClone(animationData),
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
      anim?.destroy();
    };
  }, [src]);

  if (failed) {
    return (
      <span className="sticker-img-placeholder" aria-label={alt}>
        🎨
      </span>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`lottie-sticker-host ${className ?? ''}`}
      role="img"
      aria-label={alt}
    />
  );
}
