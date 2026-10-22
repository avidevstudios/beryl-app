"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatMoney, formatPercent } from "@/lib/beryva/portfolio";
import type { ChartRange, Currency } from "@/lib/beryva/price-config";

/**
 * Phase I-6: one coin's price over a range, as a plain SVG line (no chart
 * library). One series, so no legend: the heading names it.
 *
 * - Marks: a 2 px line in --accent-text (the one orange highlight) with a
 *   10% wash under it, hairline gridlines in --border, an end dot with a
 *   ring in the surface colour. Axis text uses text tokens, never the line's.
 * - Reading values: a crosshair snaps to the nearest point under the
 *   pointer or finger; with the keyboard, the chart takes focus and the
 *   arrow keys move it (Home and End jump to the ends). Same readout either way.
 * - A table view lists every point for screen readers and anyone who
 *   prefers numbers; the chart's label sums it up (first, last, low, high).
 *
 * Works in light and dark (tokens only) and at any width (it measures itself).
 */
const HEIGHT = 220;
const PAD = { top: 12, right: 12, bottom: 28, left: 12 };

export interface PriceChartProps {
  /** [time in ms, price in the currency], oldest first. */
  points: [number, number][];
  currency: Currency;
  range: ChartRange;
  title: string;
}

function niceTicks(min: number, max: number, count = 4): number[] {
  if (!(max > min)) return [min];
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(v);
  return out;
}

function timeLabel(t: number, range: ChartRange): string {
  const d = new Date(t);
  if (range === "24h") return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (range === "1y") return d.toLocaleDateString(undefined, { month: "short", year: "numeric" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function fullTime(t: number): string {
  return new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Compact axis money: "$2.5K", "₦4.1M". */
function axisMoney(v: number, currency: Currency): string {
  const sym = currency === "usd" ? "$" : "₦";
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${sym}${(v / 1e9).toFixed(1).replace(/\.0$/, "")}B`;
  if (abs >= 1e6) return `${sym}${(v / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  if (abs >= 1e3) return `${sym}${(v / 1e3).toFixed(1).replace(/\.0$/, "")}K`;
  return `${sym}${v.toFixed(abs < 10 ? 2 : 0)}`;
}

export function PriceChart({ points, currency, range, title }: PriceChartProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const tableId = useId();

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geo = useMemo(() => {
    if (points.length < 2 || width === 0) return null;
    const values = points.map((p) => p[1]);
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const padY = (hi - lo) * 0.08 || hi * 0.01 || 1;
    const ticks = niceTicks(lo - padY, hi + padY);
    const yMin = Math.min(lo - padY, ticks[0]!);
    const yMax = Math.max(hi + padY, ticks[ticks.length - 1]!);
    const t0 = points[0]![0];
    const t1 = points[points.length - 1]![0];
    const innerW = Math.max(1, width - PAD.left - PAD.right);
    const innerH = HEIGHT - PAD.top - PAD.bottom;
    const x = (t: number) => PAD.left + ((t - t0) / Math.max(1, t1 - t0)) * innerW;
    const y = (v: number) => PAD.top + (1 - (v - yMin) / (yMax - yMin)) * innerH;
    const xy = points.map(([t, v]) => [x(t), y(v)] as const);
    const line = xy.map(([px, py], i) => `${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`).join("");
    const area = `${line}L${xy[xy.length - 1]![0].toFixed(1)},${(PAD.top + innerH).toFixed(1)}L${xy[0]![0].toFixed(1)},${(PAD.top + innerH).toFixed(1)}Z`;
    return { lo, hi, ticks: ticks.filter((v) => v >= yMin && v <= yMax), x, y, xy, line, area, innerH };
  }, [points, width]);

  if (points.length < 2) return <p className="text-sm text-text-muted">There isn&apos;t enough price data for this range yet.</p>;

  const first = points[0]![1];
  const last = points[points.length - 1]![1];
  const change = ((last - first) / first) * 100;
  const summary = `${title}, ${range.toUpperCase()}: from ${formatMoney(first, currency)} to ${formatMoney(last, currency)} (${formatPercent(change)}). Low ${formatMoney(geo?.lo ?? Math.min(...points.map((p) => p[1])), currency)}, high ${formatMoney(geo?.hi ?? Math.max(...points.map((p) => p[1])), currency)}.`;

  const nearest = (clientX: number) => {
    const el = wrap.current;
    if (!el || !geo) return null;
    const px = clientX - el.getBoundingClientRect().left;
    let best = 0;
    for (let i = 1; i < geo.xy.length; i++) if (Math.abs(geo.xy[i]![0] - px) < Math.abs(geo.xy[best]![0] - px)) best = i;
    return best;
  };
  const onPointer = (e: PointerEvent<HTMLDivElement>) => setActive(nearest(e.clientX));
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const n = points.length;
    const cur = active ?? n - 1;
    let next: number | null = cur;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = Math.max(0, cur - 1);
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") next = Math.min(n - 1, cur + 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n - 1;
    else if (e.key === "Escape") next = null;
    else return;
    e.preventDefault();
    setActive(next);
  };

  const shown = active ?? null;
  const tipLeft = geo && shown !== null ? Math.min(Math.max(geo.xy[shown]![0], 70), width - 70) : 0;
  const endXY = geo ? geo.xy[geo.xy.length - 1]! : null;

  return (
    <div className="flex flex-col gap-2">
      <div
        ref={wrap}
        role="img"
        aria-label={summary}
        aria-describedby={tableId}
        tabIndex={0}
        onPointerMove={onPointer}
        onPointerDown={onPointer}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
        className="relative w-full touch-pan-y select-none rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
        style={{ height: HEIGHT }}
      >
        {geo && (
          <svg width={width} height={HEIGHT} aria-hidden="true" focusable="false" className="block overflow-visible">
            {geo.ticks.map((v) => (
              <g key={v}>
                <line x1={PAD.left} x2={width - PAD.right} y1={geo.y(v)} y2={geo.y(v)} className="stroke-border" strokeWidth={1} />
                <text x={width - PAD.right} y={geo.y(v) - 4} textAnchor="end" className="fill-text-muted text-xs tabular-nums">
                  {axisMoney(v, currency)}
                </text>
              </g>
            ))}
            <path d={geo.area} className="fill-accent-text/10" />
            <path d={geo.line} fill="none" className="stroke-accent-text" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {endXY && shown === null && <circle cx={endXY[0]} cy={endXY[1]} r={4} className="fill-accent-text stroke-surface" strokeWidth={2} />}
            {shown !== null && (
              <g>
                <line x1={geo.xy[shown]![0]} x2={geo.xy[shown]![0]} y1={PAD.top} y2={PAD.top + geo.innerH} className="stroke-text-muted" strokeWidth={1} />
                <circle cx={geo.xy[shown]![0]} cy={geo.xy[shown]![1]} r={5} className="fill-accent-text stroke-surface" strokeWidth={2} />
              </g>
            )}
            <text x={PAD.left} y={HEIGHT - 8} className="fill-text-muted text-xs">
              {timeLabel(points[0]![0], range)}
            </text>
            <text x={width - PAD.right} y={HEIGHT - 8} textAnchor="end" className="fill-text-muted text-xs">
              {timeLabel(points[points.length - 1]![0], range)}
            </text>
          </svg>
        )}
        {geo && shown !== null && (
          <div
            className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 whitespace-nowrap rounded border-hairline border-border-control bg-surface px-2 py-1 text-xs text-text shadow-raised"
            style={{ left: tipLeft }}
          >
            <span className="block font-medium tabular-nums">{formatMoney(points[shown]![1], currency)}</span>
            <span className="block text-text-muted">{fullTime(points[shown]![0])}</span>
          </div>
        )}
      </div>
      <p aria-live="polite" className="sr-only">
        {shown !== null ? `${formatMoney(points[shown]![1], currency)} at ${fullTime(points[shown]![0])}` : ""}
      </p>
      <details className="text-sm">
        <summary className="inline-flex min-h-tap cursor-pointer items-center font-medium text-accent-text hover:underline">Show as a table</summary>
        <div className="max-h-64 overflow-y-auto">
          <table id={tableId} className="w-full text-left text-sm">
            <caption className="sr-only">{title} price, {range.toUpperCase()}</caption>
            <thead>
              <tr className="text-text-muted">
                <th scope="col" className="py-1 font-normal">
                  Time
                </th>
                <th scope="col" className="py-1 text-right font-normal">
                  Price
                </th>
              </tr>
            </thead>
            <tbody>
              {[...points].reverse().map(([t, v]) => (
                <tr key={t} className="border-t-hairline border-border">
                  <td className="py-1 text-text">{fullTime(t)}</td>
                  <td className="py-1 text-right tabular-nums text-text">{formatMoney(v, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
