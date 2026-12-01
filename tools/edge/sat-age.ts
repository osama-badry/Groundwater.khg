// =====================================================================
// منظومة تراخيص الآبار بالخارجة — دالة عمر الزراعات وخواص التربة (sat-age)
// mode=ls : أرشيف Landsat 1984–2016 (USGS Collection 2 عبر Microsoft Planetary Computer · لا يستهلك حصة Copernicus)
// mode=idx: 5 طلبات Copernicus (رادار VV/VH · NBR · SWIR · BSI · ملوحة · مياه · منحنى النمو السنوي)
// جميع الحقوق محفوظة للمصمم والمطور - م/ أسامه حسن بدري - 01145060007
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { lsHist } from "./ls-hist.ts";
import { ageSoil } from "./age-soil.ts";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-dev-key", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { ...CORS, "Content-Type": "application/json" } });
let tok: { v: string; exp: number } | null = null;
async function cdseToken() {
  if (tok && Date.now() < tok.exp - 60000) return tok.v;
  const id = Deno.env.get("CDSE_CLIENT_ID"), sec = Deno.env.get("CDSE_CLIENT_SECRET");
  if (!id || !sec) throw new Error("no_cdse_secret");
  const r = await fetch("https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: sec }) });
  if (!r.ok) throw new Error("cdse_auth_" + r.status);
  const j = await r.json(); tok = { v: j.access_token, exp: Date.now() + (j.expires_in || 600) * 1000 }; return tok.v;
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const auth = req.headers.get("Authorization") || "";
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth, "x-dev-key": req.headers.get("x-dev-key") || "" } } });
    const { data: role, error: re } = await sb.rpc("my_role");
    if (re || role === null || ![0, 1, 2, 4, 5, 7].includes(Number(role))) return json({ error: "forbidden" }, 403);
    const b = await req.json();
    const P: number[][] = Array.isArray(b.poly) ? b.poly : [];
    if (P.length < 3 || P.length > 400 || P.some((p) => !isFinite(+p[0]) || !isFinite(+p[1]) || +p[0] < 20 || +p[0] > 32 || +p[1] < 24 || +p[1] > 37)) return json({ error: "bad_poly" }, 400);
    const ring = P.map((p) => [Number(p[1]), Number(p[0])]); if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push(ring[0]);
    if (b.mode === "ls") {
      const y0 = Math.max(1984, Math.min(2016, +b.y0 || 1984)), y1 = Math.max(y0, Math.min(2016, +b.y1 || 2016));
      if (y1 - y0 > 12) return json({ error: "range_too_long" }, 400);
      return json({ ok: true, ...(await lsHist(ring, y0, y1)) });
    }
    const to = /^\d{4}-\d{2}-\d{2}$/.test(String(b.to || "")) ? String(b.to) : new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
    return json(await ageSoil(await cdseToken(), ring, to));
  } catch (e) {
    const m = String((e as Error).message || e);
    return json({ error: m.split(":")[0], detail: m.slice(0, 200) }, /cdse_busy/.test(m) ? 503 : 500);
  }
});
