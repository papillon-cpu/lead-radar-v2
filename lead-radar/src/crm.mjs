// Таблица клиентов в обычном файле data/leads.json. Без базы данных: вы можете открыть и поправить её руками.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export const STATUSES = ["new", "audited", "drafted", "contacted", "replied", "call", "won", "lost", "skip"];
export const STATUS_LABEL = {
  new: "Новый", audited: "Проверен", drafted: "Сообщение готово", contacted: "Написали", replied: "Ответил",
  call: "Созвон", won: "Клиент", lost: "Отказ", skip: "Пропустить",
};

/**
 * Хранилище лидов в обычном JSON-файле.
 *
 * Важно: запросы к радару идут параллельно (сборщики импортируют города, аудит и
 * генерация сообщений крутятся одновременно). Если каждый запрос читает файл заново
 * и потом пишет его целиком, более ранняя запись затирается более поздней — лиды
 * «пропадают». Поэтому держим один общий массив в памяти: все правки идут в него,
 * на диск пишем этот же массив. Плюс следим за mtime файла, чтобы ручная правка
 * в data/leads.json тоже подхватывалась.
 */
export function createStore(file) {
  const dir = path.dirname(file);
  let cache = null;
  let lastMtime = 0;

  const readFile_ = () => {
    if (!existsSync(file)) return [];
    try {
      const mtime = statSync(file).mtimeMs;
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      lastMtime = mtime;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const load = () => {
    if (!cache) {
      cache = readFile_();
      return cache;
    }
    try {
      const mtime = statSync(file).mtimeMs;
      if (mtime > lastMtime) {
        const fresh = readFile_();
        // ручная правка важнее нашего кэша только если в ней есть новые лиды
        if (fresh.length >= cache.length) cache = fresh;
        else lastMtime = mtime;
      }
    } catch {
      /* файла ещё нет — работаем с кэшем */
    }
    return cache;
  };

  const save = (leads) => {
    if (Array.isArray(leads)) cache = leads;
    mkdirSync(dir, { recursive: true });
    const tmp = file + ".tmp";
    writeFileSync(tmp, JSON.stringify(cache, null, 2));
    renameSync(tmp, file);
    try {
      lastMtime = statSync(file).mtimeMs;
    } catch {
      lastMtime = 0;
    }
  };

  return { load, save };
}

export const digits = (s) => String(s || "").replace(/\D/g, "").slice(-10);
export const host = (s) => {
  try {
    return new URL(/^https?:\/\//i.test(s) ? s : "https://" + s).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

/** Нормализует название: убирает кавычки и организационно-правовые формы (ООО, АО, ТОО…). */
export function normName(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/["«»']/g, " ")
    .replace(/(^|[\s(])(ооо|оао|пао|ао|тоо|зоо|гк|нпо|нпп|ип)([\s)]|$)/g, "$1 ")
    .replace(/[^a-zа-я0-9]/gi, "");
}

/** Нормализует город: убирает «г.», «г.о.», «обл.», приводит к нижнему регистру без знаков. */
export function normCity(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/^(г\.|г\s|г\.о\.|обл\.|город)\s*/g, "")
    .replace(/[^a-zа-я0-9]/gi, "");
}

/** Ключ для поиска дублей: ссылка на заказ, потом телефон, потом сайт, потом название и город. */
export function dedupeKey(l) {
  if (l.url) return "u:" + String(l.url).replace(/\/+$/, "");
  if (digits(l.phone).length === 10) return "p:" + digits(l.phone);
  if (l.site && host(l.site)) return "s:" + host(l.site);
  return "n:" + normName(l.name) + "|" + normCity(l.city);
}

/** Канонический вид ниши: разные источники присылали "Автосервис" и "автосервис",
 * из-за чего фильтр по нише рвался на половину базы. Приводим к одному виду. */
const NICHE_CANON = {
  "автосервис": "Автосервис", "авто сервис": "Автосервис",
  "шиномонтаж": "Шиномонтаж", "шиномонтаж и ремонт": "Шиномонтаж",
  "автошкола": "Автошкола",
  "стоматология": "Стоматология", "стоматологи": "Стоматология",
  "маникюр": "Маникюр", "салон маникюра": "Маникюр",
  "педикюр": "Маникюр", "ногтевой сервис": "Маникюр",
  "барбершоп": "Барбершоп", "парикмахерская": "Парикмахерская",
  "барбер": "Барбершоп",
  "клининг": "Клининг", "уборка": "Клининг", "уборка помещений": "Клининг",
  "химчистка": "Химчистка", "химчистка мебели": "Химчистка",
  "психолог": "Психолог", "психотерапевт": "Психолог",
  "психологический центр": "Психолог",
  "нутрициолог": "Нутрициолог", "диетолог": "Нутрициолог",
  "репетитор": "Репетитор", "репетиторы": "Репетитор",
  "курсы английского": "Репетитор", "школа": "Репетитор",
  "фотограф": "Фотограф", "свадебный фотограф": "Фотограф",
  "фотостудия": "Фотограф",
  "бухгалтер": "Бухгалтер", "бухгалтерия": "Бухгалтер",
  "аюрдист": "Аюрдист",
  "мебель на заказ": "Мебель на заказ", "мебель": "Мебель на заказ",
  "ремонт квартир": "Ремонт квартир", "ремонт": "Ремонт квартир",
  "отделочные работы": "Ремонт квартир",
  "окна": "Окна", "двери": "Двери", "сантехника": "Сантехника",
  "электрика": "Электрика",
  "ветеринар": "Ветеринар", "ветклиника": "Ветеринар",
  "юрист": "Юрист", "юридические услуги": "Юрист",
  "аптека": "Аптека", "пекарня": "Пекарня", "кондитерская": "Кондитерская",
  "тату": "Тату", "тату салон": "Тату",
  "косметология": "Косметология", "салон красоты": "Салон красоты",
  "йога": "Йога", "танцы": "Танцы", "гимнастика": "Гимнастика",
  "массажист": "Массажист", "массаж": "Массажист",
  "детский сад": "Детский сад", "зоотовары": "Зоотовары",
  "автозапчасти": "Автозапчасти", "флорист": "Флорист",
};

export function canonNiche(s) {
  const t = String(s || "").trim().replace(/\s+/g, " ");
  if (!t) return "";
  const key = t.toLowerCase().replace(/ё/g, "е");
  if (NICHE_CANON[key]) return NICHE_CANON[key];
  // Первая буква заглавная, остальные как есть.
  return t[0].toUpperCase() + t.slice(1);
}

export function makeLead(input) {
  const base = {
    name: String(input.name || "").trim(),
    niche: canonNiche(input.niche),
    city: String(input.city || "").trim(),
    phone: String(input.phone || "").trim(),
    site: String(input.site || "").trim(),
    telegram: String(input.telegram || "").trim(),
    source: String(input.source || "").trim(),
    service: String(input.service || "").trim(),
    address: String(input.address || "").trim(),
    url: String(input.url || "").trim(),
  };
  const id = createHash("sha1").update(dedupeKey(base)).digest("hex").slice(0, 10);
  const now = new Date().toISOString();
  return { id, ...base, status: "new", notes: "", audit: null, messages: null, followUpAt: null, contactedAt: null, createdAt: now, updatedAt: now };
}

/** Добавляет лиды, пропуская дубли. Возвращает сколько добавлено и сколько пропущено. */
export function addLeads(leads, inputs) {
  const keys = new Set(leads.map(dedupeKey));
  let added = 0;
  let skipped = 0;
  for (const input of inputs) {
    const lead = makeLead(input);
    if (!lead.name && !lead.phone && !lead.site) {
      skipped++;
      continue;
    }
    const k = dedupeKey(lead);
    if (keys.has(k)) {
      skipped++;
      continue;
    }
    keys.add(k);
    leads.push(lead);
    added++;
  }
  return { added, skipped };
}

/** Строки вида «название; ниша; город; телефон; сайт» или CSV из браузера. Пустые поля допустимы. */
export function parseLines(text, defaults = {}) {
  return String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/[;\t]/).map((s) => s.trim());
      if (parts.length === 1 && /^(https?:\/\/|www\.)|\.[a-zа-я]{2,}$/i.test(parts[0])) return { ...defaults, site: parts[0], name: host(parts[0]) };
      const [name, niche, city, phone, site, telegram] = parts;
      return { ...defaults, name, niche: niche || defaults.niche, city: city || defaults.city, phone, site, telegram };
    });
}

export function dueFollowUps(leads, now = new Date()) {
  return leads.filter((l) => l.followUpAt && new Date(l.followUpAt) <= now && !["won", "lost", "skip"].includes(l.status));
}

export function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d.toISOString();
}
