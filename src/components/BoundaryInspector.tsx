import { useMemo, useState } from 'react';
import { Copy, Check, Upload, Trash2, ExternalLink, MapPin } from 'lucide-react';
import type { Area, BoundaryGeoJSON, Road } from '../types';
import {
  parseCustomGeoJson,
  roadInsidePolygons,
  type ParsedCustomBoundary,
} from '../utils/geometry';

interface BoundaryInspectorProps {
  boundary: BoundaryGeoJSON;
  areas: Area[];
  roads: Road[];
  customBoundary: ParsedCustomBoundary | null;
  onSetCustomBoundary: (parsed: ParsedCustomBoundary | null) => void;
  onFocusArea: (area: Area) => void;
}

export function BoundaryInspector({
  boundary,
  areas,
  roads,
  customBoundary,
  onSetCustomBoundary,
  onFocusArea,
}: BoundaryInspectorProps) {
  const [pasteValue, setPasteValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const comparison = useMemo(() => {
    if (!customBoundary) return null;
    let inBoth = 0;
    let onlyOurs = 0;
    const sampleExcluded: Road[] = [];

    for (const r of roads) {
      if (roadInsidePolygons(r, customBoundary.polygons)) {
        inBoth++;
      } else {
        onlyOurs++;
        if (r.tier <= 2 && sampleExcluded.length < 6) {
          sampleExcluded.push(r);
        }
      }
    }
    return { inBoth, onlyOurs, sampleExcluded };
  }, [customBoundary, roads]);

  const handleParse = (text: string) => {
    setError(null);
    if (!text.trim()) {
      onSetCustomBoundary(null);
      return;
    }
    try {
      const parsed = parseCustomGeoJson(text);
      onSetCustomBoundary(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid GeoJSON');
    }
  };

  const handleFileUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '');
      setPasteValue(text);
      handleParse(text);
    };
    reader.readAsText(file);
  };

  const handleCopyDraft = async () => {
    const fc = {
      type: 'FeatureCollection',
      features: [boundary],
    };
    await navigator.clipboard.writeText(JSON.stringify(fc, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleLoadOriginalDraft = async () => {
    setError(null);
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}data/draft-v1-boundary.geojson`);
      if (!res.ok) throw new Error('Original draft GeoJSON not found');
      const text = await res.text();
      setPasteValue(text);
      const parsed = parseCustomGeoJson(text);
      onSetCustomBoundary(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load original draft');
    }
  };

  return (
    <div className="space-y-4">
      {/* Draft Summary */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-cyan-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              Active Study Boundary
            </h3>
          </div>
          <button
            onClick={handleCopyDraft}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
            title="Copy boundary GeoJSON to paste into geojson.io"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            {copied ? 'Copied!' : 'Copy GeoJSON'}
          </button>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-slate-950/70 p-2">
            <div className="text-lg font-bold text-slate-100">{roads.length}</div>
            <div className="text-[10px] uppercase tracking-wide text-slate-400">Roads</div>
          </div>
          <div className="rounded-lg bg-slate-950/70 p-2">
            <div className="text-lg font-bold text-cyan-300">
              {roads.filter((r) => r.isBridge).length}
            </div>
            <div className="text-[10px] uppercase tracking-wide text-slate-400">Bridges</div>
          </div>
          <div className="rounded-lg bg-slate-950/70 p-2">
            <div className="text-lg font-bold text-amber-300">
              {roads.filter((r) => r.isPedestrian).length}
            </div>
            <div className="text-[10px] uppercase tracking-wide text-slate-400">Pedestrian</div>
          </div>
        </div>

        <p className="mt-2.5 text-[11px] leading-relaxed text-slate-400">
          Built from <code className="text-cyan-300">independent_area_poly.json</code> with an 85m
          perimeter main-road buffer so boundary arteries (Portway, Upper Belgrave Rd, Kellaway Ave,
          Muller Rd, Church Rd, Bath Rd, Wells Rd, Winterstoke Rd) are included cleanly.
        </p>
      </div>

      {/* Compare Another Boundary */}
      <div className="rounded-xl border border-pink-500/30 bg-slate-900/70 p-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-pink-500" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-pink-200">
              Compare Overlay
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleLoadOriginalDraft}
              className="rounded border border-pink-500/40 bg-pink-500/15 px-2 py-0.5 text-[10px] font-semibold text-pink-200 hover:bg-pink-500/25"
            >
              Load AI Draft
            </button>
            <a
              href="https://geojson.io/#map=12.4/51.458/-2.592"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-pink-300 hover:text-pink-200"
            >
              geojson.io <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        <p className="mt-1.5 text-[11px] text-slate-400">
          Draw a polygon on geojson.io, then paste or upload it below to overlay it in magenta
          against our cyan draft.
        </p>

        <textarea
          value={pasteValue}
          onChange={(e) => setPasteValue(e.target.value)}
          placeholder='Paste GeoJSON here (e.g. {"type":"FeatureCollection",...})'
          rows={3}
          className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950/90 p-2 font-mono text-[11px] text-slate-200 placeholder:text-slate-500 focus:border-pink-400 focus:outline-none"
        />

        {error && <div className="mt-1.5 text-[11px] text-rose-400">{error}</div>}

        <div className="mt-2 flex items-center gap-2">
          <button
            onClick={() => handleParse(pasteValue)}
            className="flex-1 rounded-lg bg-pink-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-pink-500"
          >
            Overlay GeoJSON
          </button>

          <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700">
            <Upload className="h-3.5 w-3.5" />
            File
            <input
              type="file"
              accept=".geojson,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFileUpload(file);
              }}
            />
          </label>

          {customBoundary && (
            <button
              onClick={() => {
                setPasteValue('');
                setError(null);
                onSetCustomBoundary(null);
              }}
              className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 hover:text-rose-300"
              title="Clear overlay"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {comparison && (
          <div className="mt-3 rounded-lg border border-pink-500/20 bg-slate-950/70 p-2.5 text-xs">
            <div className="flex justify-between text-slate-300">
              <span>Inside both boundaries:</span>
              <span className="font-semibold text-emerald-300">{comparison.inBoth} roads</span>
            </div>
            <div className="mt-1 flex justify-between text-slate-300">
              <span>Outside your polygon:</span>
              <span className="font-semibold text-amber-300">{comparison.onlyOurs} roads</span>
            </div>
            {comparison.sampleExcluded.length > 0 && (
              <div className="mt-2 border-t border-slate-800 pt-2 text-[11px] text-slate-400">
                <span className="text-slate-300">Key roads excluded by yours: </span>
                {comparison.sampleExcluded.map((r) => r.name).join(', ')}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Neighbourhood Breakdown */}
      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
          20 Neighbourhood Zones (Click to Zoom)
        </h3>
        <div className="space-y-1">
          {areas.map((area) => (
            <button
              key={area.id}
              onClick={() => onFocusArea(area)}
              className="flex w-full items-center justify-between rounded-lg border border-slate-800/70 bg-slate-900/50 px-2.5 py-1.5 text-left text-xs transition hover:border-slate-700 hover:bg-slate-800/70"
            >
              <div className="flex items-center gap-2 truncate">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-sm"
                  style={{ backgroundColor: area.color }}
                />
                <span className="truncate font-medium text-slate-200">{area.name}</span>
              </div>
              <div className="flex shrink-0 items-center gap-2 text-[11px] text-slate-400">
                <span className="text-amber-300/90">T1:{area.counts.t1}</span>
                <span className="text-sky-300/90">T2:{area.counts.t2}</span>
                <span className="font-semibold text-slate-300">{area.counts.total}</span>
                <MapPin className="h-3 w-3 text-slate-500" />
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
