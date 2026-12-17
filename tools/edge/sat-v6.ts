// =====================================================================
// منظومة تراخيص الآبار بالخارجة — محرك المساحات المنزرعة v6 (لكل بكسل 10 م)
// القاعدة المعتمدة (اختبار 90 عينة · 2 ديسمبر 2026):
//   منزرع في الشهر = [MSAVI ≥ 0.18 و NDVI ≥ 0.22 (وسيط الشهر)]
//                    أو [ري مستمر: زيادة NDMI عن خط أساس 2017 ≥ 0.08 في الشهر وفي السنة السابقة]
//                    أو [بستان صغير: NDVI p10 السنة ≥ 0.10 وتذبذب < 0.15 + زيادة NDMI ≥ 0.04 شهرياً وسنوياً]
//                    أو [أرض مروية داكنة (بساتين بالتنقيط): انخفاض SWIR2 عن 2017 ≥ 0.12 في الشهر و ≥ 0.10 في السنة + زيادة NDMI ≥ 0.02]
//                    أو [زراعة حديثة من أول شهر: انخفاض SWIR2 ≥ 0.15 + زيادة NDMI ≥ 0.02 في شهرين متتاليين (بداية ري التنقيط قبل ظهور الخضرة)]
//   + تنعيم الرطوبة 3×3 + حذف البكسل المنعزل · الخرج أكواد لكل بكسل لاستكمال البساتين وحساب عمر الزراعة في التطبيق
//   bit5 = منزرع بإشارة رطوبة/SWIR2 بدون غطاء نباتي مؤكد — التطبيق بيحسبه زرع بس لو اتأكد بنبات خلال 12 شهر أو استمر 6 شهور (التراب المبلول مش زرع)
// جميع الحقوق محفوظة للمصمم والمطور - م/ أسامه حسن بدري - 01145060007
// =====================================================================
import proj4 from "npm:proj4@2.11.0";
import { fromArrayBuffer } from "npm:geotiff@2.1.3";

const PROC = "https://sh.dataspace.copernicus.eu/api/v1/process";
const UTM = "+proj=utm +zone=36 +datum=WGS84 +units=m +no_defs";
export type Seg = { m: string; a: string; b: string; part: string; full: boolean };
const DAY = 864e5;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

const ES = (R: number[][]) => `//VERSION=3
var R=${JSON.stringify(R)},N=R.length,DAY=864e5,M5=5*DAY,YR=365*DAY;
function setup(){var B=["B04","B08","B8A","B11","B12","SCL","dataMask"];return{input:[{datasource:"b",bands:B},{datasource:"c",bands:B}],output:{bands:6*N,sampleType:"UINT8"},mosaicking:"ORBIT"}}
function bad(s){var c=s.SCL;return !s.dataMask||c==0||c==1||c==3||c==8||c==9||c==10||c==11}
function med(a){if(!a.length)return NaN;a.sort(function(x,y){return x-y});var m=a.length>>1;return a.length%2?a[m]:(a[m-1]+a[m])/2}
function pct(a,p){if(!a.length)return NaN;a.sort(function(x,y){return x-y});return a[Math.min(a.length-1,Math.max(0,Math.round(p*(a.length-1))))]}
function q(d){return isFinite(d)?Math.max(0,Math.min(200,Math.round(d*100+100))):255}
function orb(SC,k){var o=SC&&SC[k];if(!o)return [];return o.orbits||(o.scenes&&(o.scenes.orbits||o.scenes.tiles))||o.tiles||[]}
function evaluatePixel(S,SC){var Sb=S.b||[],Sc=S.c||[],Oc=orb(SC,"c"),nb=[],bb2=[],i,k;
 for(i=0;i<Sb.length;i++){var s=Sb[i];if(bad(s))continue;nb.push((s.B8A-s.B11)/(s.B8A+s.B11+1e-6));bb2.push(s.B12)}
 var base=med(nb),b2b=med(bb2),T=[],NV=[],MS=[],NM=[],SW=[];
 for(i=0;i<Sc.length;i++){var s=Sc[i];if(bad(s))continue;var o=Oc[i]||{};var t=Date.parse(o.dateFrom||o.date||"");if(!(t>0))continue;
  var q2=2*s.B08+1;T.push(t);NV.push((s.B08-s.B04)/(s.B08+s.B04+1e-6));MS.push((q2-Math.sqrt(Math.max(0,q2*q2-8*(s.B08-s.B04))))/2);NM.push((s.B8A-s.B11)/(s.B8A+s.B11+1e-6));SW.push(s.B12)}
 var out=new Array(6*N);
 for(k=0;k<N;k++){var a=R[k][0],e=R[k][1],mn=[],mm=[],mw=[],yn=[],yw=[],ms2=[],ys2=[];
  for(i=0;i<T.length;i++){var t=T[i];if(t>=a-M5&&t<=e+M5){mn.push(NV[i]);mm.push(MS[i]);mw.push(NM[i]);ms2.push(SW[i])}if(t>e-YR&&t<=e){yn.push(NV[i]);yw.push(NM[i]);ys2.push(SW[i])}}
  var v=mn.length>0,mM=v?med(mm):NaN,mN=v?med(mn):NaN,G=v&&mM>=0.18&&mN>=0.22,G18=v&&mM>=0.18&&mN>=0.18,G20=v&&mM>=0.18&&mN>=0.20,G25=v&&mM>=0.18&&mN>=0.25;var p10=pct(yn.slice(),0.10),p95=pct(yn.slice(),0.95);
  var yb=isFinite(p10)&&p10>=0.10&&(p95-p10)<0.15,per=isFinite(p10)&&p10>=0.20;
  out[k]=(G?1:0)|(yb?2:0)|(v?4:0)|(per?8:0)|(G18?16:0)|(G20?32:0)|(G25?64:0)|128;out[N+k]=v?q(med(mw)-base):255;out[2*N+k]=yw.length?q(med(yw)-base):255;out[3*N+k]=Math.min(254,mn.length);out[4*N+k]=v?q(b2b-med(ms2)):255;out[5*N+k]=ys2.length?q(b2b-med(ys2)):255}
 return out}`;

function inPoly(x: number, y: number, P: number[][]) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [xi, yi] = P[i], [xj, yj] = P[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
// 17/12: وزن كل بكسل 10 م = نسبة مساحته جوه حدود الأرض (بدل مركزه جوه أو بره) · نفس الحساب حرفياً في التطبيق (pxWeights في index.html)
// البكسلات اللي حدود الأرض بتعدي عليها بتتقص بالضبط (Sutherland–Hodgman) والباقي بمركزه · الوزن بيتبعت 1..255 (255 = بكسل كامل)
export function pxWeights(P: number[][], x0: number, y1: number, W: number, H: number) {
  const n = P.length, B = new Uint8Array(W * H);
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = P[j][0], ay = P[j][1], bx = P[i][0], by = P[i][1], st = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.5));
    for (let s = 0; s <= st; s++) {
      const t = s / st, cx = Math.floor((ax + (bx - ax) * t - x0) / 10), cy = Math.floor((y1 - (ay + (by - ay) * t)) / 10);
      if (cx >= 0 && cy >= 0 && cx < W && cy < H) B[cy * W + cx] = 1;
    }
  }
  const clip = (Q: number[][], f: (p: number[]) => number) => {
    const o: number[][] = [];
    for (let i = 0; i < Q.length; i++) {
      const a = Q[i], b = Q[(i + 1) % Q.length], fa = f(a), fb = f(b);
      if (fa >= 0) o.push(a);
      if ((fa >= 0) !== (fb >= 0)) { const t = fa / (fa - fb); o.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    return o;
  };
  const inn: number[] = [], q: number[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const g = y * W + x;
    if (!B[g]) { if (inPoly(x0 + (x + 0.5) * 10, y1 - (y + 0.5) * 10, P)) { inn.push(g); q.push(255); } continue; }
    const X0 = x0 + x * 10, X1 = X0 + 10, Y1 = y1 - y * 10, Y0 = Y1 - 10;
    let Q = P.slice();
    Q = clip(Q, (p) => p[0] - X0); if (Q.length) Q = clip(Q, (p) => X1 - p[0]); if (Q.length) Q = clip(Q, (p) => p[1] - Y0); if (Q.length) Q = clip(Q, (p) => Y1 - p[1]);
    let a = 0; for (let i = 0; i < Q.length; i++) { const u = Q[i], v = Q[(i + 1) % Q.length]; a += u[0] * v[1] - v[0] * u[1]; }
    const w = Math.min(1, Math.abs(a) / 200);
    if (w >= 0.002) { inn.push(g); q.push(Math.max(1, Math.min(255, Math.round(w * 255)))); }
  }
  return { inn, q };
}
// متوسط 3×3 (حواف بالانعكاس مثل scipy uniform_filter)
function box3(A: Float32Array, w: number, h: number) {
  const o = new Float32Array(w * h), r = (i: number, n: number) => (i < 0 ? -i - 1 : i >= n ? 2 * n - i - 1 : i);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += A[r(y + dy, h) * w + r(x + dx, w)];
    o[y * w + x] = s / 9;
  }
  return o;
}

export async function runV6(tok: string, ringLL: number[][], segs: Seg[], pw = false) {
  const P = ringLL.map((p) => proj4("WGS84", UTM, [p[0], p[1]]) as number[]);
  const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
  const x0 = Math.floor(Math.min(...xs) / 10) * 10 - 20, x1 = Math.ceil(Math.max(...xs) / 10) * 10 + 20;
  const y0 = Math.floor(Math.min(...ys) / 10) * 10 - 20, y1 = Math.ceil(Math.max(...ys) / 10) * 10 + 20;
  const w = Math.round((x1 - x0) / 10), h = Math.round((y1 - y0) / 10);
  if (w * h > 400000) throw new Error("too_big");
  const R = segs.map((s) => [Date.parse(s.a + "T00:00:00Z"), Date.parse(s.b + "T23:59:59Z")]);
  const N = R.length;
  const cFrom = iso(R[0][0] - 366 * DAY), cTo = iso(Math.min(Date.now(), R[N - 1][1] + 6 * DAY));
  const src = (id: string, a: string, b: string) => ({ id, type: "sentinel-2-l2a", dataFilter: { timeRange: { from: a + "T00:00:00Z", to: b + "T23:59:59Z" }, maxCloudCoverage: 80 }, processing: { harmonizeValues: true } });
  const body = {
    input: { bounds: { bbox: [x0, y0, x1, y1], properties: { crs: "http://www.opengis.net/def/crs/EPSG/0/32636" } }, data: [src("b", "2017-01-01", "2017-10-27"), src("c", cFrom, cTo)] },
    output: { width: w, height: h, responses: [{ identifier: "default", format: { type: "image/tiff" } }] },
    evalscript: ES(R),
  };
  let r: Response | null = null, last = "";
  for (let k = 0; k < 3; k++) {
    if (k) await new Promise((z) => setTimeout(z, 2000 * k));
    try { r = await fetch(PROC, { method: "POST", headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json", Accept: "image/tiff" }, body: JSON.stringify(body) }); }
    catch (e) { last = "proc_net:" + String((e as Error).message || e).slice(0, 80); r = null; continue; }
    if (r.ok) break;
    last = "stats_" + r.status + ":" + (await r.text()).slice(0, 160);
    if (r.status === 429 || r.status === 503) throw new Error("cdse_busy");
    if (r.status < 500) break;
    r = null;
  }
  if (!r || !r.ok) throw new Error(last || "proc_fail");
  const pu = Number(r.headers.get("x-processingunits-spent") || 0);
  const tif = await fromArrayBuffer(await r.arrayBuffer());
  const img = await tif.getImage();
  const B = (await img.readRasters({ interleave: false })) as unknown as Uint8Array[];
  if (!B || B.length < 6 * N) throw new Error("bad_raster");
  const W = img.getWidth(), H = img.getHeight();
  // البكسلات اللي ليها جزء جوه حدود الأرض، وكل بكسل بوزن الجزء اللي جوه (17/12)
  // pw = التطبيق الجديد طلب الأوزان · التطبيق القديم (لحد ما يتحدّث) بياخد الحساب القديم بمركز البكسل
  let PW: { inn: number[]; q: number[] };
  if (pw) PW = pxWeights(P, x0, y1, W, H);
  else { const ci: number[] = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inPoly(x0 + (x + 0.5) * 10, y1 - (y + 0.5) * 10, P)) ci.push(y * W + x); PW = { inn: ci, q: ci.map(() => 255) }; }
  const inn = PW.inn, WQ = Uint8Array.from(PW.q), wt = Array.from(WQ, (v) => v / 255);
  const nIn = inn.length, wSum = wt.reduce((a, b) => a + b, 0);
  const codes = new Uint8Array(nIn * N); // لكل شهر: bit0 منزرع · bit1 علامة ري (≥0.04) · bit2 بصمة أشجار/بستان · bit3 صورة صالحة · bit4 زراعة حديثة · bit5 بدون غطاء نباتي مؤكد (تراب مبلول/مروي)
  const months: any[] = [];
  // زراعة حديثة: أرض بدأ ريّها بالتنقيط (أغمق بوضوح في SWIR2 ورطوبة أعلى) شهرين متتاليين — تتحسب من أول شهر قبل ما الخضرة تبان
  const CAND: Uint8Array[] = [];
  for (let k = 0; k < N; k++) {
    const F = B[k], DM = B[N + k], KM = B[4 * N + k], dm = new Float32Array(W * H), cd = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) dm[i] = DM[i] === 255 ? 0 : (DM[i] - 100) / 100;
    const sm = box3(dm, W, H);
    for (let i = 0; i < W * H; i++) if ((F[i] & 4) && KM[i] !== 255 && (KM[i] - 100) / 100 >= 0.15 && sm[i] >= 0.02) cd[i] = 1;
    CAND.push(cd);
  }
  for (let k = 0; k < N; k++) {
    const F = B[k], DM = B[N + k], DY = B[2 * N + k], NC = B[3 * N + k], KM = B[4 * N + k], KY = B[5 * N + k];
    const kd = (X: number) => (X === 255 ? -9 : (X - 100) / 100); // انخفاض SWIR2 عن 2017
    const dm = new Float32Array(W * H), dy = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) { dm[i] = DM[i] === 255 ? 0 : (DM[i] - 100) / 100; dy[i] = DY[i] === 255 ? 0 : (DY[i] - 100) / 100; }
    const sM = box3(dm, W, H), sY = box3(dy, W, H);
    const c = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const f = F[i]; if (!(f & 4)) continue;
      const G = f & 1, irr = sM[i] >= 0.08 && sY[i] >= 0.08, yo = (f & 2) && sM[i] >= 0.04 && sY[i] >= 0.04;
      const dk = kd(KM[i]) >= 0.12 && kd(KY[i]) >= 0.10 && sM[i] >= 0.02; // أرض مروية داكنة (بساتين بالتنقيط)
      const nw = CAND[k][i] && (N === 1 || (k > 0 && CAND[k - 1][i]) || (k < N - 1 && CAND[k + 1][i]));
      // 1 = غطاء نباتي مؤكد · 2 = أرض مروية/داكنة بدون خضرة · 3 = بداية ري حديثة
      if (G || yo) c[i] = 1; else if (irr || dk) c[i] = 2; else if (nw) c[i] = 3;
    }
    // حساسية العتبة (7/12): نفس الصور ونفس الطلب — NDVI ≥ 0.18/0.20/0.22/0.25 مع MSAVI ≥ 0.18 · غطاء مؤكد فقط (sv) وإجمالي القاعدة بعد استبدال حد الغطاء (st) · ومتوسط زيادة الرطوبة عن 2017 (dmm) — بدون أي طلب إضافي
    const TB = [16, 32, 1, 64], sv = [0, 0, 0, 0], st = [0, 0, 0, 0]; let dms = 0, dmn = 0;
    let nv = 0, nc = 0, nt = 0, ns = 0, nn = 0;
    for (let j = 0; j < nIn; j++) {
      const i = inn[j], f = F[i], x = i % W, y = (i / W) | 0;
      const valid = !!(f & 4);
      let cu = 0;
      if (c[i]) { // حذف البكسل المنعزل
        for (let dy_ = -1; dy_ <= 1 && !cu; dy_++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy_) continue; const xx = x + dx, yy = y + dy_;
          if (xx >= 0 && yy >= 0 && xx < W && yy < H && c[yy * W + xx]) { cu = 1; break; }
        }
      }
      const weak = valid && (sM[i] >= 0.04 || kd(KM[i]) >= 0.08);
      const isN = cu && c[i] === 3;
      const per = cu && (isN || ((f & 2) && sY[i] >= 0.04) || (f & 8) || (kd(KM[i]) >= 0.12 && kd(KY[i]) >= 0.10));
      codes[j * N + k] = (cu ? 1 : 0) | (weak || isN ? 2 : 0) | (per ? 4 : 0) | (valid ? 8 : 0) | (isN ? 16 : 0) | (cu && c[i] !== 1 ? 32 : 0);
      const wj = wt[j];
      if (valid) {
        if (DM[i] !== 255) { dms += wj * dm[i]; dmn += wj; }
        const oth = ((f & 2) && sM[i] >= 0.04 && sY[i] >= 0.04) || (sM[i] >= 0.08 && sY[i] >= 0.08) || (kd(KM[i]) >= 0.12 && kd(KY[i]) >= 0.10 && sM[i] >= 0.02) || (CAND[k][i] && (N === 1 || (k > 0 && CAND[k - 1][i]) || (k < N - 1 && CAND[k + 1][i])));
        for (let t = 0; t < 4; t++) { const g = !!(f & TB[t]); if (g) sv[t] += wj; if (g || oth) st[t] += wj; }
      }
      if (valid) { nv += wj; ns += wj * NC[i]; if (cu) { nc += wj; if (per) nt += wj; if (isN) nn += wj; } }
    }
    const s = segs[k];
    months.push(nv > 0 && nv / Math.max(1e-9, wSum) > 0.3
      ? { m: s.m, a: s.a, b: s.b, part: s.part, frac: nc / nv, tree: nt / nv, sea: (nc - nt) / nv, nw: nn / nv, ndvi: null, valid: nv / wSum, px: nIn, nsc: +(ns / nv).toFixed(1), sv: sv.map((x) => +(x / nv).toFixed(4)), st: st.map((x) => +(x / nv).toFixed(4)), dmm: dmn ? +(dms / dmn).toFixed(3) : null }
      : { m: s.m, a: s.a, b: s.b, part: s.part, frac: null, tree: null, sea: null, ndvi: null, valid: wSum ? nv / wSum : 0, px: nIn });
  }
  let bin = ""; for (let i = 0; i < codes.length; i += 0x8000) bin += String.fromCharCode(...codes.subarray(i, i + 0x8000));
  let wb = ""; for (let i = 0; i < WQ.length; i += 0x8000) wb += String.fromCharCode(...WQ.subarray(i, i + 0x8000));
  return { months, px6: pw ? { n: nIn, seg: N, w: W, h: H, c: btoa(bin), wv: 1, wq: btoa(wb) } : { n: nIn, seg: N, w: W, h: H, c: btoa(bin) }, pu };
}
