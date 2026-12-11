import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, MapPin, Radio, Square } from 'lucide-react';
import type { MessageLocation } from '../types/matrix';
import { buildOpenStreetMapUrl, formatCoordinates, getOsmTileMosaic } from '../utils/location';

interface LocationCardProps {
  location: MessageLocation;
  compact?: boolean;
  interactive?: boolean;
  canStop?: boolean;
  onStop?: () => void;
}

function formatRemaining(expiresAt?: number, nowTs = Date.now()): string {
  if (!expiresAt) return 'Live';
  const diffMs = Math.max(0, expiresAt - nowTs);
  const mins = Math.ceil(diffMs / 60_000);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m left` : `${h}h left`;
  }
  return `${mins}m left`;
}

function formatUpdatedAgo(ts?: number, nowTs = Date.now()): string {
  if (!ts) return '';
  const secs = Math.max(0, Math.floor((nowTs - ts) / 1000));
  if (secs < 8) return 'Updated just now';
  if (secs < 60) return `Updated ${secs}s ago`;
  const mins = Math.floor(secs / 60);
  return `Updated ${mins}m ago`;
}

export function LocationCard({
  location,
  compact = false,
  interactive = true,
  canStop = false,
  onStop,
}: LocationCardProps) {
  const [, setTick] = useState(0);
  const nowTs = Date.now();

  const isLiveActive = Boolean(
    location.isLive && !location.ended && (!location.expiresAt || location.expiresAt > nowTs)
  );
  const isBeacon = Boolean(location.beaconInfoEventId || location.isLive || location.ended);

  // Tick every 5s while live so countdown and "Updated Xs ago" stay fresh
  useEffect(() => {
    if (!isLiveActive) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 5_000);
    return () => window.clearInterval(id);
  }, [isLiveActive]);

  const mosaic = useMemo(
    () => getOsmTileMosaic(location.lat, location.lon, compact ? 14 : 15),
    [location.lat, location.lon, compact]
  );

  const mapUrl = buildOpenStreetMapUrl(location.lat, location.lon);
  const coordsText = formatCoordinates(location.lat, location.lon);

  const pinX = 256 + mosaic.offsetX;
  const pinY = 256 + mosaic.offsetY;

  const mapBox = (
    <div className="location-map-viewport">
      <div
        className="location-tile-mosaic"
        style={{
          transform: `translate(${-pinX}px, ${-pinY}px)`,
        }}
      >
        {mosaic.tiles.map((tile) => (
          <img
            key={`${tile.col}-${tile.row}`}
            src={tile.url}
            alt=""
            loading="lazy"
            style={{
              left: tile.col * 256,
              top: tile.row * 256,
            }}
          />
        ))}
      </div>

      {/* Centered Telegram-style location pin */}
      <div className="location-pin-wrap" aria-hidden="true">
        {(isLiveActive || (location.uncertaintyMeters && location.uncertaintyMeters > 0)) && (
          <span className={`location-accuracy-ring ${isLiveActive ? 'live-pulse' : ''}`} />
        )}
        <span className={`location-pin-dot ${isLiveActive ? 'live' : ''}`}>
          <MapPin size={18} strokeWidth={2.5} fill="currentColor" />
        </span>
      </div>

      {/* Live / Ended badge */}
      {isBeacon && (
        <span className={`location-live-badge ${isLiveActive ? 'active' : 'ended'}`}>
          {isLiveActive ? (
            <>
              <span className="live-dot" />
              LIVE · {formatRemaining(location.expiresAt, nowTs)}
            </>
          ) : (
            <>
              <Radio size={11} /> Live Ended
            </>
          )}
        </span>
      )}

      {interactive && (
        <span className="location-open-badge" title="Open in OpenStreetMap">
          <ExternalLink size={12} /> Open Map
        </span>
      )}
    </div>
  );

  const footer = (
    <div className="location-footer">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <div className="location-title">
            {location.description || (isBeacon ? 'Live Location' : 'Shared Location')}
          </div>
          <div className="location-coords">
            {isLiveActive && location.lastUpdatedTs
              ? `${formatUpdatedAgo(location.lastUpdatedTs, nowTs)} · ${coordsText}`
              : `${coordsText}${
                  location.uncertaintyMeters ? ` · ±${Math.round(location.uncertaintyMeters)}m` : ''
                }`}
          </div>
        </div>
        {isLiveActive && canStop && onStop && (
          <button
            type="button"
            className="location-stop-btn"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onStop();
            }}
            title="Stop sharing live location"
          >
            <Square size={10} fill="currentColor" /> Stop
          </button>
        )}
      </div>
    </div>
  );

  const card = (
    <div className={`location-card ${compact ? 'compact' : ''}`}>
      {mapBox}
      {footer}
    </div>
  );

  if (!interactive) return card;

  return (
    <a
      href={mapUrl}
      target="_blank"
      rel="noreferrer"
      className="location-card-link"
      onClick={(e) => e.stopPropagation()}
      title={`Open ${coordsText} in OpenStreetMap`}
    >
      {card}
    </a>
  );
}
