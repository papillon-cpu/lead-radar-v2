// Поиск компаний через OpenStreetMap Overpass API — открытые данные, без ключей и без регистрации.
// Только публичные POI: название, телефон, сайт, адрес. Никакого обхода капчи и логинов.
//
// Зачем: Яндекс.Карты и 2ГИС требуют ключа, а у Никиты его нет. OSM даёт бесплатный поток
// локальных бизнесов с контактами — этого достаточно, чтобы найти тех, кому нужен сайт.
//
// Ограничение: OSM наполняется добровольцами, поэтому в Москве данных много, а в малых городах — меньше.

// Зеркала Overpass часто перегружены и отдают 000/таймаут. Рабочие идут первыми,
// остальные — резерв. Проверено 28.11.2026.
const ENDPOINTS = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.osm.ch/api/interpreter",
];

const UA = "spru-lead-radar/2.0 (OpenStreetMap Overpass; https://github.com/papillon-cpu/lead-radar-v2)";

// Ниши радара → теги OSM. Ключи — как в CATEGORY_GROUPS приложения.
const TAGS = {
  "Психолог": ['craft="psychologist"', 'amenity="psychologist"'],
  "Психотерапевт": ['craft="psychotherapist"', 'healthcare="psychotherapist"'],
  "Нутрициолог": ['craft="nutritionist"', 'healthcare="nutritionist"'],
  "Диетолог": ['craft="dietitian"', 'healthcare="dietitian"'],
  "Косметолог": ['craft="cosmetologist"', 'healthcare="beauty"'],
  "Стоматология": ['amenity="dentist"', 'healthcare="dentist"'],
  "Мануальный терапевт": ['craft="magnetotherapist"', 'healthcare="manual_therapy"'],
  "Остеопат": ['craft="osteopath"', 'healthcare="osteopath"'],
  "Логопед": ['craft="speech_therapist"', 'healthcare="speech_therapist"'],
  "Массажист": ['craft="massage"', 'amenity="massage"'],
  "Медцентр": ['amenity="clinic"', 'amenity="doctors"'],
  "Репетитор": ['amenity="school"', 'amenity="kindergarten"'],
  "Языковая школа": ['amenity="school"'],
  "Курсы": ['amenity="school"', 'amenity="college"'],
  "Центр раннего развития": ['amenity="kindergarten"'],
  "Автошкола": ['amenity="driving_school"'],
  "Барбершоп": ['shop="hairdresser"'],
  "Салон красоты": ['shop="beauty"'],
  "Маникюр": ['shop="beauty"'],
  "Свадебный салон": ['shop="wedding"'],
  "Фитнес-клуб": ['leisure="fitness_centre"', 'leisure="sports_centre"'],
  "Тренер": ['leisure="sports_centre"'],
  "Танцевальная студия": ['leisure="dance"'],
  "Йога-центр": ['leisure="fitness_centre"'],
  "Ремонт квартир": ['craft="construction"'],
  "Отделочные работы": ['craft="plasterer"', 'craft="painter"'],
  "Сантехника": ['craft="plumber"'],
  "Электрика": ['craft="electrician"'],
  "Мастер по ремонту": ['craft="handyman"'],
  "Клининг": ['craft="cleaner"'],
  "Клининговая компания": ['craft="cleaner"'],
  "Уборка квартир": ['craft="cleaner"'],
  "Генеральная уборка": ['craft="cleaner"'],
  "Химчистка мебели": ['craft="upholsterer"'],
  "Мойка окон": ['craft="window_cleaner"'],
  "Уборка после ремонта": ['craft="cleaner"'],
  "Дезинфекция": ['craft="disinfection"'],
  "Ковровые покрытия": ['shop="carpet"'],
  "Мебель на заказ": ['craft="upholsterer"', 'shop="furniture"'],
  "Стройматериалы": ['shop="hardware"', 'shop="doityourself"'],
  "Окна": ['craft="window_maker"', 'shop="window"'],
  "Потолки": ['craft="ceiling"'],
  "Флористика": ['shop="florist"'],
  "Автосервис": ['shop="car_repair"', 'shop="car"'],
  "Шиномонтаж": ['shop="tyres"'],
  "Детейлинг": ['shop="car_repair"'],
  "Эвакуатор": ['shop="towing"'],
  "Юридические услуги": ['office="lawyer"', 'office="notary"'],
  "Бухгалтерия": ['office="accountant"', 'office="tax_advisor"'],
  "Страхование": ['office="insurance"'],
  "Риелтор": ['office="real_estate_agent"'],
  "Туризм": ['office="travel_agent"'],
  "Фотограф": ['shop="photo"'],
  "Рекламное агентство": ['office="advertising_agency"'],
  "Печать и полиграфия": ['shop="printing"'],
  "Зооуслуги": ['shop="pet"', 'veterinary="yes"'],
  "Ремонт техники": ['shop="repair"'],
  "Компьютерные услуги": ['shop="computer_repair"'],
  "Кадровое агентство": ['office="employment_agency"'],
};

// Универсальные запросы, если ниша не в таблице: ищем по имени и по ключевым словам.
const WORD_QUERIES = {
  "клининг": ["nwr[\"name\"~\"клининг|уборк|чистк\",i]"],
  "ремонт": ["nwr[\"name\"~\"ремонт|отделк\",i]"],
  "психолог": ["nwr[\"name\"~\"психолог|психотерап\",i]"],
  "нутрициолог": ["nwr[\"name\"~\"нутрициолог|диетолог\",i]"],
  "стоматология": ["nwr[\"name\"~\"стоматолог|стоматология\",i]"],
  "барбершоп": ["nwr[\"name\"~\"барбер\",i]"],
  "фотограф": ["nwr[\"name\"~\"фотограф|фотосалон\",i]"],
  "репетитор": ["nwr[\"name\"~\"репетитор|школа|курсы\",i]"],
  "бухгалтерия": ["nwr[\"office\"=\"accountant\"]"],
  "автосервис": ["nwr[\"shop\"=\"car_repair\"]"],
};

/** Раскладка OSM-тега в контакты. */
export function parseElement(el) {
  const t = el.tags || {};
  const phone = t["contact:phone"] || t.phone || t["contact:mobile"] || t["contact:phone:mobile"] || "";
  const site = t["contact:website"] || t.website || t["url"] || t["contact:facebook"] || "";
  const telegram = t["contact:telegram"] || t["contact:vk"] || "";
  const name = t["name:ru"] || t.name || t["official_name"] || t.operator || "";
  const addr = [t["addr:street"], t["addr:housenumber"]].filter(Boolean).join(", ");
  if (!name) return null;
  return {
    name,
    address: addr ? `${addr}, ${t["addr:city"] || ""}`.replace(/,\s*$/, "") : "",
    phone: phone.replace(/;/g, " "),
    site,
    telegram,
    source: "OpenStreetMap",
    osmType: el.type,
    osmId: el.id,
  };
}

/** Собираем Overpass-запрос по нише и прямоугольнику города. */
export function buildQuery(niche, bbox, limit = 60) {
  const key = String(niche || "").trim();
  const filters = TAGS[key];
  let sel;
  if (filters) {
    sel = filters.map((f) => `nwr[${f}](${bbox});`).join("");
  } else {
    const lower = key.toLowerCase();
    const words = Object.keys(WORD_QUERIES).find((w) => lower.includes(w));
    sel = words ? WORD_QUERIES[words].map((q) => `${q}(${bbox});`).join("") : `nwr["name"~"${key.replace(/["\\]/g, "")}",i](${bbox});`;
  }
  // limit — сколько отдаём наружу; из Overpass просим заметно больше, чтобы потом отфильтровать по контактам.
  return `[out:json][timeout:60];(${sel});out center ${Math.min(600, Math.max(limit * 6, 60))};`;
}

/** Запасной запрос: ищем по названию, когда по тегу ничего не нашлось. */
export function buildNameQuery(niche, bbox, limit = 60) {
  const key = String(niche || "").trim().toLowerCase();
  const words = Object.keys(WORD_QUERIES).find((w) => key.includes(w));
  const pattern = words ? WORD_QUERIES[words][0].match(/\["name"~"([^"]+)"/)?.[1] || key : key;
  return `[out:json][timeout:60];nwr["name"~"${pattern}",i](${bbox});out center ${Math.min(400, Math.max(limit * 4, 40))};`;
}

/** Делим прямоугольник города на 4 части: так Overpass считает быстрее и реже упирается в лимит. */
export function splitBbox(bbox, parts = 2) {
  const [s, w, n, e] = bbox.split(",").map(Number);
  const midLat = (s + n) / 2;
  const midLon = (w + e) / 2;
  if (parts === 1) return [bbox];
  return [
    `${s},${w},${midLat},${midLon}`,
    `${s},${midLon},${midLat},${e}`,
    `${midLat},${w},${n},${midLon}`,
    `${midLat},${midLon},${n},${e}`,
  ];
}

/** Прямоугольник города. Берём из справочника, чтобы не зависеть от Nominatim (он режет запросы). */
export const CITY_BBOX = {
  "москва": "55.499,37.35,55.999,37.99",
  "спб": "59.86,30.20,60.10,30.60",
  "санкт-петербург": "59.86,30.20,60.10,30.60",
  "новосибирск": "54.86,82.75,55.13,83.10",
  "екатеринбург": "56.72,60.45,57.00,60.85",
  "казань": "55.72,49.00,55.87,49.30",
  "нижний новгород": "56.20,43.75,56.40,44.15",
  "челябинск": "55.08,61.20,55.25,61.55",
  "самара": "53.10,49.80,53.30,50.25",
  "омск": "54.90,73.20,55.05,73.60",
  "ростов-на-дону": "47.15,39.55,47.35,39.95",
  "уфа": "54.63,55.85,54.80,56.15",
  "красноярск": "55.90,92.70,56.10,93.20",
  "воронеж": "51.55,39.05,51.75,39.40",
  "пермь": "57.95,55.95,58.15,56.35",
  "волгоград": "48.55,44.30,48.75,44.70",
  "краснодар": "44.95,38.85,45.15,39.25",
  "саратов": "51.45,45.90,51.65,46.25",
  "тюмень": "57.10,65.40,57.25,65.75",
  "тольятти": "53.35,49.25,53.55,49.55",
  "ижевск": "56.78,53.15,56.90,53.40",
  "барнаул": "53.28,83.55,53.40,83.90",
  "ульяновск": "54.25,48.30,54.42,48.60",
  "иркутск": "52.15,103.90,52.35,104.35",
  "хабаровск": "48.40,134.80,48.65,135.20",
  "ярославль": "57.55,39.75,57.75,40.05",
  "владивосток": "43.05,131.80,43.20,132.20",
  "махачкала": "42.95,46.90,43.10,47.20",
  "томск": "56.40,84.80,56.65,85.20",
  "оренбург": "51.65,54.90,51.90,55.40",
  "кемерово": "55.25,86.05,55.45,86.40",
  "новороссийск": "44.62,37.75,44.85,38.05",
  "псков": "57.75,28.30,57.90,28.60",
  "тамбов": "52.60,40.85,52.78,41.15",
  "стерлитамак": "53.55,55.90,53.70,56.10",
  "сургут": "61.15,73.35,61.30,73.60",
  "брянск": "53.20,34.95,53.35,35.25",
  "чебоксары": "55.95,47.25,56.10,47.50",
};

export function bboxFor(city) {
  const key = String(city || "").trim().toLowerCase();
  if (!key) return CITY_BBOX["москва"];
  if (CITY_BBOX[key]) return CITY_BBOX[key];
  const hit = Object.keys(CITY_BBOX).find((c) => key.includes(c) || c.includes(key));
  return hit ? CITY_BBOX[hit] : CITY_BBOX["москва"];
}

async function overpass(query, fetchImpl, deadline = 0, reqTimeoutMs = 70000) {
  let lastErr = null;
  for (let round = 0; round < 3; round++) {
    for (const url of ENDPOINTS) {
      if (deadline && Date.now() > deadline) break;
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA },
          body: "data=" + encodeURIComponent(query),
          signal: AbortSignal.timeout(reqTimeoutMs),
        });
        if (!res.ok) {
          lastErr = new Error(`Overpass ${url.split("/")[2]} ответил ${res.status}`);
          continue;
        }
        const json = await res.json();
        return json?.elements ?? [];
      } catch (e) {
        lastErr = e;
      }
    }
    // публичные зеркала часто перегружены — короткая пауза и ещё попытка
    if (deadline && Date.now() > deadline) break;
    await new Promise((r) => setTimeout(r, 1500 * (round + 1)));
  }
  throw lastErr || new Error("Overpass недоступен");
}

export async function searchOSM({ query, city = "", limit = 60, fetchImpl = fetch, timeoutMs = 240000 }) {
  const bbox = bboxFor(city);
  const out = [];
  const seen = new Set();
  const deadline = Date.now() + timeoutMs;

  const collect = (elements) => {
    for (const el of elements) {
      const item = parseElement(el);
      if (!item) continue;
      const k = item.name.toLowerCase() + "|" + item.phone;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ ...item, city: city || item.city || "" });
    }
  };

  // Сначала ищем по профессиональным тегам — это самые чистые совпадения.
  try {
    collect(await overpass(buildQuery(query, bbox, limit), fetchImpl, deadline));
  } catch (e) {
    if (out.length === 0) throw e;
  }

  // Если по тегам пусто или мало — добираем по названию («Клининг Люкс», «Психолог Center»).
  if (out.length < limit && Date.now() < deadline) {
    try {
      collect(await overpass(buildNameQuery(query, bbox, limit), fetchImpl, deadline));
    } catch (e) {
      if (out.length === 0) throw e;
    }
  }

  // В лидерах нужны контакты: без телефона и без сайта запись бесполезна для outreach.
  const withContacts = out.filter((x) => x.phone || x.site || x.telegram);
  return (withContacts.length ? withContacts : out).slice(0, limit);
}
