// =====================================================================
// منظومة تراخيص الآبار بالخارجة — دالة الأقمار الصناعية (Sentinel-2)
// تحسب المساحة المزروعة شهرياً داخل حدود الأرض بين تاريخين (مؤشر الخضرة NDVI)
// المفاتيح السرية تُحفظ في إعدادات Supabase فقط: CDSE_CLIENT_ID و CDSE_CLIENT_SECRET
// جميع الحقوق محفوظة للمصمم والمطور - م/ أسامه حسن بدري - 01145060007
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { runV6 } from "./sat-v6.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-dev-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const ALLOWED = [0, 1, 2, 3, 4, 5, 6, 7, 8]; // كل الأدوار — الصلاحية التفصيلية (مثل فحص تاريخ الحفر) يحددها الأدمن داخل البرنامج، والجهاز لازم يكون متفعّل
const TOKEN_URL = "https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token";
const STATS_URL = "https://sh.dataspace.copernicus.eu/api/v1/statistics";
const PROC_URL = "https://sh.dataspace.copernicus.eu/api/v1/process";

let tok: { v: string; exp: number } | null = null;
async function cdseToken(): Promise<string> {
  if (tok && Date.now() < tok.exp - 60_000) return tok.v;
  const id = Deno.env.get("CDSE_CLIENT_ID"), sec = Deno.env.get("CDSE_CLIENT_SECRET");
  if (!id || !sec) throw new Error("no_cdse_secret");
  const r = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: sec }),
  });
  if (!r.ok) throw new Error("cdse_auth_" + r.status);
  const j = await r.json();
  tok = { v: j.access_token, exp: Date.now() + (j.expires_in || 600) * 1000 };
  return tok.v;
}

// أقصى خضرة خلال الشهر لكل نقطة (10 م) بعد استبعاد السحب والظلال
const EVAL = (thr: number, BANDS: string, BAD: string) => `//VERSION=3
function setup(){return{input:[{bands:${BANDS}}],output:[{id:"crop",bands:1,sampleType:"UINT8"},{id:"ndvi",bands:1,sampleType:"FLOAT32"},{id:"dataMask",bands:1}],mosaicking:"ORBIT"}}
function evaluatePixel(S){let mx=-1,ok=0;for(const s of S){if(!s.dataMask)continue;if(${BAD})continue;const n=(s.B08-s.B04)/(s.B08+s.B04+1e-6);if(n>mx)mx=n;ok=1}
return{crop:[ok&&mx>=${thr}?1:0],ndvi:[ok?mx:0],dataMask:[ok]}}`;

const EVAL_IMG = `//VERSION=3
function setup(){return{input:["B02","B03","B04","B08","dataMask"],output:{bands:4}}}
function evaluatePixel(s){const n=(s.B08-s.B04)/(s.B08+s.B04+1e-6);const k=2.8;
if(n>=0.3)return[0.1,0.75,0.2,s.dataMask];return[k*s.B04,k*s.B03,k*s.B02,s.dataMask]}`;

// تصنيف نوع الزراعة خلال 12 شهراً: نخيل/أشجار مستديمة (أخضر معظم الشهور) أو موسمية · اللون الحقيقي في RGB والتصنيف في قناة الشفافية (255 خلفية · 254 مستديمة · 253 موسمية)
function evalCls(l1c: boolean) {
  return `//VERSION=3
function setup(){return{input:["B02","B03","B04","B08"${l1c ? "" : ',"SCL"'},"dataMask"],output:{bands:4,sampleType:"UINT8"},mosaicking:"ORBIT"}}
function ok(s){if(!s.dataMask)return false;${l1c ? "return s.B02<0.22;" : "return !(s.SCL==3||s.SCL==8||s.SCL==9||s.SCL==10);"}}
function evaluatePixel(S){var g=0,v=0,bg=null;for(var i=0;i<S.length;i++){var s=S[i];if(!ok(s))continue;v++;if((s.B08-s.B04)/(s.B08+s.B04+1e-6)>=0.3)g++;if(!bg)bg=s}
if(!bg){for(var j=0;j<S.length;j++){if(S[j].dataMask){bg=S[j];break}}}if(!bg)return[0,0,0,0];var k=2.8*255,c=function(x){return Math.max(0,Math.min(255,Math.round(k*x)))};
var f=v?g/v:0,a=255;if(v>=3&&f>=0.75)a=254;else if(v>=3&&f>=0.15)a=253;return[c(bg.B04),c(bg.B03),c(bg.B02),a]}`;
}

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

function json(o: unknown, st = 200) {
  return new Response(JSON.stringify(o), { status: st, headers: { ...CORS, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    // 1) التحقق من المستخدم ودوره
    const auth = req.headers.get("Authorization") || "";
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: auth, "x-dev-key": req.headers.get("x-dev-key") || "" } },
    });
    const { data: role, error: re } = await sb.rpc("my_role");
    if (re || role === null || !ALLOWED.includes(Number(role))) return json({ error: "forbidden" }, 403);

    // 2) المدخلات
    const b = await req.json();
    const ring: number[][] = (b.poly || []).map((p: number[]) => [Number(p[1]), Number(p[0])]); // [lon,lat]
    if (ring.length < 3 || ring.some((p) => !isFinite(p[0]) || !isFinite(p[1]))) return json({ error: "bad_poly" }, 400);
    if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push(ring[0]);
    const from = String(b.from || ""), to = String(b.to || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) return json({ error: "bad_dates" }, 400);
    if (from < "2015-07-01") return json({ error: "too_old" }, 400);
    const months = (new Date(to).getTime() - new Date(from).getTime()) / 2.63e9;
    if (months > 144) return json({ error: "range_too_long" }, 400);
    const thr = Math.min(0.6, Math.max(0.15, Number(b.thr) || 0.3));
    // مصدر الصور: L2A (مصححة من الغلاف الجوي + خريطة السحب الرسمية) أو L1C (قبل التصحيح · متاحة من 2015) مع كشف سحب مبسّط
    // sensor=ls: قمر Landsat 8/9 المستقل (دقة 30 م · متاح من 2015) للتأكيد المزدوج على نتائج Sentinel-2 في المطالبات
    const LS = b.sensor === "ls";
    const L1C = !LS && b.coll === "l1c";
    const DT = LS ? "landsat-ot-l1" : L1C ? "sentinel-2-l1c" : "sentinel-2-l2a";
    const BANDS = LS ? '["B04","B05","BQA","dataMask"]' : L1C ? '["B02","B03","B04","B08","B10","dataMask"]' : '["B04","B08","SCL","dataMask"]';
    const BAD = LS ? "(s.BQA&1)||((s.BQA>>1)&1)||((s.BQA>>3)&1)||((s.BQA>>4)&1)" : L1C ? "(s.B10>0.012)||(((s.B02+s.B03+s.B04)/3)>0.28&&(s.B04-s.B02)<0.15*((s.B02+s.B03+s.B04)/3))" : "s.SCL==3||s.SCL==8||s.SCL==9||s.SCL==10";
    const RES = LS ? 30 : 10;
    const geometry = { type: "Polygon", coordinates: [ring] };
    const crs = "http://www.opengis.net/def/crs/OGC/1.3/CRS84";
    const t = await cdseToken();

    // 3) صورة شهر واحد (اختياري)
    if (b.img) {
      const m = String(b.img); // YYYY-MM
      const lat = ring[0][1], dx = 10 / (111320 * Math.cos(lat * Math.PI / 180)), dy = 10 / 110540;
      const pr = await fetch(PROC_URL, {
        method: "POST",
        headers: { Authorization: "Bearer " + t, "Content-Type": "application/json", Accept: "image/png" },
        body: JSON.stringify({
          input: { bounds: { geometry, properties: { crs } }, data: [{ type: DT, dataFilter: b.cls ? { timeRange: { from: from + "T00:00:00Z", to: to + "T23:59:59Z" }, maxCloudCoverage: 60 } : { timeRange: { from: from + "T00:00:00Z", to: to + "T23:59:59Z" }, mosaickingOrder: "leastCC", maxCloudCoverage: 40 } }] },
          output: { resx: dx, resy: dy, responses: [{ identifier: "default", format: { type: "image/png" } }] },
          evalscript: b.cls ? evalCls(L1C) : EVAL_IMG,
        }),
      });
      if (!pr.ok) return json({ error: "img_" + pr.status }, 502);
      return new Response(await pr.arrayBuffer(), { headers: { ...CORS, "Content-Type": "image/png" } });
    }

    // 3-ب) مسح منطقة كاملة (مستطيل) لاكتشاف الزراعات: صورة قناع أبيض/أسود بدقة 20 م (أقصى خضرة خلال الفترة)
    if (b.scan) {
      const bb = (Array.isArray(b.scan) ? b.scan : []).map(Number); // [lon0,lat0,lon1,lat1]
      if (bb.length !== 4 || bb.some((v: number) => !isFinite(v)) || bb[2] <= bb[0] || bb[3] <= bb[1] || bb[2] - bb[0] > 0.25 || bb[3] - bb[1] > 0.25) return json({ error: "bad_bbox" }, 400);
      const res_ = 20, la0 = (bb[1] + bb[3]) / 2;
      const w = Math.min(1500, Math.round((bb[2] - bb[0]) * 111320 * Math.cos(la0 * Math.PI / 180) / res_)), h = Math.min(1500, Math.round((bb[3] - bb[1]) * 110540 / res_));
      const thrS = Math.min(0.6, Math.max(0.2, Number(b.thr) || 0.32));
      const pr = await fetch(PROC_URL, {
        method: "POST",
        headers: { Authorization: "Bearer " + t, "Content-Type": "application/json", Accept: "image/png" },
        body: JSON.stringify({
          input: { bounds: { bbox: bb, properties: { crs } }, data: [{ type: "sentinel-2-l2a", dataFilter: { timeRange: { from: from + "T00:00:00Z", to: to + "T23:59:59Z" }, maxCloudCoverage: 50 } }] },
          output: { width: w, height: h, responses: [{ identifier: "default", format: { type: "image/png" } }] },
          evalscript: `//VERSION=3
function setup(){return{input:["B04","B08","SCL","dataMask"],output:{bands:1,sampleType:"UINT8"},mosaicking:"ORBIT"}}
function evaluatePixel(S){var n=[];for(var i=0;i<S.length;i++){var s=S[i];if(!s.dataMask||s.SCL==3||s.SCL==8||s.SCL==9||s.SCL==10)continue;n.push((s.B08-s.B04)/(s.B08+s.B04+1e-6))}
if(n.length<2)return[0];n.sort(function(a,b){return a-b});var p=n[Math.floor(n.length*0.6)];return[p>=${thrS}?255:0]}`,
        }),
      });
      if (!pr.ok) return json({ error: "scan_" + pr.status, detail: (await pr.text()).slice(0, 160) }, 502);
      return new Response(await pr.arrayBuffer(), { headers: { ...CORS, "Content-Type": "image/png", "X-Scan-Size": w + "x" + h } });
    }

    // 3-ج) مؤشر الملوحة (إنذار مبكر): متوسط مؤشرات الملوحة على التربة المكشوفة داخل الأرض مقارنة بالمحيط
    if (b.si) {
      const refRing: number[][] = (b.ref || []).map((p: number[]) => [Number(p[1]), Number(p[0])]);
      if (refRing.length >= 3 && (refRing[0][0] !== refRing[refRing.length - 1][0] || refRing[0][1] !== refRing[refRing.length - 1][1])) refRing.push(refRing[0]);
      const lat_ = ring[0][1], rx_ = 20 / (111320 * Math.cos(lat_ * Math.PI / 180)), ry_ = 20 / 110540;
      const ES = `//VERSION=3
function setup(){return{input:[{bands:["B02","B04","B08","B11","B12","SCL","dataMask"]}],output:[{id:"si",bands:1,sampleType:"FLOAT32"},{id:"nd",bands:1,sampleType:"FLOAT32"},{id:"bare",bands:1,sampleType:"UINT8"},{id:"dataMask",bands:1}],mosaicking:"ORBIT"}}
function med(a){a.sort(function(x,y){return x-y});return a[Math.floor(a.length/2)]}
function evaluatePixel(S){var A=[],B=[],N=[];for(var i=0;i<S.length;i++){var s=S[i];if(!s.dataMask||s.SCL==3||s.SCL==8||s.SCL==9||s.SCL==10)continue;N.push((s.B08-s.B04)/(s.B08+s.B04+1e-6));A.push(Math.sqrt(Math.max(0,s.B02*s.B04)));B.push((s.B11-s.B12)/(s.B11+s.B12+1e-6))}
if(!N.length)return{si:[0],nd:[0],bare:[0],dataMask:[0]};var bare=med(N)<0.2?1:0;return{si:[bare?med(A):0],nd:[bare?med(B):0],bare:[bare],dataMask:[1]}}`;
      const one = async (geo: unknown) => {
        for (let k = 0; k < 3; k++) {
          if (k) await new Promise((r) => setTimeout(r, 1500 * k));
          const sr = await fetch(STATS_URL, { method: "POST", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify({
            input: { bounds: { geometry: geo, properties: { crs } }, data: [{ type: "sentinel-2-l2a", dataFilter: { maxCloudCoverage: 40 } }] },
            aggregation: { timeRange: { from: from + "T00:00:00Z", to: to + "T23:59:59Z" }, aggregationInterval: { of: "P400D", lastIntervalBehavior: "SHORTEN" }, evalscript: ES, resx: rx_, resy: ry_ },
            calculations: { default: {} } }) });
          if (sr.ok) {
            const o = ((await sr.json()).data || [])[0]?.outputs || {};
            const bare = Number(o.bare?.bands?.B0?.stats?.mean ?? 0);
            return { bare, si: bare > 0.02 ? Number(o.si?.bands?.B0?.stats?.mean ?? 0) / bare : null, ndsi: bare > 0.02 ? Number(o.nd?.bands?.B0?.stats?.mean ?? 0) / bare : null };
          }
          if (!(sr.status === 429 || sr.status >= 500)) return { err: "stats_" + sr.status };
        }
        return { err: "busy" };
      };
      const land = await one(geometry);
      const ref = refRing.length >= 4 ? await one({ type: "Polygon", coordinates: [refRing] }) : null;
      return json({ ok: true, land, ref });
    }

    // 4) الإحصاء الشهري بالشهور الميلادية:
    //    الشهر الأول والأخير يُحسبان من/حتى التاريخ المحدد فقط، ويناير 2023 يُقسم عند تاريخ بدء العمل باللائحة التنفيذية (6 يناير 2023 افتراضياً، أو ما يرسله التطبيق في reg)
    const lat = ring[0][1], rx = RES / (111320 * Math.cos(lat * Math.PI / 180)), ry = RES / 110540;
    const PWQ = Number(b.pw) === 1 && Number(b.v) >= 6; // 17/12: التطبيق الجديد بيطلب وزن بكسلات الحدود بنسبة الجزء اللي جوه الأرض
    const REG = typeof b.reg === "string" && /^2023-01-(0[5-9]|1[0-9]|2[0-9])$/.test(b.reg) ? b.reg : "2023-01-05";
    const pad = (n: number) => String(n).padStart(2, "0");
    const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
    type Seg = { m: string; a: string; b: string; part: string; full: boolean };
    const segs: Seg[] = [];
    let y = +from.slice(0, 4), mo = +from.slice(5, 7);
    while (`${y}-${pad(mo)}` <= to.slice(0, 7)) {
      const m = `${y}-${pad(mo)}`, f0 = `${m}-01`, l0 = `${m}-${pad(lastDay(y, mo))}`;
      const a = from > f0 ? from : f0, e = to < l0 ? to : l0;
      if (a < REG && e >= REG) {
        segs.push({ m, a, b: new Date(Date.parse(REG) - 864e5).toISOString().slice(0, 10), part: "pre", full: false });
        segs.push({ m, a: REG, b: e, part: "post", full: false });
      } else segs.push({ m, a, b: e, part: "", full: a === f0 && e === l0 });
      if (++mo > 12) { mo = 1; y++; }
    }
    // 5) الختم الرقمي: تُحفظ النتيجة كما خرجت من القمر الصناعي في جدول لا يُعدل ولا يُمسح (بمفتاح الخدمة المحفوظ في Supabase فقط)
    const sealIt = async (payload: Record<string, unknown>, mode_: string) => {
      if (b.seal && Number.isFinite(Number(b.rid))) {
        try {
          const reqd = { rid: Number(b.rid), poly: b.poly, from, to, mode: mode_, reg: REG, fair: b.fair === true, sensor: LS ? "landsat" : "sentinel2", ...(PWQ ? { pw: 1 } : {}) };
          const body = JSON.stringify(payload), h = await sha256(JSON.stringify(reqd) + "|" + body);
          const { data: u } = await sb.auth.getUser();
          const adm = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
          const { data: row, error: se } = await adm.from("sat_seal").insert({ rid: Number(b.rid), uid: u?.user?.id ?? null, sensor: reqd.sensor, h, req: reqd, res: payload }).select("id,at").single();
          payload.seal = se ? null : { id: row.id, h, at: row.at };
          if (se) payload.seal_err = String(se.message || se.code || "seal").slice(0, 120);
        } catch (e) { payload.seal = null; payload.seal_err = String((e as Error).message || e).slice(0, 120); }
      }
      return payload;
    };
    // 4-أ) المحرك v6 لكل بكسل 10 م (التحليلات الجديدة من 2017): MSAVI≥0.18 و NDVI≥0.22 · أو ري مستمر · أو بستان صغير · أو أرض مروية داكنة (SWIR2) · أو زراعة حديثة من أول شهر
    if (Number(b.v) >= 6 && !LS && !L1C && from >= "2017-01-01") {
      const r6 = await runV6(t, ring, segs, PWQ);
      const p6: Record<string, unknown> = { ok: true, sensor: "sentinel2", coll: "l2a", thr: 0.18, mode: "trees", method: "v6", fair: b.fair === true ? 1 : 0, base: null, months: r6.months, px6: r6.px6, pu: r6.pu };
      return json(await sealIt(p6, "v6"));
    }
    const mode = b.mode === "field" ? "field" : "trees"; // field: حد ثابت · trees: حد تكيّفي + ثبات الخضرة
    // إعادة المحاولة تلقائياً عند انشغال خدمة Copernicus (429 / 5xx) بتأخير متزايد
    const post = async (body: any) => {
      if (LS && body?.aggregation?.evalscript) body.aggregation.evalscript = String(body.aggregation.evalscript).replace(/s\.B08/g, "s.B05");
      let last = "";
      for (let k = 0; k < 4; k++) {
        if (k) await new Promise((r) => setTimeout(r, 1500 * 2 ** (k - 1) + Math.random() * 500));
        let sr: Response;
        try { sr = await fetch(STATS_URL, { method: "POST", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
        catch (e) { last = "stats_net:" + String((e as Error).message || e).slice(0, 80); continue; }
        if (sr.ok) return ((await sr.json()).data || []) as any[];
        last = "stats_" + sr.status + ":" + (await sr.text()).slice(0, 160);
        if (!(sr.status === 429 || sr.status >= 500)) break;
      }
      throw new Error(last);
    };
    const stats = (a: string, e: string, thrX: number) => post({
      input: { bounds: { geometry, properties: { crs } }, data: [{ type: DT, dataFilter: { maxCloudCoverage: 60 } }] },
      aggregation: { timeRange: { from: a + "T00:00:00Z", to: e + "T23:59:59Z" }, aggregationInterval: { of: "P1M", lastIntervalBehavior: "SHORTEN" }, evalscript: EVAL(thrX, BANDS, BAD), resx: rx, resy: ry },
      calculations: { default: {} },
    });
    const pick = (d: any) => {
      const c = d?.outputs?.crop?.bands?.B0?.stats || {}, n = d?.outputs?.ndvi?.bands?.B0?.stats || {};
      const tot = c.sampleCount || 0, nod = c.noDataCount || 0;
      return { frac: tot && tot > nod ? (c.mean ?? null) : null, ndvi: n.mean ?? null, valid: tot ? (tot - nod) / tot : 0, px: tot - nod } as any;
    };
    const res: Record<string, any> = {};
    const key = (sg: Seg) => sg.m + "|" + sg.part + "|" + sg.a;

    // ---- (أ) خط الأساس: خضرة الصحراء المحيطة بالأرض (المئين 20 داخل إطار موسّع 250 م) ----
    let baseN = 0.11, baseM = 0.07, baseOk = false;
    if (mode === "trees") {
      try {
        const lons = ring.map((p) => p[0]), lats = ring.map((p) => p[1]);
        const dLon = 250 / (111320 * Math.cos(lat * Math.PI / 180)), dLat = 250 / 110540;
        const x0 = Math.min(...lons) - dLon, x1 = Math.max(...lons) + dLon, y0 = Math.min(...lats) - dLat, y1 = Math.max(...lats) + dLat;
        const bbox = { type: "Polygon", coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] };
        const bEnd = segs[Math.min(segs.length, 12) - 1].b;
        const d = await post({
          input: { bounds: { geometry: bbox, properties: { crs } }, data: [{ type: DT, dataFilter: { maxCloudCoverage: 40 } }] },
          aggregation: { timeRange: { from: segs[0].a + "T00:00:00Z", to: bEnd + "T23:59:59Z" }, aggregationInterval: { of: "P400D", lastIntervalBehavior: "SHORTEN" }, resx: rx * 2, resy: ry * 2, evalscript: `//VERSION=3
function setup(){return{input:[{bands:${BANDS}}],output:[{id:"n",bands:1,sampleType:"FLOAT32"},{id:"m",bands:1,sampleType:"FLOAT32"},{id:"dataMask",bands:1}],mosaicking:"ORBIT"}}
function med(a){if(!a.length)return 0;a.sort(function(x,y){return x-y});return a[Math.floor(a.length/2)]}
function evaluatePixel(S){var N=[],M=[];for(var i=0;i<S.length;i++){var s=S[i];if(!s.dataMask||${BAD})continue;N.push((s.B08-s.B04)/(s.B08+s.B04+1e-6));var q=2*s.B08+1;M.push((q-Math.sqrt(Math.max(0,q*q-8*(s.B08-s.B04))))/2)}
return{n:[med(N)],m:[med(M)],dataMask:[N.length?1:0]}}` },
          calculations: { default: { statistics: { default: { percentiles: { k: [20] } } } } },
        });
        const pc = (o: any) => { const p = o?.bands?.B0?.stats?.percentiles; const v = p ? Number(Object.values(p)[0]) : NaN; return isFinite(v) ? v : NaN; };
        const n = pc(d[0]?.outputs?.n), m = pc(d[0]?.outputs?.m);
        if (isFinite(n)) { baseN = Math.min(0.16, Math.max(0.04, n)); baseOk = true; }
        if (isFinite(m)) baseM = Math.min(0.12, Math.max(0.02, m));
      } catch (_) { /* نستخدم القيم الافتراضية لتربة الصحراء */ }
    }
    const thrN = mode === "field" ? thr : Math.min(0.30, Math.max(0.14, baseN + 0.07));
    const thrM = mode === "field" ? 9 : Math.max(0.09, baseM + 0.05);

    // ---- (ب) تحليل كل نافذة (حتى 12 فترة) في طلب واحد: خضرة كل فترة + ثبات الخضرة (أشجار دائمة) ----
    const WIN = (W: Seg[]) => {
      const R = W.map((sg) => [Date.parse(sg.a + "T00:00:00Z"), Date.parse(sg.b + "T23:59:59Z")]);
      const N = W.length;
      return `//VERSION=3
var R=${JSON.stringify(R)},N=${N},TN=${thrN},TM=${thrM},FLD=${mode === "field" ? 1 : 0},FAIR=${b.fair === true ? 1 : 0};
function setup(){return{input:[{bands:${BANDS}}],output:[{id:"veg",bands:N,sampleType:"UINT8"},{id:"sea",bands:N,sampleType:"UINT8"},{id:"val",bands:N,sampleType:"UINT8"},{id:"ndv",bands:N,sampleType:"FLOAT32"},{id:"nsc",bands:N,sampleType:"UINT8"},{id:"tree",bands:1,sampleType:"UINT8"},{id:"dataMask",bands:1}],mosaicking:"ORBIT"}}
function med(a){a.sort(function(x,y){return x-y});return a[Math.floor(a.length/2)]}
function evaluatePixel(S,scenes){var L=(scenes&&(scenes.orbits||scenes.tiles))||scenes||[];var A=[],B=[],i,k;for(k=0;k<N;k++){A.push([]);B.push([])}
for(i=0;i<S.length;i++){var s=S[i];if(!s.dataMask||${BAD})continue;var sc=L[i]||{};var d=Date.parse(sc.dateFrom||sc.date||"");if(!(d>0))continue;
 for(k=0;k<N;k++)if(d>=R[k][0]&&d<=R[k][1]){A[k].push((s.B08-s.B04)/(s.B08+s.B04+1e-6));var q=2*s.B08+1;B[k].push((q-Math.sqrt(Math.max(0,q*q-8*(s.B08-s.B04))))/2);break}}
var veg=[],val=[],ndv=[],sea=[],nsc=[],nv=0,ng=0,any=0;
// عدالة: لا تُعتمد خضرة صورة واحدة شاذة (سحابة رقيقة/ظل) إذا توفرت 3 صور أو أكثر في الشهر · يُؤخذ ثاني أعلى قيمة بدلاً من الأعلى
for(k=0;k<N;k++){nsc.push(Math.min(255,A[k].length));if(!A[k].length){veg.push(0);val.push(0);ndv.push(0);continue}var mx=Math.max.apply(null,A[k]),md=med(A[k]),mm=med(B[k]);var s2=mx;if(FAIR&&A[k].length>=3){var so=A[k].slice().sort(function(x,y){return y-x});s2=so[1]}var g=FLD?(s2>=TN):(md>=TN||mm>=TM||s2>=0.3);veg.push(g?1:0);val.push(1);ndv.push(mx);nv++;any=1;if(g)ng++}
var tree=(!FLD&&nv>=1&&ng>=Math.max(nv>=4?3:nv,Math.ceil(nv*0.75)))?1:0;
for(k=0;k<N;k++){sea.push(val[k]&&veg[k]&&!tree?1:0);if(tree&&val[k])veg[k]=1}
return{veg:veg,sea:sea,val:val,ndv:ndv,nsc:nsc,tree:[tree],dataMask:[any]}}`;
    };
    const wins: Seg[][] = [];
    for (let i = 0; i < segs.length; i += 12) wins.push(segs.slice(i, i + 12));
    let method = "v3";
    const runWin = async (W: Seg[]) => {
      try {
        const d = await post({
          input: { bounds: { geometry, properties: { crs } }, data: [{ type: DT, dataFilter: { maxCloudCoverage: 60 } }] },
          aggregation: { timeRange: { from: W[0].a + "T00:00:00Z", to: W[W.length - 1].b + "T23:59:59Z" }, aggregationInterval: { of: "P400D", lastIntervalBehavior: "SHORTEN" }, evalscript: WIN(W), resx: rx, resy: ry },
          calculations: { default: {} },
        });
        const o = d[0]?.outputs; if (!o?.veg?.bands) throw new Error("no_output");
        const mean = (id: string, k: number) => Number(o[id]?.bands?.["B" + k]?.stats?.mean ?? 0);
        const tree = mean("tree", 0), st = o.veg.bands.B0?.stats || {}, px = (st.sampleCount || 0) - (st.noDataCount || 0);
        W.forEach((sg, k) => {
          const v = mean("val", k);
          res[key(sg)] = v > 0.5
            ? { frac: Math.min(1, mean("veg", k) / v), tree: Math.min(tree, mean("veg", k) / v), sea: Math.min(1, mean("sea", k) / v), ndvi: mean("ndv", k) / v, valid: v, px, nsc: +(mean("nsc", k) / v).toFixed(1) }
            : { frac: null, tree: null, sea: null, ndvi: null, valid: v, px };
        });
      } catch (_) {
        // احتياطي: الطريقة الشهرية البسيطة بالحد التكيّفي
        method = "v2";
        const jobs: Seg[][] = [];
        for (const sg of W) { const last = jobs[jobs.length - 1]; if (sg.full && last && last[0].full) last.push(sg); else jobs.push([sg]); }
        for (const job of jobs) {
          const data = await stats(job[0].a, job[job.length - 1].b, thrN);
          if (job.length === 1) res[key(job[0])] = pick(data[0]);
          else for (const sg of job) res[key(sg)] = pick(data.find((x) => String(x.interval?.from || "").slice(0, 7) === sg.m));
        }
      }
    };
    for (let i = 0; i < wins.length; i += 2) await Promise.all(wins.slice(i, i + 2).map(runWin));
    const out = segs.map((sg) => ({ m: sg.m, a: sg.a, b: sg.b, part: sg.part, ...(res[key(sg)] || { frac: null, ndvi: null, valid: 0, px: 0 }) }));
    const payload: Record<string, unknown> = { ok: true, sensor: LS ? "landsat" : "sentinel2", coll: LS ? "ls-l1" : L1C ? "l1c" : "l2a", thr: +thrN.toFixed(2), mode, method, fair: b.fair === true ? 1 : 0, base: baseOk ? +baseN.toFixed(3) : null, months: out };
    return json(await sealIt(payload, mode));
  } catch (e) {
    const m = String((e as Error).message || e);
    return json({ error: m.split(":")[0], detail: m.slice(0, 200) }, /^stats_(429|5)|cdse_busy/.test(m) ? 503 : 500);
  }
});
