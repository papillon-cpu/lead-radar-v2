// Сбор лидов из OpenStreetMap в воркспейсе (там Overpass отвечает)
// и импорт их в лид-радар через /api/leads/import.
import { searchOSM } from "/workspace/lead-radar-v2/src/osm.mjs";

const RADAR = process.env.RADAR_URL || "https://lead-radar.spru.run";

const NICHES = [
  "Стоматология", "Психолог", "Психотерапевт", "Барбершоп", "Парикмахерская", "Клининг",
  "Ремонт квартир", "Юрист", "Бухгалтер", "Нутрициолог", "Диетолог", "Массажист",
  "Маникюр", "Визажист", "Репетитор", "Курсы английского", "Фотограф", "Свадебный фотограф",
  "Автосервис", "Шиномонтаж", "Автозапчасти", "Мебель на заказ", "Окна", "Двери",
  "Сантехника", "Электрика", "Потолочные работы", "Стоматолог", "Офтальмолог",
  "Ветеринар", "Зоотовары", "Флорист", "Пекарня", "Кондитерская", "Аптека",
  "Химчистка", "Химчистка мебели", "Питомцы", "Косметология", "Тату", "Свадьбы",
  "Детский сад", "Автошкола", "Гимнастика", "Йога", "Танцы", "Рисование",
];

const CITIES = ["Москва"];

const only = process.argv[2] ? process.argv[2].split(",") : null;
const niches = only || NICHES;

const all = [];
for (const city of CITIES) {
  for (const n of niches) {
    try {
      const items = await searchOSM({ query: n, city, limit: 40, timeoutMs: 120000 });
      const withContacts = items.filter((x) => x.phone || x.site);
      console.log(`${n} (${city}): ${items.length} всего, ${withContacts.length} с контактами`);
      for (const x of withContacts) {
        all.push({
          name: x.name, niche: n, city, service: n,
          phone: x.phone || "", site: x.site || "", telegram: x.telegram || "",
          source: "OpenStreetMap",
          notes: x.site ? "OSM: сайт" : "OSM: телефон",
        });
      }
    } catch (e) {
      console.log(`${n} (${city}): ошибка ${e.message}`);
    }
  }
}

console.log(`\nВсего к импорту: ${all.length}`);
if (all.length) {
  const res = await fetch(`${RADAR}/api/leads/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: all }),
  });
  console.log("Импорт:", await res.text());
}
