import { useMemo, useState } from 'react';

interface Props {
  data: [number, number][];
  yLabel: string;
  /** Format a y value for ticks and tooltips. */
  fmt?: (v: number) => string;
}

const W = 560, H = 220, M = { l: 56, r: 16, t: 12, b: 32 };

/** Log-scale line chart of exploitability vs iterations, with a hover crosshair. */
export function ConvergenceChart({ data, yLabel, fmt = (v) => v.toPrecision(2) }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = data.filter(([, y]) => y > 0);
  const geo = useMemo(() => {
    if (pts.length < 2) return null;
    const xMax = pts[pts.length - 1][0], xMin = pts[0][0];
    const ys = pts.map((p) => p[1]);
    const lo = Math.floor(Math.log10(Math.min(...ys))), hi = Math.ceil(Math.log10(Math.max(...ys)));
    const x = (v: number) => M.l + ((v - xMin) / Math.max(xMax - xMin, 1)) * (W - M.l - M.r);
    const y = (v: number) => M.t + ((hi - Math.log10(v)) / Math.max(hi - lo, 1)) * (H - M.t - M.b);
    const ticks: number[] = [];
    const step = Math.max(1, Math.ceil((hi - lo) / 6));
    for (let e = lo; e <= hi; e += step) ticks.push(e);
    const xticks = [xMin, Math.round((xMin + xMax) / 2), xMax];
    return { x, y, ticks, xticks, path: pts.map(([a, b], i) => `${i ? 'L' : 'M'}${x(a).toFixed(1)},${y(b).toFixed(1)}`).join('') };
  }, [pts]);
  if (!geo) return <div className="sub">データ待ち…</div>;
  const hp = hover !== null ? pts[hover] : null;

  return (
    <div className="chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${yLabel} by iteration, log scale`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          let best = 0;
          pts.forEach(([a], i) => { if (Math.abs(geo.x(a) - px) < Math.abs(geo.x(pts[best][0]) - px)) best = i; });
          setHover(best);
        }}
      >
        <g className="grid">
          {geo.ticks.map((e) => <line key={e} x1={M.l} x2={W - M.r} y1={geo.y(10 ** e)} y2={geo.y(10 ** e)} />)}
        </g>
        <g className="axis">
          {geo.ticks.map((e) => <text key={e} x={M.l - 8} y={geo.y(10 ** e) + 4} textAnchor="end">{fmt(10 ** e)}</text>)}
          {geo.xticks.map((v) => <text key={v} x={geo.x(v)} y={H - 10} textAnchor="middle">{v.toLocaleString()}</text>)}
        </g>
        <path d={geo.path} fill="none" stroke="var(--series-1)" strokeWidth={2} strokeLinejoin="round" />
        {hp && (
          <g>
            <line x1={geo.x(hp[0])} x2={geo.x(hp[0])} y1={M.t} y2={H - M.b} stroke="var(--text-muted)" strokeDasharray="3 3" />
            <circle cx={geo.x(hp[0])} cy={geo.y(hp[1])} r={4.5} fill="var(--series-1)" stroke="var(--surface-1)" strokeWidth={2} />
            <g transform={`translate(${Math.min(geo.x(hp[0]) + 8, W - 150)},${M.t + 4})`}>
              <rect width={142} height={38} rx={6} fill="#0b0c0e" stroke="var(--border)" />
              <text x={8} y={15} fill="var(--text-secondary)" fontSize={11}>iteration {hp[0].toLocaleString()}</text>
              <text x={8} y={30} fill="var(--text-primary)" fontSize={12} fontWeight={600}>{fmt(hp[1])} {yLabel}</text>
            </g>
          </g>
        )}
      </svg>
    </div>
  );
}
