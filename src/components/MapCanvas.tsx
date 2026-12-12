import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import type {
  AppView,
  Area,
  BoundaryGeoJSON,
  MatchGrade,
  Road,
  StoredCard,
} from '../types';
import { getMasteryStatus } from '../engine/fsrs';
import type { ParsedCustomBoundary } from '../utils/geometry';

export interface LocateFeedback {
  clickedPoint: [number, number];
  nearestPoint: [number, number];
  distanceMeters: number;
}

interface MapCanvasProps {
  boundary: BoundaryGeoJSON;
  areas: Area[];
  visibleRoads: Road[];
  allRoadsById: Map<string, Road>;
  cards: Record<string, StoredCard>;
  view: AppView;
  selectedAreaIds: string[];
  activeRoad: Road | null;
  hideTargetHighlight?: boolean; // true during 'locate' before user clicks
  revealState: {
    revealed: boolean;
    grade?: MatchGrade;
    showHintNeighbor?: boolean;
  };
  locateFeedback: LocateFeedback | null;
  onMapClickLocate?: (lngLat: [number, number]) => void;
  onSelectRoad?: (road: Road | null) => void;
  selectedInspectRoad?: Road | null;
  showAreaLabels: boolean;
  showMasteryOverlay: boolean;
  mapTheme: 'light' | 'dark';
  exploreColorBy: 'tier' | 'mastery';
  customBoundary: ParsedCustomBoundary | null;
  focusBbox?: [number, number, number, number] | null;
  recenterSignal?: number;
}

const STYLE_URLS = {
  light: 'https://basemaps.cartocdn.com/gl/voyager-nolabels-gl-style/style.json',
  dark: 'https://basemaps.cartocdn.com/gl/dark-matter-nolabels-gl-style/style.json',
};

const BRISTOL_CENTER: [number, number] = [-2.592, 51.458];

const TIER_COLORS: Record<number, string> = {
  1: '#f59e0b', // amber
  2: '#38bdf8', // sky
  3: '#a78bfa', // violet
  4: '#94a3b8', // slate
};

const MASTERY_COLORS: Record<string, string> = {
  unseen: '#64748b',
  learning: '#f59e0b',
  review: '#38bdf8',
  mastered: '#10b981',
};

function stripAnyTextLayers(map: maplibregl.Map) {
  const style = map.getStyle();
  if (!style?.layers) return;
  for (const layer of style.layers) {
    if (layer.type === 'symbol' && !layer.id.startsWith('rm-')) {
      try {
        map.setLayoutProperty(layer.id, 'visibility', 'none');
      } catch {
        // ignore
      }
    }
  }
}

export function MapCanvas({
  boundary,
  areas,
  visibleRoads,
  allRoadsById,
  cards,
  view,
  selectedAreaIds,
  activeRoad,
  hideTargetHighlight = false,
  revealState,
  locateFeedback,
  onMapClickLocate,
  onSelectRoad,
  selectedInspectRoad,
  showAreaLabels,
  showMasteryOverlay,
  mapTheme,
  exploreColorBy,
  customBoundary,
  focusBbox,
  recenterSignal,
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [styleEpoch, setStyleEpoch] = useState(0);
  const mapReady = styleEpoch > 0;
  const [hoveredRoad, setHoveredRoad] = useState<{
    road: Road;
    x: number;
    y: number;
  } | null>(null);

  const onMapClickLocateRef = useRef(onMapClickLocate);
  onMapClickLocateRef.current = onMapClickLocate;
  const onSelectRoadRef = useRef(onSelectRoad);
  onSelectRoadRef.current = onSelectRoad;
  const viewRef = useRef(view);
  viewRef.current = view;
  const hideTargetRef = useRef(hideTargetHighlight);
  hideTargetRef.current = hideTargetHighlight;
  const allRoadsByIdRef = useRef(allRoadsById);
  allRoadsByIdRef.current = allRoadsById;

  // Build GeoJSON sources memoized
  const boundaryGeoJson = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: [boundary as GeoJSON.Feature],
    }),
    [boundary]
  );

  const areasGeoJson = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: areas.map((a) => ({
        type: 'Feature',
        properties: {
          id: a.id,
          name: a.name,
          color: a.color,
          selected: selectedAreaIds.length === 0 || selectedAreaIds.includes(a.id),
        },
        geometry: {
          type: 'Polygon',
          coordinates: a.polygon,
        },
      })),
    }),
    [areas, selectedAreaIds]
  );

  const areaLabelsGeoJson = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: areas.map((a) => ({
        type: 'Feature',
        properties: {
          id: a.id,
          name: a.name,
          selected: selectedAreaIds.length === 0 || selectedAreaIds.includes(a.id),
        },
        geometry: {
          type: 'Point',
          coordinates: a.center,
        },
      })),
    }),
    [areas, selectedAreaIds]
  );

  const roadsGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    const colorByMastery =
      (view === 'explore' && exploreColorBy === 'mastery') ||
      (view === 'quiz' && showMasteryOverlay);

    return {
      type: 'FeatureCollection',
      features: visibleRoads.map((r) => {
        const mastery = getMasteryStatus(cards[r.id]);
        const color = colorByMastery
          ? MASTERY_COLORS[mastery]
          : view === 'quiz'
          ? mapTheme === 'dark'
            ? '#475569'
            : '#94a3b8'
          : TIER_COLORS[r.tier];

        return {
          type: 'Feature',
          id: r.id,
          properties: {
            id: r.id,
            name: r.name,
            tier: r.tier,
            mastery,
            color,
            width: r.tier === 1 ? 3.5 : r.tier === 2 ? 2.5 : r.tier === 3 ? 1.8 : 1.4,
          },
          geometry: {
            type: 'MultiLineString',
            coordinates: r.coords,
          },
        };
      }),
    };
  }, [visibleRoads, cards, view, exploreColorBy, showMasteryOverlay, mapTheme]);

  const activeRoadGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    const target = view === 'quiz' ? activeRoad : selectedInspectRoad ?? null;
    if (!target || (view === 'quiz' && hideTargetHighlight && !revealState.revealed)) {
      return { type: 'FeatureCollection', features: [] };
    }

    let stroke = '#f59e0b';
    let casing = '#78350f';
    if (view === 'quiz' && revealState.revealed) {
      if (revealState.grade === 'exact') {
        stroke = '#10b981';
        casing = '#064e3b';
      } else if (revealState.grade === 'close' || revealState.grade === 'partial') {
        stroke = '#fbbf24';
        casing = '#78350f';
      } else {
        stroke = '#f43f5e';
        casing = '#881337';
      }
    } else if (view !== 'quiz') {
      stroke = '#38bdf8';
      casing = '#0c4a6e';
    }

    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            id: target.id,
            name: target.name,
            stroke,
            casing,
          },
          geometry: {
            type: 'MultiLineString',
            coordinates: target.coords,
          },
        },
      ],
    };
  }, [
    view,
    activeRoad,
    selectedInspectRoad,
    hideTargetHighlight,
    revealState.revealed,
    revealState.grade,
  ]);

  const contextNeighborsGeoJson = useMemo<{
    lines: GeoJSON.FeatureCollection;
    labels: GeoJSON.FeatureCollection;
  }>(() => {
    const empty = {
      lines: { type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection,
      labels: { type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection,
    };

    const target = view === 'quiz' ? activeRoad : selectedInspectRoad ?? null;
    if (!target) return empty;

    const showAllNeighbors =
      (view === 'quiz' && revealState.revealed) || view === 'explore';
    const showHintOnly =
      view === 'quiz' && !revealState.revealed && Boolean(revealState.showHintNeighbor);

    if (!showAllNeighbors && !showHintOnly) return empty;

    const neighborRoads = target.neighbors
      .map((id) => allRoadsById.get(id))
      .filter((r): r is Road => Boolean(r));

    const chosen = showHintOnly ? neighborRoads.slice(0, 1) : neighborRoads.slice(0, 4);

    const lineFeatures: GeoJSON.Feature[] = chosen.map((r) => ({
      type: 'Feature',
      properties: { name: r.name },
      geometry: { type: 'MultiLineString', coordinates: r.coords },
    }));

    const labelFeatures: GeoJSON.Feature[] = chosen.map((r) => ({
      type: 'Feature',
      properties: { name: r.name, isTarget: false },
      geometry: { type: 'Point', coordinates: r.center },
    }));

    // Also label the target road itself when revealed or inspecting in Explore
    if (showAllNeighbors) {
      labelFeatures.push({
        type: 'Feature',
        properties: { name: target.name, isTarget: true },
        geometry: { type: 'Point', coordinates: target.center },
      });
    }

    return {
      lines: { type: 'FeatureCollection', features: lineFeatures },
      labels: { type: 'FeatureCollection', features: labelFeatures },
    };
  }, [
    view,
    activeRoad,
    selectedInspectRoad,
    revealState.revealed,
    revealState.showHintNeighbor,
    allRoadsById,
  ]);

  const locateFeedbackGeoJson = useMemo<{
    line: GeoJSON.FeatureCollection;
    point: GeoJSON.FeatureCollection;
  }>(() => {
    if (!locateFeedback) {
      return {
        line: { type: 'FeatureCollection', features: [] },
        point: { type: 'FeatureCollection', features: [] },
      };
    }
    return {
      line: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: [locateFeedback.clickedPoint, locateFeedback.nearestPoint],
            },
          },
        ],
      },
      point: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'Point',
              coordinates: locateFeedback.clickedPoint,
            },
          },
        ],
      },
    };
  }, [locateFeedback]);

  // Helper to ensure our custom sources and layers are installed on any loaded style
  const ensureCustomLayers = (map: maplibregl.Map) => {
    stripAnyTextLayers(map);

    if (!map.getSource('rm-boundary')) {
      map.addSource('rm-boundary', { type: 'geojson', data: boundaryGeoJson });
    }
    if (!map.getSource('rm-custom-boundary')) {
      map.addSource('rm-custom-boundary', {
        type: 'geojson',
        data: customBoundary?.featureCollection ?? { type: 'FeatureCollection', features: [] },
      });
    }
    if (!map.getSource('rm-areas')) {
      map.addSource('rm-areas', { type: 'geojson', data: areasGeoJson });
    }
    if (!map.getSource('rm-area-labels')) {
      map.addSource('rm-area-labels', { type: 'geojson', data: areaLabelsGeoJson });
    }
    if (!map.getSource('rm-roads')) {
      map.addSource('rm-roads', { type: 'geojson', data: roadsGeoJson });
    }
    if (!map.getSource('rm-neighbors')) {
      map.addSource('rm-neighbors', { type: 'geojson', data: contextNeighborsGeoJson.lines });
    }
    if (!map.getSource('rm-active')) {
      map.addSource('rm-active', { type: 'geojson', data: activeRoadGeoJson });
    }
    if (!map.getSource('rm-neighbor-labels')) {
      map.addSource('rm-neighbor-labels', {
        type: 'geojson',
        data: contextNeighborsGeoJson.labels,
      });
    }
    if (!map.getSource('rm-locate-line')) {
      map.addSource('rm-locate-line', { type: 'geojson', data: locateFeedbackGeoJson.line });
    }
    if (!map.getSource('rm-locate-point')) {
      map.addSource('rm-locate-point', { type: 'geojson', data: locateFeedbackGeoJson.point });
    }

    if (!map.getLayer('rm-areas-fill')) {
      map.addLayer({
        id: 'rm-areas-fill',
        type: 'fill',
        source: 'rm-areas',
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': 0.08,
        },
      });
    }

    if (!map.getLayer('rm-areas-line')) {
      map.addLayer({
        id: 'rm-areas-line',
        type: 'line',
        source: 'rm-areas',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 1.2,
          'line-opacity': 0.35,
          'line-dasharray': [3, 2],
        },
      });
    }

    if (!map.getLayer('rm-boundary-line')) {
      map.addLayer({
        id: 'rm-boundary-line',
        type: 'line',
        source: 'rm-boundary',
        paint: {
          'line-color': '#06b6d4',
          'line-width': 2.5,
          'line-opacity': 0.85,
        },
      });
    }

    if (!map.getLayer('rm-custom-boundary-fill')) {
      map.addLayer({
        id: 'rm-custom-boundary-fill',
        type: 'fill',
        source: 'rm-custom-boundary',
        paint: {
          'fill-color': '#ec4899',
          'fill-opacity': 0.1,
        },
      });
    }

    if (!map.getLayer('rm-custom-boundary-line')) {
      map.addLayer({
        id: 'rm-custom-boundary-line',
        type: 'line',
        source: 'rm-custom-boundary',
        paint: {
          'line-color': '#ec4899',
          'line-width': 3,
          'line-dasharray': [4, 3],
        },
      });
    }

    // Road network layer + invisible wider hit area for smooth clicking/hovering
    if (!map.getLayer('rm-roads-line')) {
      map.addLayer({
        id: 'rm-roads-line',
        type: 'line',
        source: 'rm-roads',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['get', 'width'],
          'line-opacity': 0.72,
        },
      });
    }

    if (!map.getLayer('rm-roads-hit')) {
      const isCoarsePointer =
        typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
      map.addLayer({
        id: 'rm-roads-hit',
        type: 'line',
        source: 'rm-roads',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': isCoarsePointer ? 22 : 14,
          'line-opacity': 0,
        },
      });
    }

    if (!map.getLayer('rm-neighbors-line')) {
      map.addLayer({
        id: 'rm-neighbors-line',
        type: 'line',
        source: 'rm-neighbors',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#38bdf8',
          'line-width': 4,
          'line-opacity': 0.7,
        },
      });
    }

    if (!map.getLayer('rm-active-glow')) {
      map.addLayer({
        id: 'rm-active-glow',
        type: 'line',
        source: 'rm-active',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'stroke'],
          'line-width': 14,
          'line-opacity': 0.28,
          'line-blur': 6,
        },
      });
    }

    if (!map.getLayer('rm-active-casing')) {
      map.addLayer({
        id: 'rm-active-casing',
        type: 'line',
        source: 'rm-active',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'casing'],
          'line-width': 8.5,
          'line-opacity': 0.95,
        },
      });
    }

    if (!map.getLayer('rm-active-core')) {
      map.addLayer({
        id: 'rm-active-core',
        type: 'line',
        source: 'rm-active',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'stroke'],
          'line-width': 5,
          'line-opacity': 1,
        },
      });
    }

    if (!map.getLayer('rm-locate-line-layer')) {
      map.addLayer({
        id: 'rm-locate-line-layer',
        type: 'line',
        source: 'rm-locate-line',
        paint: {
          'line-color': '#f43f5e',
          'line-width': 2.5,
          'line-dasharray': [3, 3],
        },
      });
    }

    if (!map.getLayer('rm-locate-point-layer')) {
      map.addLayer({
        id: 'rm-locate-point-layer',
        type: 'circle',
        source: 'rm-locate-point',
        paint: {
          'circle-radius': 7,
          'circle-color': '#f43f5e',
          'circle-stroke-width': 2.5,
          'circle-stroke-color': '#ffffff',
        },
      });
    }

    if (!map.getLayer('rm-area-labels-layer')) {
      map.addLayer({
        id: 'rm-area-labels-layer',
        type: 'symbol',
        source: 'rm-area-labels',
        layout: {
          'text-field': ['get', 'name'],
          'text-size': 11,
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.08,
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': mapTheme === 'dark' ? '#cbd5e1' : '#334155',
          'text-halo-color': mapTheme === 'dark' ? '#0f172a' : '#f8fafc',
          'text-halo-width': 1.8,
          'text-opacity': 0.85,
        },
      });
    }

    if (!map.getLayer('rm-neighbor-labels-layer')) {
      map.addLayer({
        id: 'rm-neighbor-labels-layer',
        type: 'symbol',
        source: 'rm-neighbor-labels',
        layout: {
          'text-field': ['get', 'name'],
          'text-size': ['case', ['get', 'isTarget'], 13, 11],
          'text-offset': [0, -1],
          'text-allow-overlap': true,
        },
        paint: {
          'text-color': ['case', ['get', 'isTarget'], '#fef3c7', '#e0f2fe'],
          'text-halo-color': '#0f172a',
          'text-halo-width': 2.2,
        },
      });
    }
  };

  // Initialize MapLibre once
  useEffect(() => {
    if (!containerRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE_URLS[mapTheme],
      center: BRISTOL_CENTER,
      zoom: 12.6,
      minZoom: 11,
      maxZoom: 18,
      attributionControl: { compact: true },
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');

    map.on('style.load', () => {
      ensureCustomLayers(map);
      setStyleEpoch((n) => n + 1);
    });

    map.on('mousemove', 'rm-roads-hit', (e) => {
      if (viewRef.current === 'quiz') {
        map.getCanvas().style.cursor = hideTargetRef.current ? 'crosshair' : '';
        return;
      }
      // Skip hover tooltips on coarse touch screens so they never stick after a tap
      if (typeof window !== 'undefined' && !window.matchMedia('(pointer: fine)').matches) {
        return;
      }
      map.getCanvas().style.cursor = 'pointer';
      const feat = e.features?.[0];
      const id = feat?.properties?.id as string | undefined;
      if (id) {
        const road = allRoadsByIdRef.current.get(id);
        if (road) {
          setHoveredRoad({ road, x: e.point.x, y: e.point.y });
        }
      }
    });

    map.on('mouseleave', 'rm-roads-hit', () => {
      map.getCanvas().style.cursor =
        viewRef.current === 'quiz' && hideTargetRef.current ? 'crosshair' : '';
      setHoveredRoad(null);
    });

    map.on('click', (e) => {
      if (viewRef.current === 'quiz' && hideTargetRef.current && onMapClickLocateRef.current) {
        onMapClickLocateRef.current([e.lngLat.lng, e.lngLat.lat]);
        return;
      }
      if (viewRef.current !== 'quiz' && onSelectRoadRef.current) {
        const feats = map.queryRenderedFeatures(e.point, { layers: ['rm-roads-hit'] });
        const id = feats[0]?.properties?.id as string | undefined;
        if (id) {
          onSelectRoadRef.current(allRoadsByIdRef.current.get(id) ?? null);
        } else {
          onSelectRoadRef.current(null);
        }
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    resizeObserver.observe(containerRef.current);

    mapRef.current = map;
    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch basemap theme cleanly
  const prevThemeRef = useRef(mapTheme);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || prevThemeRef.current === mapTheme) return;
    prevThemeRef.current = mapTheme;
    setStyleEpoch(0);
    map.setStyle(STYLE_URLS[mapTheme]);
  }, [mapTheme]);

  // Sync GeoJSON data & dynamic layer styles whenever state updates.
  // Note: Do NOT gate on `map.isStyleLoaded()` because MapLibre returns false
  // whenever basemap vector tiles are actively streaming (e.g. during fitBounds
  // or New Session), which would drop GeoJSON setData() updates!
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !map.getStyle()) return;

    ensureCustomLayers(map);

    (map.getSource('rm-boundary') as maplibregl.GeoJSONSource | undefined)?.setData(boundaryGeoJson);
    (map.getSource('rm-custom-boundary') as maplibregl.GeoJSONSource | undefined)?.setData(
      customBoundary?.featureCollection ?? { type: 'FeatureCollection', features: [] }
    );
    (map.getSource('rm-areas') as maplibregl.GeoJSONSource | undefined)?.setData(areasGeoJson);
    (map.getSource('rm-area-labels') as maplibregl.GeoJSONSource | undefined)?.setData(
      areaLabelsGeoJson
    );
    (map.getSource('rm-roads') as maplibregl.GeoJSONSource | undefined)?.setData(roadsGeoJson);
    (map.getSource('rm-active') as maplibregl.GeoJSONSource | undefined)?.setData(activeRoadGeoJson);
    (map.getSource('rm-neighbors') as maplibregl.GeoJSONSource | undefined)?.setData(
      contextNeighborsGeoJson.lines
    );
    (map.getSource('rm-neighbor-labels') as maplibregl.GeoJSONSource | undefined)?.setData(
      contextNeighborsGeoJson.labels
    );
    (map.getSource('rm-locate-line') as maplibregl.GeoJSONSource | undefined)?.setData(
      locateFeedbackGeoJson.line
    );
    (map.getSource('rm-locate-point') as maplibregl.GeoJSONSource | undefined)?.setData(
      locateFeedbackGeoJson.point
    );

    // Layer visual tuning by view
    const isInspector = view === 'inspector';
    const isQuiz = view === 'quiz';

    map.setPaintProperty(
      'rm-areas-fill',
      'fill-opacity',
      isInspector ? 0.22 : isQuiz ? ['case', ['get', 'selected'], 0.04, 0] : 0.07
    );
    map.setPaintProperty(
      'rm-areas-line',
      'line-opacity',
      isInspector ? 0.85 : isQuiz ? ['case', ['get', 'selected'], 0.35, 0.08] : 0.3
    );
    map.setPaintProperty(
      'rm-roads-line',
      'line-opacity',
      isQuiz ? (showMasteryOverlay ? 0.6 : 0.35) : 0.8
    );
    map.setLayoutProperty(
      'rm-area-labels-layer',
      'visibility',
      showAreaLabels || isInspector ? 'visible' : 'none'
    );

    map.getCanvas().style.cursor = isQuiz && hideTargetHighlight ? 'crosshair' : '';
  }, [
    styleEpoch,
    mapReady,
    boundaryGeoJson,
    customBoundary,
    areasGeoJson,
    areaLabelsGeoJson,
    roadsGeoJson,
    activeRoadGeoJson,
    contextNeighborsGeoJson,
    locateFeedbackGeoJson,
    view,
    showAreaLabels,
    showMasteryOverlay,
    hideTargetHighlight,
    mapTheme,
  ]);

  // Helper to compute safe container-relative padding on both mobile & desktop viewports
  const getMapPadding = (map: maplibregl.Map, variant: 'quiz' | 'overview') => {
    const el = map.getContainer();
    const w = el.clientWidth || window.innerWidth;
    const h = el.clientHeight || window.innerHeight;
    const isNarrow = w < 768;

    if (variant === 'quiz') {
      return {
        top: isNarrow ? 74 : 56,
        bottom: isNarrow ? Math.min(275, Math.round(h * 0.44)) : Math.min(235, Math.round(h * 0.34)),
        left: isNarrow ? 24 : Math.min(64, Math.round(w * 0.08)),
        right: isNarrow ? 24 : Math.min(64, Math.round(w * 0.08)),
      };
    }

    return {
      top: isNarrow ? 74 : 52,
      bottom: isNarrow ? Math.min(110, Math.round(h * 0.16)) : 56,
      left: isNarrow ? 24 : Math.min(64, Math.round(w * 0.08)),
      right: isNarrow ? 24 : Math.min(64, Math.round(w * 0.08)),
    };
  };

  // Camera framing on active quiz road or area bbox change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (view === 'quiz' && activeRoad && !hideTargetHighlight) {
      const [minLng, minLat, maxLng, maxLat] = activeRoad.bbox;
      // Add comfortable context buffer around short streets so the user can see surrounding landmarks
      const spanLng = Math.max(maxLng - minLng, 0.0075);
      const spanLat = Math.max(maxLat - minLat, 0.0048);
      const cx = (minLng + maxLng) / 2;
      const cy = (minLat + maxLat) / 2;

      map.fitBounds(
        [
          [cx - spanLng * 0.9, cy - spanLat * 0.9],
          [cx + spanLng * 0.9, cy + spanLat * 0.9],
        ],
        {
          padding: getMapPadding(map, 'quiz'),
          duration: 650,
          maxZoom: 16.2,
        }
      );
      return;
    }

    if (focusBbox) {
      map.fitBounds(
        [
          [focusBbox[0], focusBbox[1]],
          [focusBbox[2], focusBbox[3]],
        ],
        {
          padding: getMapPadding(map, 'overview'),
          duration: 650,
          maxZoom: 15.2,
        }
      );
    }
  }, [mapReady, view, activeRoad, hideTargetHighlight, focusBbox, recenterSignal]);

  // Zoom out slightly when hint 1 is revealed in quiz mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || view !== 'quiz' || !revealState.showHintNeighbor || !activeRoad) {
      return;
    }
    const [minLng, minLat, maxLng, maxLat] = activeRoad.bbox;
    const spanLng = Math.max(maxLng - minLng, 0.014);
    const spanLat = Math.max(maxLat - minLat, 0.009);
    const cx = (minLng + maxLng) / 2;
    const cy = (minLat + maxLat) / 2;
    map.fitBounds(
      [
        [cx - spanLng, cy - spanLat],
        [cx + spanLng, cy + spanLat],
      ],
      {
        padding: getMapPadding(map, 'quiz'),
        duration: 500,
        maxZoom: 15.0,
      }
    );
  }, [mapReady, view, revealState.showHintNeighbor, activeRoad]);

  return (
    <div className="relative h-full w-full touch-none">
      <div ref={containerRef} className="h-full w-full" />

      {/* Explore / Inspector Hover Tooltip (desktop fine-pointer only) */}
      {hoveredRoad && view !== 'quiz' && (
        <div
          className="pointer-events-none absolute z-30 rounded-lg border border-slate-700/80 bg-slate-900/95 px-3 py-2 text-xs shadow-xl backdrop-blur-md"
          style={{ left: hoveredRoad.x + 14, top: hoveredRoad.y + 14 }}
        >
          <div className="font-semibold text-slate-100">{hoveredRoad.road.name}</div>
          <div className="mt-0.5 flex items-center gap-2 text-slate-400">
            <span>Tier {hoveredRoad.road.tier}</span>
            <span>•</span>
            <span>{hoveredRoad.road.lengthMeters}m</span>
            {hoveredRoad.road.isBridge && (
              <>
                <span>•</span>
                <span className="text-cyan-300">Bridge</span>
              </>
            )}
            {hoveredRoad.road.isPedestrian && (
              <>
                <span>•</span>
                <span className="text-amber-300">Pedestrian</span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
