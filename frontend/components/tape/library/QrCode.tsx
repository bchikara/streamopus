'use client';

import { useMemo } from 'react';
import { encodeQr, qrPath } from '@/lib/qr/qrMatrix';

/** A QR code drawn as one SVG path (lib/qr, no package), black on white with the standard 4-module quiet zone. */
export function QrCode({ text, size = 184, label }: { text: string; size?: number; label: string }) {
  const code = useMemo(() => encodeQr(text, 'M'), [text]);
  const quiet = 4;
  const box = code.size + quiet * 2;
  return (
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`${-quiet} ${-quiet} ${box} ${box}`} shapeRendering="crispEdges" className="rounded-[12px] bg-white" data-testid="phone-qr" data-qr-text={text}>
      <rect x={-quiet} y={-quiet} width={box} height={box} fill="#fff" />
      <path d={qrPath(code)} fill="#000" />
    </svg>
  );
}
