// =====================================================================
// منظومة تراخيص الآبار بالخارجة — مؤشرات العمر وخواص التربة (sat-age · mode idx)
// 5 طلبات Copernicus فقط لكل أرض:
//  1-2) Sentinel-1 شهرياً منذ 2015: VV (رطوبة التربة/الري) و VH (حجم التاج وجذوع الأشجار = مؤشر عمر) للأرض والمحيط
//  3-4) Sentinel-2 شهرياً منذ 2017 للأرض والمحيط: NDVI · NBR (الحرق) · SWIR1/SWIR2 (رطوبة وتسوية التربة) · BSI (تربة عارية) · ملوحة التربة العارية · مياه مكشوفة (تغدق)
//  5)   Sentinel-2 سنوياً للأرض: أقل خضرة في السنة (p10) وأعلاها (p90) لكل بكسل = منحنى نمو البستان
// جميع الحقوق محفوظة للمصمم والمطور - م/ أسامه حسن بدري - 01145060007
// =====================================================================
const STATS = "https://sh.dataspace.copernicus.eu/api/v1/statistics";
const CRS = "http://www.opengis.net/def/crs/OGC/1.3/CRS84";

async function stats(t: string, body: unknown) {
  let last = "";
  for (let k = 0; k < 3; k++) {
    if (k) await new Promise((r) => setTimeout(r, 2000 * k));
    const r = await fetch(STATS, { method: "POST", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (r.ok) return ((await r.json()).data || []) as any[];
    last = "stats_" + r.status + ":" + (await r.text()).slice(0, 160);
    if (r.status === 429 || r.status === 503) throw new Error("cdse_busy");
    if (r.status < 500) break;
  }
  throw new Error(last);
}

const ES_S1 = `//VERSION=3
function setup(){return{input:[{bands:["VV","VH","dataMask"]}],output:[{id:"o",bands:2,sampleType:"FLOAT32"},{id:"dataMask",bands:1}],mosaicking:"ORBIT"}}
function med(a){a.sort(function(x,y){return x-y});var m=a.length>>1;return a.length%2?a[m]:(a[m-1]+a[m])/2}
function db(x){return 10*Math.log(Math.max(x,1e-5))/Math.LN10}
function evaluatePixel(S){var a=[],b=[];for(var i=0;i<S.length;i++){if(!S[i].dataMask)continue;a.push(S[i].VV);b.push(S[i].VH)}
if(!a.length)return{o:[0,0],dataMask:[0]};return{o:[db(med(a)),db(med(b))],dataMask:[1]}}`;

const ES_S2M = `//VERSION=3
function setup(){return{input:[{bands:["B02","B03","B04","B08","B11","B12","SCL","dataMask"]}],output:[{id:"o",bands:9,sampleType:"FLOAT32"},{id:"dataMask",bands:1}],mosaicking:"ORBIT"}}
function med(a){a.sort(function(x,y){return x-y});var m=a.length>>1;return a.length%2?a[m]:(a[m-1]+a[m])/2}
function evaluatePixel(S){var N=[],R=[],W1=[],W2=[],BS=[],SI=[],MW=[],i;
for(i=0;i<S.length;i++){var s=S[i],c=s.SCL;if(!s.dataMask||c==0||c==1||c==3||c==8||c==9||c==10||c==11)continue;
 N.push((s.B08-s.B04)/(s.B08+s.B04+1e-6));R.push((s.B08-s.B12)/(s.B08+s.B12+1e-6));W1.push(s.B11);W2.push(s.B12);
 BS.push(((s.B11+s.B04)-(s.B08+s.B02))/((s.B11+s.B04)+(s.B08+s.B02)+1e-6));SI.push(Math.sqrt(Math.max(0,s.B02*s.B04)));MW.push((s.B03-s.B11)/(s.B03+s.B11+1e-6))}
if(!N.length)return{o:[0,0,0,0,0,0,0,0,0],dataMask:[0]};var nd=med(N),bare=nd<0.2?1:0;
return{o:[nd,med(R),med(W1),med(W2),med(BS),bare?med(SI):0,bare,med(MW)>0.1?1:0,nd>=0.22?1:0],dataMask:[1]}}`;

const ES_S2Y = `//VERSION=3
function setup(){return{input:[{bands:["B04","B08","SCL","dataMask"]}],output:[{id:"o",bands:4,sampleType:"FLOAT32"},{id:"dataMask",bands:1}],mosaicking:"ORBIT"}}
function pct(a,p){a.sort(function(x,y){return x-y});return a[Math.min(a.length-1,Math.max(0,Math.round(p*(a.length-1))))]}
function evaluatePixel(S){var N=[];for(var i=0;i<S.length;i++){var s=S[i],c=s.SCL;if(!s.dataMask||c==0||c==1||c==3||c==8||c==9||c==10||c==11)continue;N.push((s.B08-s.B04)/(s.B08+s.B04+1e-6))}
if(N.length<4)return{o:[0,0,0,0],dataMask:[0]};var p10=pct(N.slice(),0.1),p90=pct(N.slice(),0.9);return{o:[p10,p90,p10>=0.2?1:0,(p10>=0.1&&p90-p10<0.15)?1:0],dataMask:[1]}}`;

export async function ageSoil(t: string, ringLL: number[][], to: string) {
  const lons = ringLL.map((p) => p[0]), lats = ringLL.map((p) => p[1]);
  const cla = (Math.min(...lats) + Math.max(...lats)) / 2, kx = 111320 * Math.cos(cla * Math.PI / 180), ky = 110540;
  const d = 300, dx = d / kx, dy = d / ky;
  const x0 = Math.min(...lons) - dx, x1 = Math.max(...lons) + dx, y0 = Math.min(...lats) - dy, y1 = Math.max(...lats) + dy;
  let area = 0; for (let i = 0; i < ringLL.length - 1; i++) area += ringLL[i][0] * ringLL[i + 1][1] - ringLL[i + 1][0] * ringLL[i][1];
  const hole = area > 0 ? ringLL.slice().reverse() : ringLL;
  const G = { land: { type: "Polygon", coordinates: [ringLL] }, ring: { type: "Polygon", coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], hole] } } as Record<string, unknown>;
  const req = (geom: unknown, type: string, from: string, iv: string, ev: string, res: number, filt: any) => stats(t, {
    input: { bounds: { geometry: geom, properties: { crs: CRS } }, data: [{ type, dataFilter: filt, ...(type === "sentinel-1-grd" ? { processing: { backCoeff: "SIGMA0_ELLIPSOID", orthorectify: true, demInstance: "COPERNICUS" } } : {}) }] },
    aggregation: { timeRange: { from: from + "T00:00:00Z", to: to + "T23:59:59Z" }, aggregationInterval: { of: iv, lastIntervalBehavior: "SHORTEN" }, resx: res / kx, resy: res / ky, evalscript: ev },
    calculations: { default: {} },
  });
  const s1f = { acquisitionMode: "IW", polarization: "DV", resolution: "HIGH" };
  const J: Record<string, Promise<any[]>> = {
    s1L: req(G.land, "sentinel-1-grd", "2015-01-01", "P1M", ES_S1, 20, s1f),
    s1R: req(G.ring, "sentinel-1-grd", "2015-01-01", "P1M", ES_S1, 20, s1f),
    s2L: req(G.land, "sentinel-2-l2a", "2017-01-01", "P1M", ES_S2M, 10, { maxCloudCoverage: 60 }),
    s2R: req(G.ring, "sentinel-2-l2a", "2017-01-01", "P1M", ES_S2M, 20, { maxCloudCoverage: 60 }),
    s2Y: req(G.land, "sentinel-2-l2a", "2017-01-01", "P1Y", ES_S2Y, 10, { maxCloudCoverage: 60 }),
  };
  const keys = Object.keys(J), out: Record<string, any[]> = {}, errs: string[] = [];
  const rs = await Promise.allSettled(keys.map((k) => J[k]));
  rs.forEach((r, i) => { if (r.status === "fulfilled") out[keys[i]] = r.value; else errs.push(keys[i] + ":" + String((r.reason as Error)?.message || r.reason).slice(0, 90)); });
  if (errs.some((e) => /cdse_busy/.test(e))) throw new Error("cdse_busy");
  // نسبة الصلاحية = البكسلات الصالحة ÷ أقصى عدد صالح في أي فترة (عشان شكل الأرض داخل المستطيل ما يأثرش)
  const rows = (L: any[] = [], n: number, y = false) => { const px = (it: any) => { const s = it?.outputs?.o?.bands?.B0?.stats; return s ? (s.sampleCount || 0) - (s.noDataCount || 0) : 0; }; const mx = Math.max(1, ...L.map(px)); return L.map((it) => {
    const B = it?.outputs?.o?.bands; const s = B?.B0?.stats; if (!s || !(s.sampleCount > (s.noDataCount || 0))) return null;
    const v = px(it) / mx; if (v < 0.3) return null;
    const r: any[] = [String(it.interval?.from || "").slice(0, y ? 4 : 7)];
    for (let k = 0; k < n; k++) { const m = B?.["B" + k]?.stats?.mean; r.push(isFinite(m) ? +Number(m).toFixed(4) : null); }
    r.push(+v.toFixed(2)); return r;
  }).filter(Boolean); };
  return {
    ok: true, errs, to,
    s1: { cols: ["m", "vv", "vh", "valid"], land: rows(out.s1L, 2), ring: rows(out.s1R, 2) },
    s2: { cols: ["m", "ndvi", "nbr", "swir1", "swir2", "bsi", "si", "bare", "wat", "veg", "valid"], land: rows(out.s2L, 9), ring: rows(out.s2R, 9) },
    yr: { cols: ["y", "p10", "p90", "perm", "young", "valid"], land: rows(out.s2Y, 4, true) },
  };
}
