// =====================================================================
// منظومة تراخيص الآبار بالخارجة — أرشيف Landsat التاريخي 1984–2014 (عمر الزراعات الأقدم من Sentinel-2)
// المصدر: Landsat Collection 2 Level-2 (USGS) عبر Microsoft Planetary Computer (مفتوح ومجاني) · دقة 30 م
// لكل خلية 30 م داخل الأرض: هل منزرعة في السنة (≥ صورتين NDVI ≥ 0.25) وهل أشجار (≥ 70% من الصور)
// جميع الحقوق محفوظة للمصمم والمطور - م/ أسامه حسن بدري - 01145060007
// =====================================================================
import proj4 from "npm:proj4@2.11.0";
import { fromUrl } from "npm:geotiff@2.1.3";

const STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/search";
const SAS = "https://planetarycomputer.microsoft.com/api/sas/v1/token/landsat-c2-l2";
const U36 = "+proj=utm +zone=36 +datum=WGS84 +units=m +no_defs";
const utm = (z: number) => `+proj=utm +zone=${z} +datum=WGS84 +units=m +no_defs`;

function inPoly(x: number, y: number, P: number[][]) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [xi, yi] = P[i], [xj, yj] = P[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}

export async function lsHist(ringLL: number[][], y0: number, y1: number, perYear = 5) {
  const P = ringLL.map((p) => proj4("WGS84", U36, [p[0], p[1]]) as number[]);
  const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
  const gx0 = Math.floor(Math.min(...xs) / 30) * 30, gy1 = Math.ceil(Math.max(...ys) / 30) * 30;
  const W = Math.ceil((Math.max(...xs) - gx0) / 30), H = Math.ceil((gy1 - Math.min(...ys)) / 30);
  const cells: number[][] = []; // مراكز الخلايا داخل الأرض [x,y] UTM36
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) { const x = gx0 + (c + 0.5) * 30, y = gy1 - (r + 0.5) * 30; if (inPoly(x, y, P)) cells.push([x, y]); }
  if (!cells.length) throw new Error("tiny_land");
  if (cells.length > 20000) throw new Error("too_big");
  const sr = await fetch(STAC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
    collections: ["landsat-c2-l2"], intersects: { type: "Polygon", coordinates: [ringLL] }, datetime: `${y0}-01-01T00:00:00Z/${y1}-12-31T23:59:59Z`,
    query: { "eo:cloud_cover": { lt: 20 }, platform: { in: ["landsat-4", "landsat-5", "landsat-7", "landsat-8"] } }, limit: 1000,
  }) });
  if (!sr.ok) throw new Error("stac_" + sr.status);
  const feats: any[] = ((await sr.json()).features || []);
  const tk = await fetch(SAS); if (!tk.ok) throw new Error("sas_" + tk.status);
  const token = (await tk.json()).token as string;
  // اختيار حتى perYear صور لكل سنة موزعة على الشهور (الأقل سحباً في كل فترة) · Landsat 7 بعد 2003 (خطوط SLC-off) أولويته أقل
  const byY: Record<number, any[]> = {};
  for (const f of feats) { const y = +String(f.properties.datetime).slice(0, 4); (byY[y] = byY[y] || []).push(f); }
  const pick: any[] = [];
  for (const [y, L] of Object.entries(byY)) {
    const slot: Record<number, any> = {};
    for (const f of L) {
      const m = +String(f.properties.datetime).slice(5, 7), k = Math.floor((m - 1) / (12 / perYear));
      const pen = (f.properties.platform === "landsat-7" && f.properties.datetime > "2003-05-31" ? 30 : 0) + (f.properties["eo:cloud_cover"] || 0);
      if (!slot[k] || pen < slot[k].pen) slot[k] = { f, pen };
    }
    Object.values(slot).forEach((s: any) => pick.push(s.f));
  }
  const nC = cells.length;
  const scenes: { y: number; d: string; nd: Float32Array }[] = [];
  const read = async (f: any) => {
    const href = (k: string) => f.assets[k].href + "?" + token;
    const open = async (k: string) => (await fromUrl(href(k), { allowFullFile: false })).getImage();
    const [ir, in_, iq] = await Promise.all([open("red"), open("nir08"), open("qa_pixel")]);
    const epsg = Number((ir as any).geoKeys?.ProjectedCSTypeGeoKey || f.properties["proj:epsg"] || String(f.properties["proj:code"] || "").replace("EPSG:", ""));
    const zone = epsg % 100, south = Math.floor(epsg / 100) === 327;
    const crs = utm(zone) + (south ? " +south" : "");
    const pts = cells.map((c) => proj4("WGS84", crs, proj4(U36, "WGS84", c)) as number[]);
    const sx = pts.map((p) => p[0]), sy = pts.map((p) => p[1]);
    const [ox, oy] = ir.getOrigin(), [rx, ry] = ir.getResolution(); // ry سالب
    const c0 = Math.max(0, Math.floor((Math.min(...sx) - ox) / rx) - 1), c1 = Math.min(ir.getWidth(), Math.ceil((Math.max(...sx) - ox) / rx) + 2);
    const r0 = Math.max(0, Math.floor((Math.max(...sy) - oy) / ry) - 1), r1 = Math.min(ir.getHeight(), Math.ceil((Math.min(...sy) - oy) / ry) + 2);
    if (c1 <= c0 || r1 <= r0) return;
    const win = [c0, r0, c1, r1];
    const [R, N, Q] = await Promise.all([ir.readRasters({ window: win, samples: [0] }), in_.readRasters({ window: win, samples: [0] }), iq.readRasters({ window: win, samples: [0] })]) as any[];
    const ww = c1 - c0, nd = new Float32Array(nC).fill(NaN);
    pts.forEach((p, i) => {
      const c = Math.floor((p[0] - ox) / rx) - c0, r = Math.floor((p[1] - oy) / ry) - r0;
      if (c < 0 || r < 0 || c >= ww || r >= r1 - r0) return;
      const j = r * ww + c, q = Q[0][j];
      if (!q || (q & 1) || (q & 2) || (q & 8) || (q & 16)) return; // فراغ · سحب · ظل
      const red = R[0][j] * 0.0000275 - 0.2, nir = N[0][j] * 0.0000275 - 0.2;
      if (!(R[0][j] > 0) || !(N[0][j] > 0)) return;
      nd[i] = (nir - red) / (nir + red + 1e-6);
    });
    scenes.push({ y: +String(f.properties.datetime).slice(0, 4), d: String(f.properties.datetime).slice(0, 10), nd });
  };
  const Q = pick.slice(); let err = 0;
  const worker = async () => { while (Q.length) { const f = Q.shift(); try { await read(f); } catch (_) { err++; } } };
  await Promise.all(Array.from({ length: 8 }, worker));
  // تجميع سنوي لكل خلية
  const years: number[] = []; for (let y = y0; y <= y1; y++) years.push(y);
  const out = years.map((y) => {
    const S = scenes.filter((s) => s.y === y);
    const cu = new Uint8Array(nC); let nv = 0, nc = 0, nt = 0;
    for (let i = 0; i < nC; i++) {
      let v = 0, g = 0;
      for (const s of S) { const x = s.nd[i]; if (x === x) { v++; if (x >= 0.25) g++; } }
      if (!v) continue; nv++;
      const c = g >= Math.min(2, v) ? 1 : 0, t = v >= 3 && g / v >= 0.7 ? 1 : 0;
      if (c) { nc++; cu[i] = t ? 2 : 1; if (t) nt++; }
    }
    return { y, n: S.length, valid: nC ? nv / nC : 0, frac: nv ? nc / nv : null, tree: nv ? nt / nv : null, cu };
  });
  // كود لكل خلية لكل سنة: 0 لا صورة · 1 غير منزرعة · 2 منزرعة · 3 أشجار
  const codes = new Uint8Array(nC * years.length);
  out.forEach((o, k) => { const S = scenes.filter((s) => s.y === o.y); for (let i = 0; i < nC; i++) { const has = S.some((s) => s.nd[i] === s.nd[i]); codes[i * years.length + k] = !has ? 0 : o.cu[i] === 2 ? 3 : o.cu[i] === 1 ? 2 : 1; } });
  let bin = ""; for (let i = 0; i < codes.length; i += 0x8000) bin += String.fromCharCode(...codes.subarray(i, i + 0x8000));
  return { y0, y1, cells: nC, scenes: scenes.length, picked: pick.length, err, years: out.map(({ cu, ...o }) => o), codes: btoa(bin) };
}
