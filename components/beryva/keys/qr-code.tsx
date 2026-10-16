import encodeQR from "qr";

/**
 * Phase I-4: a QR code for a receive address, drawn as one SVG path from
 * the `qr` encoder's raw module grid (no innerHTML, no images). Black on
 * white with a quiet zone in both themes, so every scanner can read it.
 */
export function QrCode({ value, label, size = 224 }: { value: string; label: string; size?: number }) {
  // The encoder adds the 4-module quiet zone scanners need.
  const grid = encodeQR(value, "raw", { ecc: "medium", border: 4 });
  const total = grid.length;
  let d = "";
  grid.forEach((row, y) => {
    row.forEach((on, x) => {
      if (on) d += `M${x} ${y}h1v1h-1z`;
    });
  });
  return (
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${total} ${total}`} shapeRendering="crispEdges" className="rounded bg-white">
      <rect width={total} height={total} fill="#ffffff" />
      <path d={d} fill="#000000" />
    </svg>
  );
}
