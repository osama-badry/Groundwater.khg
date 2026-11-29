// =====================================================================
// منظومة تراخيص الآبار بالخارجة — Worker على wells.osama-badry.com
// يعرض نفس المنظومة المنشورة على GitHub Pages (osama-badry.github.io/Groundwater.khg)
// من غير تحويل، فالرابطين شغالين مع بعض: التطبيق والبرنامج القديمين على github.io، والدومين الجديد
// البيانات واحدة لأن الكل بيتزامن مع نفس سيرفر Supabase
// جميع الحقوق محفوظة للمصمم والمطور - م/ أسامه حسن بدري - 01145060007
// =====================================================================
const ORIGIN = "https://osama-badry.github.io";
const BASE = "/Groundwater.khg";
export default {
  async fetch(req) {
    const u = new URL(req.url);
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method Not Allowed", { status: 405 });
    if (u.protocol === "http:") { u.protocol = "https:"; return Response.redirect(u.toString(), 301); }
    const up = ORIGIN + BASE + (u.pathname === "/" ? "/" : u.pathname) + u.search;
    const h = new Headers(req.headers); h.delete("cookie");
    const r = await fetch(up, { method: req.method, headers: h, redirect: "manual", cf: { cacheEverything: false } });
    const out = new Headers(r.headers);
    const loc = out.get("location");
    if (loc) out.set("location", loc.replace(ORIGIN + BASE, "").replace(/^\/Groundwater\.khg/, "") || "/");
    out.delete("x-github-request-id"); out.delete("via"); out.delete("x-served-by"); out.delete("x-cache"); out.delete("x-cache-hits"); out.delete("x-timer"); out.delete("x-fastly-request-id");
    if (u.pathname === "/sw.js" || u.pathname.endsWith(".html") || u.pathname === "/") out.set("cache-control", "no-cache");
    out.set("x-content-type-options", "nosniff");
    return new Response(r.body, { status: r.status, statusText: r.statusText, headers: out });
  },
};
