import { useEffect } from 'react';
import { Copy, ExternalLink, Map, MapPin } from 'lucide-react';
import { useFitInViewport } from '../hooks/useFitInViewport';
import { useChatStore } from '../store/useChatStore';
import { buildAppleMapsUrl, buildGoogleMapsUrl, buildOpenStreetMapUrl } from '../utils/location';

/** Apple Maps is an app on these; elsewhere it would only be one more website */
const hasAppleMaps = () => /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);

/**
 * Asks which map to open a shared location in. iOS has no such choice of its own, nor have browsers;
 * in the Android app the system asks instead (see LocationCard).
 */
export function MapMenu() {
  const menu = useChatStore((s) => s.mapMenu);
  const setMapMenu = useChatStore((s) => s.setMapMenu);
  const showToast = useChatStore((s) => s.showToast);
  const fit = useFitInViewport<HTMLDivElement>(menu?.x ?? 0, menu?.y ?? 0, menu ? `${menu.lat},${menu.lon}` : '');

  useEffect(() => {
    if (!menu) return;
    // Captured, so Escape closes only this menu and not also what is open behind it (App.tsx)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setMapMenu(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [menu, setMapMenu]);

  if (!menu) return null;

  const close = () => setMapMenu(null);
  const maps = [
    ...(hasAppleMaps() ? [{ name: 'Apple Maps', url: buildAppleMapsUrl(menu), icon: <MapPin size={16} /> }] : []),
    { name: 'Google Maps', url: buildGoogleMapsUrl(menu), icon: <Map size={16} /> },
    { name: 'OpenStreetMap', url: buildOpenStreetMapUrl(menu.lat, menu.lon), icon: <ExternalLink size={16} /> },
  ];

  return (
    // Covers the page: a tap beside the menu closes it and does nothing else, and nothing scrolls
    <div
      className="map-menu-backdrop"
      onClick={close}
      onContextMenu={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div
        ref={fit.ref}
        className="context-menu"
        style={fit.style}
        onClick={(e) => e.stopPropagation()}
        role="menu"
        aria-label="Open location in"
      >
        {maps.map((map) => (
          <a
            key={map.name}
            className="menu-item-btn"
            href={map.url}
            target="_blank"
            rel="noreferrer"
            role="menuitem"
            onClick={close}
          >
            {map.icon} {map.name}
          </a>
        ))}
        <div className="context-menu-divider" />
        <button
          type="button"
          className="menu-item-btn"
          role="menuitem"
          onClick={() => {
            void navigator.clipboard?.writeText(`${menu.lat.toFixed(6)}, ${menu.lon.toFixed(6)}`);
            showToast('Coordinates copied');
            close();
          }}
        >
          <Copy size={16} /> Copy Coordinates
        </button>
      </div>
    </div>
  );
}
