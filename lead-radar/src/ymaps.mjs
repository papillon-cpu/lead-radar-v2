// Сбор компаний с Яндекс.Карт без API-ключа.
// Страница поиска отдаёт полное состояние в <script type="application/json" class="state-view">:
// название, телефоны, сайты, адрес, координаты, категории, рейтинг.
// Официальный API требует ключ, поэтому берём ровно то, что сайт и так отдаёт клиенту.
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// Идентификаторы городов Яндекс.Карт для URL вида /maps/<id>/<город>/search/<запрос>/
const CITY_IDS = {
  "москва": 213, "санкт-петербург": 2, "спб": 2, "екатеринбург": 54, "новосибирск": 68,
  "казань": 16, "нижний новгород": 47, "красноярск": 63, "пермь": 59,
  "воронеж": 41, "волгоград": 42, "ижевск": 34, "барнаул": 65,
  "ульяновск": 44, "махачкала": 55, "тюмень": 58, "томск": 64, "омск": 66,
  "челябинск": 56, "ростов-на-дону": 39, "уфа": 40, "кострома": 37,
  "иваново": 36, "владимир": 33, "тверь": 48, "ярославль": 38, "смоленск": 40,
  "калуга": 32, "тула": 49, "рязань": 46, "липецк": 44, "курск": 47,
  "белгород": 36, "сочи": 60, "ставрополь": 49, "магнитогорск": 54,
  "нижний тагил": 54, "сыктывкар": 49, "чебоксары": 42, "тыва": 51,
  "якутск": 51, "псков": 25, "хабаровск": 89, "владивосток": 65,
};

export function cityIdFor(city) {
  const key = String(city || "").trim().toLowerCase().replace(/ё/g, "е");
  if (CITY_IDS[key]) return CITY_IDS[key];
  for (const [k, v] of Object.entries(CITY_IDS)) if (key.startsWith(k)) return v;
  return 213;
}

function extractItems(html) {
  const m = html.match(/<script type="application\/json" class="state-view">([\s\S]*?)<\/script>/);
  if (!m) return [];
  let d;
  try {
    d = JSON.parse(m[1]);
  } catch {
    return [];
  }
  const find = (arr) => {
    if (!Array.isArray(arr)) return null;
    for (const s of arr) {
      if (s && s.results && Array.isArray(s.results.items)) return s.results.items;
      const r = find(s && s.stack);
      if (r) return r;
    }
    return null;
  };
  return find(d.stack) || [];
}

function cleanUrl(u) {
  if (!u) return "";
  return String(u).split("?")[0].replace(/\/+$/, "").replace(/^http:/, "https:");
}

function normPhone(v) {
  if (!v) return "";
  const digits = String(v).replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("8")) return "+7" + digits.slice(1);
  if (digits.length === 10) return "+7" + digits;
  if (digits.length === 11 && digits.startsWith("7")) return "+" + digits;
  return "";
}

export async function searchYandexMaps({ query, city = "", limit = 25, fetchImpl = fetch }) {
  const cid = cityIdFor(city);
  const url = `https://yandex.ru/maps/${cid}/${encodeURIComponent(city || "Москва")}/search/${encodeURIComponent(query)}/`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  let html = "";
  try {
    const res = await fetchImpl(url, {
      headers: { "User-Agent": UA, "Accept-Language": "ru-RU,ru;q=0.9" },
      signal: ctrl.signal,
      redirect: "follow",
    });
    html = await res.text();
  } finally {
    clearTimeout(timer);
  }
  const items = extractItems(html);
  const out = [];
  for (const o of items) {
    if (!o || o.type !== "business" || !o.title) continue;
    const phones = (o.phones || []).map((p) => normPhone(p.value || p.number)).filter(Boolean);
    const urls = (o.urls || []).map(cleanUrl).filter((u) => u && !u.includes("yandex.ru/maps"));
    out.push({
      name: o.title,
      phone: phones[0] || "",
      site: urls[0] || "",
      telegram: "",
      address: o.address || o.fullAddress || "",
      lat: o.coordinates ? o.coordinates[0] : null,
      lon: o.coordinates ? o.coordinates[1] : null,
      rating: o.ratingData ? o.ratingData.rating : null,
      reviews: o.ratingData ? o.ratingData.reviewsCount : null,
      categories: (o.categories || []).map((c) => c.name).filter(Boolean),
      source: "Яндекс.Карты",
    });
    if (out.length >= limit) break;
  }
  return out;
}
