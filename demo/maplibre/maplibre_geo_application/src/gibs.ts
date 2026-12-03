/** NASA GIBS WMTS (Web Mercator "best" endpoint): one tile-URL template per layer and date. */
import { addProtocol } from "maplibre-gl";
import type { GibsLayer } from "./layers";

export const GIBS_BASE = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best";

/**
 * Custom URL scheme for PNG tiles. GIBS sometimes serves an *empty* overlay tile (reference labels,
 * reference features) as a palette PNG with no transparency chunk, which decodes as a solid black
 * square and blacks out everything beneath it. `installGibsProtocol` fetches these tiles itself and
 * swaps such tiles for a transparent one.
 */
export const GIBS_PROTOCOL = "gibs-png";

/** The `{z}/{y}/{x}` template MapLibre needs; static layers use GIBS's `default` time. */
export function tileTemplate(layer: GibsLayer, date: string | null): string {
  const id = layer.gibsId ?? layer.id;
  const base = layer.format === "png" ? GIBS_BASE.replace(/^https:/, `${GIBS_PROTOCOL}:`) : GIBS_BASE;
  if (!layer.time) return `${base}/${id}/default/${layer.matrixSet}/{z}/{y}/{x}.${layer.format}`; // no time dimension
  return `${base}/${id}/default/${date ?? "default"}/${layer.matrixSet}/{z}/{y}/{x}.${layer.format}`;
}

/** 1x1 fully transparent PNG, served in place of a blank-but-opaque tile. */
const TRANSPARENT_PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNgYGBgAAAABQABeqhXUAAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
).buffer;

/**
 * True for a PNG that is a palette image (colour type 3) with no tRNS chunk and almost no image data:
 * a single-colour, fully opaque tile. GIBS emits these for overlay tiles that should be empty.
 */
export function isOpaqueBlankPng(buf: ArrayBuffer): boolean {
  const b = new DataView(buf);
  if (b.byteLength < 33 || b.getUint32(0) !== 0x89504e47) return false;
  let palette = false, trns = false, idat = 0;
  for (let i = 8; i + 8 <= b.byteLength; ) {
    const len = b.getUint32(i);
    const type = String.fromCharCode(b.getUint8(i + 4), b.getUint8(i + 5), b.getUint8(i + 6), b.getUint8(i + 7));
    if (type === "IHDR") palette = b.getUint8(i + 8 + 9) === 3;
    else if (type === "tRNS") trns = true;
    else if (type === "IDAT") idat += len;
    i += 12 + len;
  }
  return palette && !trns && idat < 512;
}

/** Register the `gibs-png://` loader once per page (idempotent). */
export function installGibsProtocol(): void {
  addProtocol(GIBS_PROTOCOL, async ({ url }, abortController) => {
    const response = await fetch(url.replace(`${GIBS_PROTOCOL}://`, "https://"), { signal: abortController.signal });
    if (!response.ok) throw new Error(`GIBS ${response.status} for ${url}`);
    const data = await response.arrayBuffer();
    return { data: isOpaqueBlankPng(data) ? TRANSPARENT_PNG.slice(0) : data, cacheControl: response.headers.get("Cache-Control"), expires: response.headers.get("Expires") };
  });
}

/** Zoom levels a GoogleMapsCompatible_LevelN matrix set carries (0..N). */
export function maxZoom(layer: GibsLayer): number {
  const match = /Level(\d+)$/.exec(layer.matrixSet);
  return match ? Number(match[1]) : 9;
}
