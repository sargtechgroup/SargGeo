import { useState } from 'react';
import { Terminal, Play, Copy, Check, Server, CheckCircle2 } from 'lucide-react';
import { transformCoord } from '../engine/crsTransform.ts';

type SnippetLang = 'curl' | 'python' | 'javascript';

const ENDPOINTS = [
  {
    method: 'POST',
    path: '/api/v1/convert',
    summary: 'Convert GeoJSON/GIS payloads to Clean CSV, WKT, or reprojected GeoJSON',
  },
  {
    method: 'POST',
    path: '/api/v1/transform',
    summary: 'Transform single or batch coordinates between any of 7,000+ CRS',
  },
  {
    method: 'GET',
    path: '/api/v1/formats',
    summary: 'List all 126 supported GIS vector, CAD, GPS, table, and raster formats',
  },
  {
    method: 'GET',
    path: '/api/v1/crs',
    summary: 'Search supported coordinate reference systems by EPSG code, name, or region',
  },
  {
    method: 'GET',
    path: '/api/v1/health',
    summary: 'Check API service status and engine capabilities',
  },
];

const SNIPPETS: Record<SnippetLang, string> = {
  curl: `curl -X POST http://localhost:3001/api/v1/transform \\
  -H "Content-Type: application/json" \\
  -d '{
    "from": "EPSG:4326",
    "to": "EPSG:3857",
    "coordinates": [14.4378, 50.0755]
  }'`,
  python: `import requests

resp = requests.post(
    "http://localhost:3001/api/v1/convert",
    json={
        "targetFormat": "csv",
        "sourceCrs": "EPSG:4326",
        "targetCrs": "EPSG:3035",
        "geojson": {
            "type": "FeatureCollection",
            "features": [{
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [14.4378, 50.0755]},
                "properties": {"name": "Prague GeoCenter"}
            }]
        }
    }
)
print(resp.text)`,
  javascript: `const res = await fetch('/api/v1/transform', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    from: 'EPSG:4326',
    to: 'EPSG:27700',
    coordinates: [-0.1276, 51.5072],
  }),
});
const data = await res.json();
console.log(data.output);`,
};

export function ApiDocsPlayground() {
  const [lang, setLang] = useState<SnippetLang>('curl');
  const [copied, setCopied] = useState(false);
  const [responseText, setResponseText] = useState<string>('');
  const [running, setRunning] = useState(false);
  const [sourceMode, setSourceMode] = useState<'server' | 'local' | null>(null);

  const handleCopy = () => {
    navigator.clipboard.writeText(SNIPPETS[lang]);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const runLiveTest = async () => {
    setRunning(true);
    const payload = {
      from: 'EPSG:4326',
      to: 'EPSG:3857',
      coordinates: [14.4378, 50.0755],
    };
    try {
      const res = await fetch('/api/v1/transform', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setSourceMode('server');
      setResponseText(JSON.stringify(json, null, 2));
    } catch {
      // Fallback to client-side engine preview if API server is not started
      const out = transformCoord(payload.coordinates, payload.from, payload.to);
      setSourceMode('local');
      setResponseText(
        JSON.stringify(
          {
            ...payload,
            output: out,
            note: 'Simulated locally (start Express API with `npm run dev:api` to query live server)',
          },
          null,
          2
        )
      );
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Endpoints List */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center">
              <Server className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900">My GeoCenter REST API</h3>
              <p className="text-xs text-slate-500">Automate batch conversions &amp; CRS transforms</p>
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {ENDPOINTS.map((ep) => (
              <div key={ep.path} className="py-3 space-y-1">
                <div className="flex items-center gap-2">
                  <span
                    className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded ${
                      ep.method === 'POST'
                        ? 'bg-sky-100 text-sky-700'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {ep.method}
                  </span>
                  <code className="font-mono text-xs font-semibold text-slate-900">
                    {ep.path}
                  </code>
                </div>
                <p className="text-xs text-slate-600">{ep.summary}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Code Playground */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col">
          <div className="px-4 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-sky-400" />
              <span className="text-xs font-semibold">API Quickstart &amp; Live Playground</span>
            </div>
            <div className="flex items-center gap-1">
              {(['curl', 'python', 'javascript'] as SnippetLang[]).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setLang(l)}
                  className={`px-2.5 py-1 rounded-md text-xs font-mono transition ${
                    lang === l
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {l}
                </button>
              ))}
              <button
                type="button"
                onClick={handleCopy}
                className="ml-2 p-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300"
                title="Copy code"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <pre className="p-5 bg-slate-950 text-sky-100 text-xs font-mono overflow-x-auto leading-relaxed">
            {SNIPPETS[lang]}
          </pre>

          <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              Test <code className="font-mono text-sky-700">POST /api/v1/transform</code> (Prague WGS 84 → Pseudo-Mercator)
            </div>
            <button
              type="button"
              onClick={runLiveTest}
              disabled={running}
              className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm"
            >
              <Play className="w-3.5 h-3.5" />
              {running ? 'Running...' : 'Run Live Request'}
            </button>
          </div>

          {responseText && (
            <div className="p-4 border-t border-slate-200 bg-white space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                200 OK {sourceMode === 'server' ? '(Express API Server)' : '(Local Engine Preview)'}
              </div>
              <pre className="rounded-xl bg-slate-900 text-emerald-300 p-4 text-xs font-mono overflow-x-auto">
                {responseText}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
