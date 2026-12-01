import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { resolveBasemapStyle } from '../lib/basemap';
import { INDIA_CENTER, INDIA_DEFAULT_ZOOM, INDIA_MIN_ZOOM } from '../lib/mapBounds';

maplibregl.setWorkerUrl('/maplibre-worker.js');

const WALK_LINE = '#3D8FB0';
const LATE_RING = '#C45C5C';
const START_COLOR = '#2F6B4F';
const END_COLOR = '#2E1F40';
const STOP_COLOR = '#2F7A95';
const FALLBACK_STYLE = 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json';

/**
 * Place-route day-walk map on MapLibre (Carto/Google tiles via shared basemap).
 * Works without GOOGLE_MAPS_API_KEY — same stack as the main map and Routes.
 */
export default function WalkMap({
  places = [],
  path = null,
  meetings = [],
  selectedMeetingId,
  onSelectMeeting,
  onPlaceChange,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const readyRef = useRef(false);
  const markersRef = useRef([]);
  const travelerRef = useRef(null);
  const animRef = useRef(null);
  const placesRef = useRef(places);
  const fittedKeyRef = useRef('');
  const followRef = useRef(true);
  const lockedZoomRef = useRef(null);
  placesRef.current = places;

  const [playState, setPlayState] = useState('idle');
  const [progress, setProgress] = useState(0);
  const [placeIdx, setPlaceIdx] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [follow, setFollow] = useState(true);
  const [mapError, setMapError] = useState(null);
  followRef.current = follow;

  const canPlay = places.length >= 2;
  const pathKm = path?.km ?? 0;
  const coords = useMemo(
    () => (places.length
      ? places.map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
      : (path?.coordinates || []).map(([lng, lat]) => ({ lat: Number(lat), lng: Number(lng) }))),
    [places, path],
  );

  const meetingById = useMemo(() => {
    const m = new Map();
    for (const x of meetings) m.set(String(x.id), x);
    return m;
  }, [meetings]);

  const stopAnimation = useCallback((reset = false) => {
    if (animRef.current?.raf) cancelAnimationFrame(animRef.current.raf);
    animRef.current = null;
    if (!reset) return;
    setPlayState('idle');
    setProgress(0);
    setPlaceIdx(0);
    setProgressLine(mapRef.current, -1, null, coords);
    hideTraveler(travelerRef);
  }, [coords]);

  const paintPlaceMarkers = useCallback((selectedPlaceIndex) => {
    for (const mk of markersRef.current) {
      const on = mk.placeIndex === selectedPlaceIndex;
      if (mk.selected === on) continue;
      mk.selected = on;
      if (mk.el) {
        mk.el.classList.toggle('is-selected', on);
        mk.el.innerHTML = pinHtml(mk.role, mk.placeIndex, mk.hasLate, on);
      }
    }
  }, []);

  const selectPlaceMeetings = useCallback((place, preferLast = false) => {
    if (!place?.meetingIds?.length) return;
    const ids = place.meetingIds;
    const id = preferLast ? ids[ids.length - 1] : ids[0];
    onSelectMeeting?.(id);
    onPlaceChange?.(place.placeIndex);
  }, [onSelectMeeting, onPlaceChange]);

  const positionAlong = useCallback((t) => {
    if (!coords.length) return null;
    if (coords.length === 1 || t <= 0) {
      return { pos: coords[0], throughIdx: 0, partial: null, placeIdx: 0 };
    }
    if (t >= 1) {
      const last = coords.length - 1;
      return { pos: coords[last], throughIdx: last, partial: null, placeIdx: last };
    }
    const hops = coords.length - 1;
    const scaled = t * hops;
    const i = Math.min(hops - 1, Math.floor(scaled));
    const u = Math.min(1, Math.max(0, scaled - i));
    const a = coords[i];
    const b = coords[i + 1];
    const pos = {
      lat: a.lat + (b.lat - a.lat) * u,
      lng: a.lng + (b.lng - a.lng) * u,
    };
    const atNode = u < 0.001;
    return {
      pos: atNode ? a : pos,
      throughIdx: i,
      partial: u > 0.02 ? pos : null,
      placeIdx: u >= 0.98 ? i + 1 : i,
    };
  }, [coords]);

  const panTo = useCallback((latLng, animate = true) => {
    const map = mapRef.current;
    if (!map || latLng?.lat == null || latLng?.lng == null) return;
    const center = [latLng.lng, latLng.lat];
    if (animate) map.easeTo({ center, duration: 280, essential: true });
    else map.jumpTo({ center });
  }, []);

  const runAnimation = useCallback(() => {
    if (coords.length < 2 || !mapRef.current || !readyRef.current) return;
    const hops = coords.length - 1;
    const distM = (a, b) => {
      const R = 6371000;
      const toR = (d) => (d * Math.PI) / 180;
      const dLat = toR(b.lat - a.lat);
      const dLng = toR(b.lng - a.lng);
      const lat1 = toR(a.lat);
      const lat2 = toR(b.lat);
      const h = Math.sin(dLat / 2) ** 2
        + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
      return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
    };
    const segments = [];
    for (let i = 0; i < hops; i++) {
      const m = distM(coords[i], coords[i + 1]);
      const hopMs = Math.max(900, Math.min(2200, 700 + m * 0.12)) / speed;
      segments.push({
        type: 'hop',
        from: i,
        to: i + 1,
        ms: hopMs,
        progressAt: i / hops,
        progressSpan: 1 / hops,
      });
      const dest = placesRef.current[i + 1];
      if ((dest?.meetingIds?.length || 1) > 1) {
        segments.push({
          type: 'dwell',
          at: i + 1,
          ms: 500 / speed,
          progressAt: (i + 1) / hops,
        });
      }
    }

    const startProgress = Math.min(1, Math.max(0, animRef.current?.resumeT ?? 0));
    let elapsedTarget = 0;
    for (const seg of segments) {
      if (seg.type === 'hop') {
        const endP = seg.progressAt + seg.progressSpan;
        if (startProgress <= endP + 1e-6) {
          const u = Math.max(0, Math.min(1, (startProgress - seg.progressAt) / seg.progressSpan));
          elapsedTarget += u * seg.ms;
          break;
        }
        elapsedTarget += seg.ms;
      } else if (startProgress > seg.progressAt + 1e-6) {
        elapsedTarget += seg.ms;
      } else {
        break;
      }
    }

    const startedAt = performance.now() - elapsedTarget;
    let lastAnnouncedPlace = -1;
    let lastReact = 0;
    let lastPaintedPlace = -1;

    const initial = positionAlong(startProgress);
    const tr = ensureTraveler(mapRef.current, travelerRef);
    if (tr?.marker && initial?.pos) {
      tr.marker.setLngLat([initial.pos.lng, initial.pos.lat]);
      tr.el.classList.add('is-visible');
      setTravelerMoving(travelerRef, true);
    }
    setProgressLine(mapRef.current, initial.throughIdx, initial.partial, coords);
    if (initial.placeIdx != null) {
      setPlaceIdx(initial.placeIdx);
      paintPlaceMarkers(placesRef.current[initial.placeIdx]?.placeIndex);
      lastPaintedPlace = initial.placeIdx;
      lastAnnouncedPlace = initial.placeIdx;
    }

    setPlayState('playing');
    setProgress(startProgress);
    if (startProgress < 0.001 && placesRef.current[0]) {
      selectPlaceMeetings(placesRef.current[0]);
    } else if (placesRef.current[initial.placeIdx]) {
      selectPlaceMeetings(placesRef.current[initial.placeIdx], startProgress > 0.05);
    }
    if (followRef.current && initial?.pos) {
      panTo(initial.pos, startProgress < 0.001);
    }

    const tick = (now) => {
      if (!animRef.current) return;

      let elapsed = now - startedAt;
      let t = 0;
      let done = true;
      for (const seg of segments) {
        if (elapsed <= seg.ms) {
          done = false;
          if (seg.type === 'hop') {
            const raw = seg.ms > 0 ? elapsed / seg.ms : 1;
            const u = raw * raw * (3 - 2 * raw);
            t = seg.progressAt + u * seg.progressSpan;
          } else {
            t = seg.progressAt;
          }
          break;
        }
        elapsed -= seg.ms;
        if (seg.type === 'hop') t = seg.progressAt + seg.progressSpan;
        else t = seg.progressAt;
      }
      if (done) t = 1;
      t = Math.min(1, Math.max(0, t));

      const { pos, throughIdx, partial, placeIdx: curPlace } = positionAlong(t);

      setProgressLine(mapRef.current, throughIdx, partial, coords);
      if (pos) travelerRef.current?.marker?.setLngLat([pos.lng, pos.lat]);

      if (curPlace !== lastPaintedPlace) {
        lastPaintedPlace = curPlace;
        paintPlaceMarkers(placesRef.current[curPlace]?.placeIndex);
      }

      if (now - lastReact > 48 || curPlace !== lastAnnouncedPlace || t >= 1) {
        lastReact = now;
        setProgress(t);
        setPlaceIdx(curPlace);
      }
      if (curPlace !== lastAnnouncedPlace && placesRef.current[curPlace]) {
        lastAnnouncedPlace = curPlace;
        selectPlaceMeetings(placesRef.current[curPlace], true);
      }

      if (followRef.current && pos) {
        const lastCam = animRef.current?.lastCam || 0;
        if (now - lastCam > 320) {
          if (animRef.current) animRef.current.lastCam = now;
          panTo(pos, true);
        }
      }

      if (t < 1) {
        const lastCam = animRef.current?.lastCam;
        animRef.current = { raf: requestAnimationFrame(tick), resumeT: t, lastCam };
      } else {
        animRef.current = null;
        setPlayState('idle');
        setProgress(1);
        setTravelerMoving(travelerRef, false);
        paintPlaceMarkers(placesRef.current[placesRef.current.length - 1]?.placeIndex);
        const last = placesRef.current[placesRef.current.length - 1];
        if (last) selectPlaceMeetings(last, true);
      }
    };

    animRef.current = {
      raf: requestAnimationFrame(tick),
      resumeT: startProgress,
      lastCam: 0,
    };
  }, [coords, speed, selectPlaceMeetings, paintPlaceMarkers, panTo, positionAlong]);

  const handlePlay = () => {
    if (!canPlay || !mapRef.current) return;
    if (playState === 'playing') {
      if (animRef.current?.raf) cancelAnimationFrame(animRef.current.raf);
      animRef.current = { raf: null, resumeT: progress };
      setPlayState('paused');
      setTravelerMoving(travelerRef, false);
      return;
    }
    if (playState === 'idle' && progress >= 0.999) {
      setProgress(0);
      setPlaceIdx(0);
      setProgressLine(mapRef.current, -1, null, coords);
      animRef.current = { raf: null, resumeT: 0 };
    } else if (playState === 'paused' && animRef.current?.resumeT == null) {
      animRef.current = { raf: null, resumeT: progress };
    }
    runAnimation();
  };

  const handleReset = () => {
    stopAnimation(true);
    setProgressLine(mapRef.current, -1, null, coords);
  };

  const handleScrub = (e) => {
    if (!canPlay) return;
    const t = Number(e.target.value) / 100;
    if (playState === 'playing') {
      if (animRef.current?.raf) cancelAnimationFrame(animRef.current.raf);
      animRef.current = { raf: null, resumeT: t };
      setPlayState('paused');
      setTravelerMoving(travelerRef, false);
    } else {
      animRef.current = { ...(animRef.current || {}), raf: null, resumeT: t };
    }
    setProgress(t);
    const hops = coords.length - 1;
    const scaled = t * hops;
    const i = Math.min(hops, Math.floor(scaled));
    const u = scaled - i;
    let pos = coords[i];
    if (i < hops && u > 0) {
      const a = coords[i];
      const b = coords[i + 1];
      pos = { lat: a.lat + (b.lat - a.lat) * u, lng: a.lng + (b.lng - a.lng) * u };
    }
    const curPlace = Math.min(coords.length - 1, u >= 0.98 ? i + 1 : i);
    setPlaceIdx(curPlace);
    setProgressLine(mapRef.current, i, u > 0.02 && i < hops ? pos : null, coords);
    const tr = ensureTraveler(mapRef.current, travelerRef);
    if (tr?.marker && pos) {
      tr.marker.setLngLat([pos.lng, pos.lat]);
      tr.el.classList.add('is-visible');
    }
    setTravelerMoving(travelerRef, false);
    if (places[curPlace]) {
      selectPlaceMeetings(places[curPlace]);
      paintPlaceMarkers(places[curPlace].placeIndex);
    }
  };

  // Init MapLibre map (Carto by default; Google tiles if configured)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return undefined;
    let cancelled = false;
    let ro;
    let usedFallback = false;
    let map;

    const ensureLayers = (m) => {
      if (!m.getSource('walk-path')) {
        m.addSource('walk-path', {
          type: 'geojson',
          data: emptyFC(),
        });
      }
      if (!m.getSource('walk-progress')) {
        m.addSource('walk-progress', {
          type: 'geojson',
          data: emptyFC(),
        });
      }
      const add = (id, spec) => { if (!m.getLayer(id)) m.addLayer(spec); };
      add('walk-path-line', {
        id: 'walk-path-line',
        type: 'line',
        source: 'walk-path',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': WALK_LINE,
          'line-width': 4,
          'line-opacity': 0.7,
          'line-dasharray': [1.2, 1.4],
        },
      });
      add('walk-progress-case', {
        id: 'walk-progress-case',
        type: 'line',
        source: 'walk-progress',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#FFFCFA', 'line-width': 8, 'line-opacity': 0.9 },
      });
      add('walk-progress-line', {
        id: 'walk-progress-line',
        type: 'line',
        source: 'walk-progress',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': START_COLOR,
          'line-width': 5,
          'line-opacity': 0.95,
        },
      });
    };

    (async () => {
      try {
        let style = FALLBACK_STYLE;
        try {
          const resolved = await resolveBasemapStyle();
          style = resolved.style;
        } catch { /* carto fallback */ }
        if (cancelled || !containerRef.current) return;

        map = new maplibregl.Map({
          container: containerRef.current,
          style,
          center: [INDIA_CENTER[0], INDIA_CENTER[1]],
          zoom: INDIA_DEFAULT_ZOOM,
          minZoom: INDIA_MIN_ZOOM,
          attributionControl: false,
          failIfMajorPerformanceCaveat: false,
        });
        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
        mapRef.current = map;

        const wire = () => {
          if (cancelled) return;
          readyRef.current = false;
          ensureLayers(map);
          readyRef.current = true;
          setMapError(null);
          try { map.resize(); } catch { /* */ }
          applyPlaces(map, placesRef.current, path, markersRef, travelerRef, {
            onSelectMeeting: (id) => onSelectMeeting?.(id),
            fittedKeyRef,
            lockedZoomRef,
            refit: true,
          });
        };
        map.on('load', wire);
        map.on('style.load', () => { readyRef.current = false; wire(); });
        map.on('error', (e) => {
          const msg = e?.error?.message || '';
          if (msg) console.warn('[WalkMap]', msg);
          if (!usedFallback && /style|fetch|failed|403|404|network/i.test(msg)) {
            usedFallback = true;
            map.setStyle(FALLBACK_STYLE);
          }
        });

        ro = new ResizeObserver(() => {
          try { map.resize(); } catch { /* */ }
        });
        ro.observe(containerRef.current);
      } catch (e) {
        console.error('[WalkMap]', e);
        if (!cancelled) setMapError(e.message || 'Map failed to load');
      }
    })();

    return () => {
      cancelled = true;
      if (animRef.current?.raf) cancelAnimationFrame(animRef.current.raf);
      clearMarkers(markersRef);
      travelerRef.current?.marker?.remove();
      travelerRef.current = null;
      ro?.disconnect();
      map?.remove();
      mapRef.current = null;
      readyRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    stopAnimation(true);
    applyPlaces(map, places, path, markersRef, travelerRef, {
      onSelectMeeting,
      fittedKeyRef,
      lockedZoomRef,
      refit: true,
    });
  }, [places, path, stopAnimation]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedMeetingId) return;
    const m = meetingById.get(String(selectedMeetingId));
    const pi = m?.placeIndex;
    if (pi != null) paintPlaceMarkers(pi);
  }, [selectedMeetingId, meetingById, paintPlaceMarkers]);

  useEffect(() => {
    if (!selectedMeetingId || !mapRef.current) return;
    const m = meetingById.get(String(selectedMeetingId));
    if (m?.placeIndex == null) return;
    const place = places.find((p) => p.placeIndex === m.placeIndex);
    if (!place || playState === 'playing') return;
    panTo({ lat: Number(place.lat), lng: Number(place.lng) }, true);
  }, [selectedMeetingId, meetingById, places, playState, panTo]);

  const curPlace = places[placeIdx];
  const statusLabel = (() => {
    if (!places.length) return 'No check-in places on path';
    if (!canPlay) return 'Need at least two places to play walk';
    if (playState === 'playing') {
      return `Place ${placeIdx + 1}/${places.length} · ${(curPlace?.meetingIds?.length || 1)} meeting(s) · ${fmtKm(pathKm)}`;
    }
    if (playState === 'paused') return `Paused · place ${placeIdx + 1}/${places.length}`;
    if (progress >= 1) return 'Walk complete';
    return `${places.length} places · ${fmtKm(pathKm)} geodesic · play to animate`;
  })();

  return (
    <div className="walk-map-root">
      <div className="walk-map" ref={containerRef} role="img" aria-label="RM place walk map" />
      {mapError && <p className="banner err walk-map-error">{mapError}</p>}
      <div className="walk-playbar">
        <button type="button" className="btn walk-play-btn" onClick={handlePlay} disabled={!canPlay}>
          {playState === 'playing' ? 'Pause' : playState === 'paused' ? 'Resume' : progress >= 1 ? 'Replay' : 'Play walk'}
        </button>
        <button type="button" className="btn ghost walk-reset-btn" onClick={handleReset} disabled={progress === 0 && playState === 'idle'}>
          Reset
        </button>
        <label className="walk-speed">
          <span className="sr-only">Speed</span>
          <select className="input walk-speed-select" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} disabled={!canPlay}>
            <option value={1}>1×</option>
            <option value={2}>2×</option>
          </select>
        </label>
        <label className="walk-follow">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          Follow
        </label>
        <input
          type="range"
          className="walk-scrub"
          min={0}
          max={100}
          value={Math.round(progress * 100)}
          onChange={handleScrub}
          disabled={!canPlay}
          aria-label="Scrub place progress"
        />
        <span className="walk-play-label muted">{statusLabel}</span>
      </div>
    </div>
  );
}

function fmtKm(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  const n = Number(v);
  if (n < 1) return `${Math.round(n * 1000)} m`;
  return `${n.toFixed(1)} km`;
}

function emptyFC() {
  return { type: 'FeatureCollection', features: [] };
}

function clearMarkers(markersRef) {
  for (const m of markersRef.current) {
    try { m.marker.remove(); } catch { /* */ }
  }
  markersRef.current = [];
}

function pinColor(role) {
  if (role === 'start') return START_COLOR;
  if (role === 'end') return END_COLOR;
  return STOP_COLOR;
}

function pinHtml(role, placeIndex, hasLate, selected = false) {
  const bg = pinColor(role);
  const stroke = selected ? '#A14996' : '#FFFCFA';
  const sw = selected ? 2.8 : 2;
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="28" height="36" viewBox="0 0 28 36" aria-hidden="true">
  <path fill="${bg}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"
    d="M14 1.5C7.65 1.5 2.5 6.65 2.5 13.1 2.5 21.6 14 34.5 14 34.5S25.5 21.6 25.5 13.1C25.5 6.65 20.35 1.5 14 1.5z"/>
  ${hasLate ? `<circle cx="14" cy="13" r="8.5" fill="none" stroke="${LATE_RING}" stroke-width="2"/>` : ''}
  <text x="14" y="16" text-anchor="middle" fill="#fff" font-family="system-ui,sans-serif" font-size="11" font-weight="800">${placeIndex}</text>
</svg>`;
}

function travelerHtml(moving) {
  const ring = moving
    ? '<circle cx="16" cy="16" r="13" fill="none" stroke="#A14996" stroke-width="2" opacity="0.45"/>'
    : '';
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
  ${ring}
  <circle cx="16" cy="16" r="8" fill="#A14996" stroke="#FFFCFA" stroke-width="3"/>
</svg>`;
}

function setTravelerMoving(travelerRef, moving) {
  const tr = travelerRef.current;
  if (!tr?.el) return;
  tr.moving = moving;
  tr.el.classList.toggle('is-moving', moving);
  tr.el.innerHTML = travelerHtml(moving);
}

function hideTraveler(travelerRef) {
  const tr = travelerRef.current;
  if (!tr?.el) return;
  tr.el.classList.remove('is-visible', 'is-moving');
}

function ensureTraveler(map, travelerRef) {
  if (!map) return null;
  if (travelerRef.current?.marker) return travelerRef.current;
  const el = document.createElement('div');
  el.className = 'walk-traveler';
  el.innerHTML = travelerHtml(false);
  const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
    .setLngLat([0, 0])
    .addTo(map);
  travelerRef.current = { marker, el, moving: false };
  return travelerRef.current;
}

function setProgressLine(map, throughIdx, partialCoord, coords) {
  if (!map?.getSource('walk-progress')) return;
  if (throughIdx < 0 || !coords?.length) {
    map.getSource('walk-progress').setData(emptyFC());
    return;
  }
  const pathPts = coords.slice(0, throughIdx + 1).map((c) => [c.lng, c.lat]);
  if (partialCoord) pathPts.push([partialCoord.lng, partialCoord.lat]);
  map.getSource('walk-progress').setData(
    pathPts.length >= 2
      ? {
        type: 'FeatureCollection',
        features: [{
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: pathPts },
          properties: {},
        }],
      }
      : emptyFC(),
  );
}

function applyPlaces(map, places, path, markersRef, travelerRef, {
  onSelectMeeting,
  fittedKeyRef,
  lockedZoomRef,
  refit,
}) {
  const coords = places
    .filter((p) => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)))
    .map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }));

  const pathSrc = map.getSource('walk-path');
  if (pathSrc) {
    const line = coords.map((c) => [c.lng, c.lat]);
    pathSrc.setData(
      line.length >= 2
        ? {
          type: 'FeatureCollection',
          features: [{
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: line },
            properties: {},
          }],
        }
        : emptyFC(),
    );
  }
  setProgressLine(map, -1, null, coords);

  const key = places.map((p) => `${p.placeIndex}:${p.lng},${p.lat}:${(p.meetingIds || []).join(',')}`).join('|');
  const needRebuild = fittedKeyRef._markerKey !== key;

  if (needRebuild) {
    clearMarkers(markersRef);
    places.forEach((p, idx) => {
      if (!Number.isFinite(Number(p.lat)) || !Number.isFinite(Number(p.lng))) return;
      const role = idx === 0 ? 'start' : (places.length > 1 && idx === places.length - 1 ? 'end' : 'stop');
      let stackClick = 0;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `walk-pin walk-pin--${role}`;
      el.title = `Place ${p.placeIndex}`;
      el.setAttribute('aria-label', `Place ${p.placeIndex}`);
      el.innerHTML = pinHtml(role, p.placeIndex, !!p.hasLate, false);
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const ids = p.meetingIds || [];
        if (!ids.length) return;
        const id = ids[stackClick % ids.length];
        stackClick += 1;
        onSelectMeeting?.(id);
      });
      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([Number(p.lng), Number(p.lat)])
        .addTo(map);
      markersRef.current.push({
        placeIndex: p.placeIndex,
        marker,
        el,
        role,
        hasLate: !!p.hasLate,
        idx,
        selected: false,
      });
    });
    fittedKeyRef._markerKey = key;
  }

  if (travelerRef) {
    const tr = ensureTraveler(map, travelerRef);
    if (tr?.marker && coords[0]) {
      tr.marker.setLngLat([coords[0].lng, coords[0].lat]);
      hideTraveler(travelerRef);
    }
  }

  if (refit && coords.length) {
    const fitKey = places.map((p) => p.placeIndex).join('-');
    if (fittedKeyRef.current !== fitKey) {
      fittedKeyRef.current = fitKey;
      const bounds = new maplibregl.LngLatBounds();
      for (const c of coords) bounds.extend([c.lng, c.lat]);
      lockedZoomRef.current = null;
      map.setMinZoom(INDIA_MIN_ZOOM);
      map.setMaxZoom(18);
      try {
        map.fitBounds(bounds, {
          padding: { top: 56, right: 56, bottom: 72, left: 56 },
          maxZoom: coords.length === 1 ? 15 : 14.5,
          duration: 0,
        });
        map.once('idle', () => {
          let z = map.getZoom();
          if (coords.length === 1) z = Math.min(z ?? 15, 15);
          else z = Math.min(z ?? 14.5, 14.5);
          map.setZoom(z);
          lockedZoomRef.current = z;
          map.setMinZoom(z);
          map.setMaxZoom(z);
        });
      } catch { /* */ }
    }
  }
}
