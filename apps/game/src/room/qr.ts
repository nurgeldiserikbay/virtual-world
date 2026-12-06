/** The QR marker: drawing a printable sheet and finding it in a camera picture. */

export interface QrSighting {
  text: string;
  /** Corners in picture pixels: top-left, top-right, bottom-right, bottom-left as printed. */
  corners: { x: number; y: number }[];
}

/** Link written into the marker: opens this space, so guests can scan it with any camera app. */
export function markerUrl(spaceId: string): string {
  return `${location.origin}${location.pathname}?space=${encodeURIComponent(spaceId)}&qr=1`;
}

/** Space id from a scanned marker, or null when the code is not ours. */
export function spaceFromMarker(text: string): string | null {
  try {
    const u = new URL(text);
    return u.searchParams.get('qr') ? u.searchParams.get('space') : null;
  } catch {
    return null;
  }
}

/**
 * A printable A5-ish sheet: big QR in the middle, a title above and short
 * instructions below. The code itself is about 12 cm when printed on A4.
 */
export async function markerSheet(url: string, title: string, lines: string[]): Promise<HTMLCanvasElement> {
  const { default: qrcode } = await import('qrcode-generator');
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const count = qr.getModuleCount();
  const W = 1240; // 150 dpi across an A4 sheet's 21 cm
  const H = 1754;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  const side = 720; // ≈ 12 cm
  const cell = Math.floor(side / (count + 2));
  const real = cell * (count + 2);
  const x0 = Math.round((W - real) / 2);
  const y0 = 300;
  g.fillStyle = '#000';
  for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (qr.isDark(r, c)) g.fillRect(x0 + (c + 1) * cell, y0 + (r + 1) * cell, cell, cell);
  // Corner ticks help to cut it out straight.
  g.strokeStyle = '#999';
  g.lineWidth = 3;
  const tick = 30;
  for (const [cx, cy, sx, sy] of [
    [x0 - 20, y0 - 20, 1, 1],
    [x0 + real + 20, y0 - 20, -1, 1],
    [x0 - 20, y0 + real + 20, 1, -1],
    [x0 + real + 20, y0 + real + 20, -1, -1],
  ] as const) {
    g.beginPath();
    g.moveTo(cx, cy + sy * tick);
    g.lineTo(cx, cy);
    g.lineTo(cx + sx * tick, cy);
    g.stroke();
  }
  g.textAlign = 'center';
  g.fillStyle = '#1b2a4a';
  g.font = 'bold 64px system-ui, sans-serif';
  g.fillText(title, W / 2, 190);
  g.fillStyle = '#333';
  g.font = '38px system-ui, sans-serif';
  let y = y0 + real + 120;
  for (const line of lines) {
    for (const part of wrap(g, line, W - 200)) {
      g.fillText(part, W / 2, y);
      y += 56;
    }
    y += 18;
  }
  return cv;
}

function wrap(g: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of text.split(' ')) {
    const next = cur ? `${cur} ${w}` : w;
    if (g.measureText(next).width > width && cur) {
      out.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Finds a QR code in a picture. jsQR is used rather than the browser's
 * detector because it reports the corners as printed (the code's own
 * top-left), which the marker's orientation depends on.
 */
export async function findQr(canvas: HTMLCanvasElement): Promise<QrSighting | null> {
  const { default: jsQR } = await import('jsqr');
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  const img = g.getImageData(0, 0, canvas.width, canvas.height);
  const r = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
  if (!r) return null;
  const l = r.location;
  return { text: r.data, corners: [l.topLeftCorner, l.topRightCorner, l.bottomRightCorner, l.bottomLeftCorner] };
}
