// Meting van buitenaf (28-12-2026). app.zeta.nl vraagt elke minuut hoe onze diensten er vanaf het internet uitzien:
// POST /_meting met de geheime sleutel (Worker-secret METING_SLEUTEL) en de lijst adressen uit de statusmodule.
// De lijst staat bewust niet in deze openbare repo (er staan namen van partners in). Geen opslag, geen kosten.
import { connect } from 'cloudflare:sockets';

const POORTEN = new Set([53, 80, 443, 465, 587, 993, 995, 5060, 5061]); // 25 kan niet vanaf Cloudflare
const MAX = 40;

function gelijk(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let v = 0;
  for (let i = 0; i < a.length; i++) v |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return v === 0;
}

async function web(url, detail) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return null;
    const r = await fetch(u.toString(), { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'ZETA-Status-buiten/1.0 (+https://status.zeta.nl)' } });
    detail[url] = r.status;
    return r.status >= 200 && r.status < 400;
  } catch (e) {
    detail[url] = String((e && e.message) || e).slice(0, 120);
    return false;
  }
}

async function poort(adres) {
  const i = adres.lastIndexOf(':');
  const host = adres.slice(0, i), p = Number(adres.slice(i + 1));
  if (!host || !POORTEN.has(p)) return null;
  let s;
  try {
    s = connect({ hostname: host, port: p });
    await Promise.race([s.opened, new Promise((_, nee) => setTimeout(() => nee(new Error('tijd')), 5000))]);
    return true;
  } catch {
    return false;
  } finally {
    try { s && s.close(); } catch {}
  }
}

export async function meting(request, env) {
  if (request.method !== 'POST' || !env.METING_SLEUTEL || !gelijk(request.headers.get('X-Meting-Sleutel') || '', env.METING_SLEUTEL)) {
    return new Response('Niet gevonden', { status: 404 });
  }
  let lijst;
  try {
    lijst = await request.json();
  } catch {
    return new Response('Ongeldige lijst', { status: 400 });
  }
  const webs = (Array.isArray(lijst.web) ? lijst.web : []).filter((x) => typeof x === 'string');
  const poorten = (Array.isArray(lijst.poort) ? lijst.poort : []).filter((x) => typeof x === 'string');
  if (webs.length + poorten.length > MAX) {
    return new Response('Te veel adressen', { status: 413 });
  }
  const detail = {};
  const [w, p] = await Promise.all([Promise.all(webs.map((x) => web(x, detail))), Promise.all(poorten.map(poort))]);
  const uit = { web: {}, poort: {}, plek: (request.cf && request.cf.colo) || null, gemeten_op: new Date().toISOString(), detail };
  webs.forEach((x, i) => { if (w[i] !== null) uit.web[x] = w[i]; });
  poorten.forEach((x, i) => { if (p[i] !== null) uit.poort[x] = p[i]; });
  return new Response(JSON.stringify(uit), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
