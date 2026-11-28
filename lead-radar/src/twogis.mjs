// Сбор компаний из городского справочника 2ГИС без официального API-ключа.
//
// Как это работает:
//  1) Страница 2gis.ru отдаёт в inline-скрипте __customcfg: sessionId, userId и searchUserHash.
//  2) Запросы к каталогу подписываются параметром r. Подпись воспроизводит алгоритм из
//     клиентского JS 2ГИС: r = hash32(secret, hash32(path + canonical_params)).
//  3) Ни ключ разработчика, ни регистрация не нужны — используется тот же ключ сайта
//     и та же сессия, что и у обычного посетителя сайта.
//
// Официальный API-ключ (profile.twogisKey / TWOGIS_KEY) по-прежнему можно передать,
// но он больше не обязателен.
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const SITE_KEY = "c7f1a769-c8a5-4636-b14d-d8c987808a12";
const SIGN_SECRET = "baf4c54e9dae";
const API_URL = "https://catalog.api.2gis.ru/3.0/items";
const SHV = "2026-11-27-20";
const SESSION_TTL = 25 * 60 * 1000;

// Запасные сессии: если страница 2gis.ru недоступна из окружения приложения,
// пробуем рабочие сессии, зафиксированные ранее.
const FALLBACK_SESSIONS = [
  { sessionId: "2c22137b-f47a-460a-81a5-5d89059efd2f", userId: "e7d712e2-6f1c-4d43-9d1a-451f22846e1c", searchUserHash: "3631363861508274021" },
  { sessionId: "b8a5f0ba-cf4c-4e4f-96db-479dcc40248d", userId: "865fe61b-d66d-4f8d-b3a5-db6867942a60", searchUserHash: "7075496298710119992" },
];

const FIELDS = [
  "items.ads",
  "items.name",
  "items.stop_factors",
  "items.reviews",
  "items.schedule",
  "items.schedule_special",
  "items.context",
  "items.name_ex",
  "items.timezone_offset",
  "items.flags",
  "items.floor_id",
  "items.has_exchange",
  "items.temporary_unavailable_atm_services",
  "items.friends",
  "search_attributes",
  "items.has_ads_model",
  "items.adm_div",
  "items.contact_groups",
  "items.point",
  "items.address",
  "items.links",
  "items.org",
  "items.detailed_address",
].join(",");

// Типы объектов, которые 2ГИС ждёт в этом запросе (список из живого запроса страницы).
const TYPES = [
  "adm_div.city",
  "adm_div.district",
  "adm_div.district_area",
  "adm_div.division",
  "adm_div.living_area",
  "adm_div.place",
  "adm_div.region",
  "adm_div.settlement",
  "attraction",
  "branch",
  "building",
  "crossroad",
  "foreign_city",
  "gate",
  "parking",
  "road",
  "route",
  "station",
  "street",
  "coordinates",
  "kilometer_road_sign",
].join(",");

// ---------- подпись запроса ----------

function canonical(params) {
  return Object.keys(params)
    .map((k) => {
      const v = false === params[k] ? "false" : params[k];
      return v && "object" === typeof v
        ? { key: k, value: JSON.stringify(v) }
        : { key: k, value: (v || "").toString() };
    })
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((e) => e.value)
    .join("");
}

function hash32(data, init = 5381) {
  let i = init >>> 0;
  for (let t = 0; t < data.length; t += 1) {
    i = (Math.imul(i, 33) + data.charCodeAt(t)) >>> 0;
  }
  return i >>> 0;
}

function pathOf(url) {
  return String(url).split("?")[0].replace(/^[^/]*\/\/[^/]+\//, "/");
}

export function sign(url, params, secret = SIGN_SECRET) {
  return hash32(secret, hash32(pathOf(url) + canonical(params)));
}

function buildUrl(params) {
  const signed = { ...params };
  const r = sign(API_URL, signed);
  const u = new URL(API_URL);
  for (const [k, v] of Object.entries(signed)) u.searchParams.set(k, String(v));
  u.searchParams.set("r", String(r));
  return u.toString();
}

// ---------- сессия ----------

let sessionCache = null; // { session, at }

function parseSessionFromHtml(html) {
  let sid = null;
  let uid = null;
  let hash = null;
  const m = html.match(/__customcfg\s*=\s*JSON\.parse\('([^']+)'\)/);
  if (m) {
    try {
      const cfg = JSON.parse(m[1]);
      sid = cfg.sessionId || null;
      uid = cfg.userId || null;
      hash = cfg.searchUserHash || null;
    } catch {}
  }
  if (!hash) {
    const h = html.match(/"searchUserHash"\s*:\s*"(\d+)"/);
    const s = html.match(/"sessionId"\s*:\s*"([0-9a-f-]+)"/i);
    const u = html.match(/"userId"\s*:\s*"([0-9a-f-]+)"/i);
    if (h) hash = h[1];
    if (s) sid = s[1];
    if (u) uid = u[1];
  }
  if (!hash) return null;
  return { sessionId: sid || randomId(), userId: uid || randomId(), searchUserHash: hash };
}

function randomId() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

async function fetchSessionFromPage(fetchImpl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetchImpl("https://2gis.ru/moscow", {
      headers: { "User-Agent": UA, "Accept": "text/html,*/*", "Accept-Language": "ru-RU,ru;q=0.9" },
      signal: ctrl.signal,
      redirect: "follow",
    });
    const html = await res.text();
    return parseSessionFromHtml(html);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getSessions(fetchImpl) {
  const now = Date.now();
  if (sessionCache && now - sessionCache.at < SESSION_TTL) return [sessionCache.session];
  const fresh = await fetchSessionFromPage(fetchImpl);
  const list = [];
  if (fresh) {
    sessionCache = { session: fresh, at: now };
    list.push(fresh);
  }
  for (const s of FALLBACK_SESSIONS) {
    if (!list.some((x) => x.searchUserHash === s.searchUserHash)) list.push(s);
  }
  return list;
}

// ---------- запрос каталога ----------

async function apiGet(params, { fetchImpl = fetch, timeout = 30000, key } = {}) {
  const base = {
    key: key || SITE_KEY,
    "stat[sid]": "",
    "stat[user]": "",
    shv: SHV,
    search_user_hash: "",
    search_device_type: "desktop",
    locale: "ru_RU",
    allow_deleted: "true",
    page_size: "50",
    page: "1",
    type: TYPES,
    fields: FIELDS,
  };
  const full = { ...base, ...params };
  const url = buildUrl(full);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetchImpl(url, {
      headers: {
        "User-Agent": UA,
        Accept: "application/json, text/plain, */*",
        "Accept-Language": "ru-RU,ru;q=0.9",
        Referer: "https://2gis.ru/",
        Origin: "https://2gis.ru",
      },
      signal: ctrl.signal,
      redirect: "follow",
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json, text };
  } finally {
    clearTimeout(timer);
  }
}

async function requestItems(params, opts = {}) {
  const sessions = await getSessions(opts.fetchImpl);
  let lastError = null;
  for (const s of sessions) {
    const p = {
      ...params,
      "stat[sid]": s.sessionId,
      "stat[user]": s.userId,
      search_user_hash: s.searchUserHash,
    };
    let r;
    try {
      r = await apiGet(p, opts);
    } catch (e) {
      lastError = e;
      continue;
    }
    const code = r.json && r.json.meta && r.json.meta.code;
    if (code === 200) {
      if (!sessionCache || sessionCache.session.searchUserHash !== s.searchUserHash) {
        sessionCache = { session: s, at: Date.now() };
      }
      return r.json.result && Array.isArray(r.json.result.items) ? r.json.result.items : [];
    }
    const msg = (r.json && r.json.meta && r.json.meta.error && r.json.meta.error.message) || `HTTP ${r.status}`;
    lastError = new Error(msg);
    if (code === 403) break; // подпись принята неверно — сессия тут не поможет
  }
  throw lastError || new Error("Каталог не ответил");
}

// ---------- разбор карточек в лиды ----------

function normPhone(v) {
  const digits = String(v || "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("8")) return "+7" + digits.slice(1);
  if (digits.length === 10) return "+7" + digits;
  if (digits.length === 11 && digits.startsWith("7")) return "+" + digits;
  return "";
}

function cleanSite(u) {
  if (!u) return "";
  let s = String(u);
  if (s.includes("link.2gis.ru")) {
    const tail = s.split("?").slice(1).join("?");
    if (!tail) return "";
    s = tail;
  }
  s = s.split("#")[0];
  s = s.replace(/[?&](utm_[^&]+|spr|obsh|2gis)/gi, "").replace(/[?&]$/, "");
  if (!/^https?:\/\//i.test(s)) return "";
  if (/2gis\.ru/i.test(s)) return "";
  return s;
}

function collectContacts(item) {
  const out = { phone: "", site: "", telegram: "", email: "", vk: "", whatsapp: "", extra: [] };
  const groups = Array.isArray(item.contact_groups) ? item.contact_groups : [];
  for (const g of groups) {
    const list = Array.isArray(g.contacts) ? g.contacts : [];
    for (const c of list) {
      const type = String(c.type || g.type || "").toLowerCase();
      const value = c.value || c.url || c.text || "";
      if (type === "phone") {
        const p = normPhone(value);
        if (p && !out.phone) out.phone = p;
      } else if (type === "website" || type === "site") {
        const s = cleanSite(c.url && !/link\.2gis\.ru/i.test(c.url) ? c.url : value);
        if (s && !out.site) out.site = s;
      } else if (type === "telegram") {
        const t = String(value).replace(/^https?:\/\/(t\.me|telegram\.me)\//i, "").trim();
        if (t && !out.telegram) out.telegram = t.startsWith("@") ? t : "@" + t;
      } else if (type === "email") {
        if (!out.email && /@/.test(String(value))) out.email = String(value).trim();
      } else if (type.includes("vkontakte") || type === "vk") {
        if (!out.vk && /vk\.com/i.test(String(value))) out.vk = String(value).trim();
      } else if (type === "whatsapp" || type.includes("whats")) {
        if (!out.whatsapp) out.whatsapp = String(value).trim();
      } else if (/^https?:\/\//i.test(String(value))) {
        out.extra.push(String(value));
      }
    }
  }
  return out;
}

function admInfo(item) {
  const raw = item.adm_div;
  const out = { city: "", alias: "", region: "" };
  if (Array.isArray(raw)) {
    const cityEntry = raw.find((a) => a && a.type === "city");
    const regionEntry = raw.find((a) => a && a.type === "region");
    if (cityEntry) {
      out.city = cityEntry.name || "";
      out.alias = cityEntry.city_alias || cityEntry.name || "";
    }
    if (regionEntry) out.region = regionEntry.name || "";
    return out;
  }
  if (raw && typeof raw === "object") {
    const cityVal = raw.city;
    out.city = typeof cityVal === "string" ? cityVal : (cityVal && (cityVal.name || "")) || "";
    const regionVal = raw.region;
    out.region = typeof regionVal === "string" ? regionVal : (regionVal && (regionVal.name || "")) || "";
    out.alias = raw.city_alias || (cityVal && cityVal.city_alias) || "";
  }
  return out;
}

function mapItem(item, fallbackCity, fallbackNiche) {
  if (!item || !item.name) return null;
  const adm = admInfo(item);
  const contacts = collectContacts(item);
  const shortId = String(item.id || "").split("_")[0];
  const alias = item.city_alias || adm.alias || "";
  const address = [item.address_name, item.address_comment].filter(Boolean).join(", ");
  const categories = Array.isArray(item.rubrics) ? item.rubrics.map((r) => r.name).filter(Boolean) : [];
  const notes = [];
  if (item.purpose_name) notes.push(item.purpose_name);
  if (adm.region && adm.region !== adm.city) {
    notes.push(adm.region);
  }
  if (contacts.email) notes.push(contacts.email);
  if (contacts.vk) notes.push("VK: " + contacts.vk);
  if (contacts.whatsapp) notes.push("WhatsApp: " + contacts.whatsapp);
  return {
    name: String(item.name).trim(),
    phone: contacts.phone,
    site: contacts.site,
    telegram: contacts.telegram,
    address,
    lat: item.point && item.point.lat != null ? item.point.lat : null,
    lon: item.point && item.point.lon != null ? item.point.lon : null,
    city: adm.city || fallbackCity || "",
    region: adm.region || "",
    categories,
    url: shortId && alias ? `https://2gis.ru/${alias}/firm/${shortId}` : "",
    source: "2ГИС",
    service: fallbackNiche || "",
    niche: fallbackNiche || "",
    notes: notes.join(" · "),
  };
}

// ---------- основной поиск ----------

export async function search2gis({ query, city = "", pages = 1, limit = 40, key, fetchImpl = fetch }) {
  const q = String(query || "").trim();
  if (!q) return [];
  const cityName = String(city || "").trim();
  const out = [];
  const seen = new Set();
  let cityId = "";
  const total = Math.max(1, Number(pages) || 1);
  for (let page = 1; page <= total; page += 1) {
    const params = {
      q: cityName ? `${q} ${cityName}` : q,
      page: String(page),
      page_size: "50",
      fields: FIELDS,
    };
    if (cityId) params.city_id = cityId;
    const items = await requestItems(params, { fetchImpl, key });
    if (!items.length) break;
    for (const it of items) {
      const adm = Array.isArray(it.adm_div) ? it.adm_div : [];
      const c = adm.find((a) => a.type === "city");
      if (!cityId && c && c.id) cityId = String(c.id);
      const id = String(it.id || it.name || "");
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const lead = mapItem(it, cityName, q);
      if (lead) out.push(lead);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export default search2gis;
