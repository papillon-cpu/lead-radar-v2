// Сбор компаний из нескольких источников сразу: OpenStreetMap, Яндекс.Карты, 2ГИС, ЕГРЮЛ.
// Каждый источник отключается сам, если нет ключа или он вернул ошибку: остальные не ломаются.
import { searchYandex } from "./yandex.mjs";
import { searchYandexMaps } from "./ymaps.mjs";
import { search2gis } from "./twogis.mjs";
import { searchEgrul } from "./egrul.mjs";
import { searchOSM } from "./osm.mjs";

// Ниши, по которым ищем бизнес, которому есть что предложить: лендинг, бот, автоматизация.
// Порядок = порядок кнопок в интерфейсе: сверху самые частые и быстрые.
export const CATEGORY_GROUPS = [
  {
    group: "Медицина и здоровье",
    items: ["Психолог", "Психотерапевт", "Нутрициолог", "Диетолог", "Косметолог", "Стоматология",
      "Мануальный терапевт", "Остеопат", "Логопед", "Массажист", "Медцентр"],
  },
  {
    group: "Образование",
    items: ["Репетитор", "Языковая школа", "Курсы", "Центр раннего развития", "Автошкола"],
  },
  {
    group: "Бьюти и спорт",
    items: ["Барбершоп", "Салон красоты", "Маникюр", "Свадебный салон", "Фитнес-клуб", "Тренер",
      "Танцевальная студия", "Йога-центр"],
  },
  {
    group: "Дом, ремонт, мелкие фирмы",
    items: ["Ремонт квартир", "Отделочные работы", "Сантехника", "Электрика", "Мастер по ремонту",
      "Клининг", "Клининговая компания", "Уборка квартир", "Генеральная уборка", "Химчистка мебели",
      "Мойка окон", "Уборка после ремонта", "Дезинфекция", "Ковровые покрытия",
      "Мебель на заказ", "Стройматериалы", "Окна", "Потолки", "Флористика"],
  },
  {
    group: "Авто",
    items: ["Автосервис", "Шиномонтаж", "Детейлинг", "Эвакуатор"],
  },
  {
    group: "Услуги и бизнес",
    items: ["Юридические услуги", "Бухгалтерия", "Страхование", "Риелтор", "Туризм", "Фотограф",
      "Рекламное агентство", "Печать и полиграфия", "Зооуслуги", "Ремонт техники",
      "Компьютерные услуги", "Кадровое агентство"],
  },
];

export const CATEGORIES = CATEGORY_GROUPS.flatMap((g) => g.items);

function normUrl(s) {
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s);
    return u.hostname.replace(/^www\./, "") + (u.pathname === "/" ? "" : u.pathname);
  } catch {
    return String(s || "").trim().toLowerCase();
  }
}

/** Убирает дубли по названию+городу и по домену. */
export function dedupe(items) {
  const seenName = new Set();
  const seenHost = new Set();
  const out = [];
  for (const it of items) {
    const nameKey = `${String(it.name || "").toLowerCase().trim()}|${String(it.city || "").toLowerCase().trim()}`;
    const host = normUrl(it.site || "");
    if (!it.name) continue;
    if (host && seenHost.has(host)) continue;
    if (seenName.has(nameKey)) continue;
    seenName.add(nameKey);
    if (host) seenHost.add(host);
    out.push(it);
  }
  return out;
}

export async function discover({ query, city = "", sources = [], profile = {}, limit = 40, fetchImpl = fetch, osmCache = null, onOsm = null, osmLive = true }) {
  const jobs = [];
  if (sources.includes("yandex") && profile.yandexKey) {
    jobs.push(
      searchYandex({ query, city, key: profile.yandexKey, limit, fetchImpl })
        .then((r) => r.map((x) => ({ ...x, city: x.city || city })))
        .catch((e) => ({ __error: "Яндекс.Карты: " + e.message, __empty: [] }))
    );
  }
  if (sources.includes("ymaps")) {
    // Яндекс.Карты без ключа: данные берутся из состояния самой страницы поиска.
    jobs.push(
      searchYandexMaps({ query, city, limit, fetchImpl })
        .then((r) => r.map((x) => ({ ...x, city: x.city || city })))
        .catch((e) => ({ __error: "Яндекс.Карты (без ключа): " + e.message, __empty: [] }))
    );
  }
  if (sources.includes("twogis")) {
    // Городской справочник без ключа: подпись запроса воспроизводится на стороне сервера.
    jobs.push(
      search2gis({ query, city, key: profile.twogisKey, pages: 2, limit, fetchImpl })
        .then((r) => r.map((x) => ({ ...x, city: x.city || city })))
        .catch((e) => ({ __error: "Городской справочник: " + e.message, __empty: [] }))
    );
  }
  if (sources.includes("egrul")) {
    jobs.push(
      searchEgrul({ query, city, limit, fetchImpl })
        .then((r) => r.map((x) => ({ ...x, city: x.city || x.region || city, site: "", phone: "", telegram: "" })))
        .catch((e) => ({ __error: "ЕГРЮЛ: " + e.message, __empty: [] }))
    );
  }
  if (sources.includes("osm")) {
    if (!osmLive) {
      // Живой запрос идёт в фоне: отдаём только то, что уже есть в кэше.
      jobs.push(Promise.resolve((osmCache || []).map((x) => ({ ...x, city: x.city || city }))));
    } else if (osmCache) {
      jobs.push(Promise.resolve(osmCache.map((x) => ({ ...x, city: x.city || city }))));
    } else {
      jobs.push(
        searchOSM({ query, city, limit, fetchImpl })
          .then((r) => {
            const items = r.map((x) => ({ ...x, city: x.city || city }));
            try { onOsm?.(items); } catch {}
            return items;
          })
          .catch((e) => ({ __error: "Городская карта: " + e.message, __empty: [] }))
      );
    }
  }
  const settled = await Promise.all(jobs);
  const errors = [];
  let all = [];
  for (const s of settled) {
    if (s && s.__error) errors.push(s.__error);
    else all = all.concat(s || []);
  }
  return { items: dedupe(all).slice(0, limit), errors };
}
