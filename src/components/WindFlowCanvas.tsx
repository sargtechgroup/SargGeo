import { useEffect, useRef } from 'react';
import type L from 'leaflet';

interface WindPoint {
  lat: number;
  lng: number;
  u: number;
  v: number;
  speedKmh: number;
}

interface WindGrid {
  rows: number;
  cols: number;
  bounds: { south: number; west: number; north: number; east: number };
  points: WindPoint[];
}

interface Particle {
  x: number;
  y: number;
  age: number;
  maxAge: number;
}

function windColor(speedKmh: number): string {
  if (speedKmh < 10) return 'rgba(56, 189, 248, 0.9)'; // calm sky blue
  if (speedKmh < 25) return 'rgba(34, 197, 94, 0.92)'; // breezy emerald
  if (speedKmh < 45) return 'rgba(250, 204, 21, 0.95)'; // windy yellow
  if (speedKmh < 65) return 'rgba(249, 115, 22, 0.95)'; // strong orange
  return 'rgba(239, 68, 68, 0.98)'; // gale / storm red
}

export function WindFlowCanvas({
  map,
  enabled,
}: {
  map: L.Map | null;
  enabled: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gridRef = useRef<WindGrid | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !map || !enabled) {
      if (canvas) {
        const ctx = canvas.getContext('2d');
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
      gridRef.current = null;
      return;
    }

    let animId = 0;
    let fetchTimer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;
    let paused = false;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      canvas.width = parent.clientWidth;
      canvas.height = parent.clientHeight;
    };
    resize();

    const PARTICLE_COUNT = 180;
    const particles: Particle[] = [];
    const spawn = (): Particle => ({
      x: Math.random() * (canvas.width || 800),
      y: Math.random() * (canvas.height || 600),
      age: Math.floor(Math.random() * 60),
      maxAge: 55 + Math.floor(Math.random() * 55),
    });
    for (let i = 0; i < PARTICLE_COUNT; i++) particles.push(spawn());

    const fetchWindGrid = async () => {
      if (controller) controller.abort();
      controller = new AbortController();
      const b = map.getBounds();
      const south = Math.max(-78, b.getSouth());
      const north = Math.min(78, b.getNorth());
      const west = Math.max(-179, b.getWest());
      const east = Math.min(179, b.getEast());
      if (north <= south || east <= west) return;
      try {
        const resp = await fetch(
          `/api/v1/weather/wind-grid?south=${south.toFixed(3)}&west=${west.toFixed(3)}&north=${north.toFixed(3)}&east=${east.toFixed(3)}`,
          { signal: controller.signal }
        );
        if (!resp.ok) return;
        const data = (await resp.json()) as WindGrid;
        if (data?.points?.length === data.rows * data.cols) {
          gridRef.current = data;
        }
      } catch {
        // aborted or offline
      }
    };

    const scheduleFetch = () => {
      if (fetchTimer) clearTimeout(fetchTimer);
      fetchTimer = setTimeout(() => {
        paused = false;
        fetchWindGrid();
      }, 320);
    };

    const onMoveStart = () => {
      paused = true;
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    };

    const onMoveEnd = () => {
      resize();
      scheduleFetch();
    };

    map.on('movestart', onMoveStart);
    map.on('zoomstart', onMoveStart);
    map.on('moveend', onMoveEnd);
    map.on('zoomend', onMoveEnd);
    map.on('resize', resize);

    fetchWindGrid();

    const sampleWind = (nx: number, ny: number): { u: number; v: number; speed: number } | null => {
      const g = gridRef.current;
      if (!g || g.points.length < g.rows * g.cols) return null;
      const gx = Math.max(0, Math.min(1, nx)) * (g.cols - 1);
      // ny=0 is top (north), ny=1 is bottom (south); grid row 0 is south, row rows-1 is north
      const gy = (1 - Math.max(0, Math.min(1, ny))) * (g.rows - 1);
      const c0 = Math.floor(gx);
      const r0 = Math.floor(gy);
      const c1 = Math.min(g.cols - 1, c0 + 1);
      const r1 = Math.min(g.rows - 1, r0 + 1);
      const tx = gx - c0;
      const ty = gy - r0;

      const p00 = g.points[r0 * g.cols + c0];
      const p10 = g.points[r0 * g.cols + c1];
      const p01 = g.points[r1 * g.cols + c0];
      const p11 = g.points[r1 * g.cols + c1];
      if (!p00 || !p10 || !p01 || !p11) return null;

      const u =
        (p00.u * (1 - tx) + p10.u * tx) * (1 - ty) +
        (p01.u * (1 - tx) + p11.u * tx) * ty;
      const v =
        (p00.v * (1 - tx) + p10.v * tx) * (1 - ty) +
        (p01.v * (1 - tx) + p11.v * tx) * ty;
      const speed = Math.hypot(u, v);
      return { u, v, speed };
    };

    const tick = () => {
      const ctx = canvas.getContext('2d');
      if (ctx && !paused && canvas.width > 0 && canvas.height > 0 && gridRef.current) {
        // Softly fade previous trails without obscuring the map underneath
        ctx.globalCompositeOperation = 'destination-in';
        ctx.fillStyle = 'rgba(0, 0, 0, 0.87)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.globalCompositeOperation = 'source-over';
        ctx.lineCap = 'round';
        ctx.lineWidth = 2;

        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          const w = sampleWind(p.x / canvas.width, p.y / canvas.height);
          if (!w || p.age >= p.maxAge || p.x < 0 || p.x > canvas.width || p.y < 0 || p.y > canvas.height) {
            particles[i] = spawn();
            continue;
          }
          const scale = 0.085;
          const dx = w.u * scale;
          const dy = -w.v * scale; // north (+v) moves up (-y) on canvas
          const nx = p.x + dx;
          const ny = p.y + dy;

          ctx.beginPath();
          ctx.strokeStyle = windColor(w.speed);
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(nx, ny);
          ctx.stroke();

          p.x = nx;
          p.y = ny;
          p.age += 1;
        }
      }
      animId = requestAnimationFrame(tick);
    };

    animId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(animId);
      if (fetchTimer) clearTimeout(fetchTimer);
      if (controller) controller.abort();
      map.off('movestart', onMoveStart);
      map.off('zoomstart', onMoveStart);
      map.off('moveend', onMoveEnd);
      map.off('zoomend', onMoveEnd);
      map.off('resize', resize);
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [map, enabled]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 z-[360] pointer-events-none"
      aria-hidden="true"
    />
  );
}
