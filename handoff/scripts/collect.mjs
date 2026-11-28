// Сбор лидов из OpenStreetMap в воркспейсе (там Overpass отвечает спокойно)
// и импорт их в лид-радар через /api/leads/import.
//
// Импорт идёт ПО НИШЕ, а не в конце: если сбор прервётся по таймауту,
// всё найденное до этого уже в базе.
//
// Использование:
//   node collect.mjs                       — все ниши, Москва
//   node collect.mjs "Клининг,Юрист"        — только эти ниши
//   CITY=Казань node collect.mjs all        — все ниши, другой город
import { searchOSM } from "/workspace/lead-radar-v2/src/osm.mjs";

const RADAR = process.env.RADAR_URL || "https://lead-radar.spru.run";

const NICHES = [
  "Стоматология", "Психолог", "Психотерапевт", "Барбершоп", "Парикмахерская", "Клининг",
  "Ремонт квартир", "Юрист", "Бухгалтер", "Нутрициолог", "Диетолог", "Массажист",
  "Маникюр", "Визажист", "Репетитор", "Курсы английского", "Фотограф", "Свадебный фотограф",
  "Автосервис", "Шиномонтаж", "Автозапчасти", "Мебель на заказ", "Окна", "Двери",
  "Сантехника", "Электрика", "Потолочные работы", "Офтальмолог",
  "Ветеринар", "Зоотовары", "Флорист", "Пекарня", "Кондитерская", "Аптека",
  "Химчистка", "Химчистка мебели", "Косметология", "Тату", "Свадьбы",
  "Детский сад", "Автошкола", "Гимнастика", "Йога", "Танцы", "Рисование",
];

// Аргументы: ниши через запятую или "all"; город через переменную CITY.
const argv = process.argv.slice(2);
const city = process.env.CITY || "Москва";
const arg = argv[0];
const niches = !arg || arg === "all" ? NICHES : arg.split(",");

const limit = Number(process.env.LIMIT || 40);
const timeoutMs = Number(process.env.TIMEOUT_MS || 120000);

let total = 0;
for (const n of niches) {
  try {
    const items = await searchOSM({ query: n, city, limit, timeoutMs });
    const withContacts = items.filter((x) => x.phone || x.site);
    const payload = withContacts.map((x) => ({
      name: x.name, niche: n, city, service: n,
      phone: x.phone || "", site: x.site || "", telegram: x.telegram || "",
      source: "OpenStreetMap",
      notes: x.site ? "OSM: сайт" : "OSM: телефон",
    }));
    console.log(`${n} (${city}): ${items.length} всего, ${withContacts.length} с контактами`);
    if (payload.length) {
      const res = await fetch(`${RADAR}/api/leads/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: payload }),
      });
      console.log(`  импорт: ${await res.text()}`);
      total += payload.length;
    }
  } catch (e) {
    console.log(`${n} (${city}): ошибка ${e.message}`);
  }
}

console.log(`\nГотово, отправлено позиций: ${total}`);
