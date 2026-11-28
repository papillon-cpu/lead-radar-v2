// Лид-радар v2 — сервер: лиды, заказы Авито, ИИ-оценка и черновики ответов.
// Данные в /data (живут между деплоями). Ничего не отправляется наружу само: только черновики.
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { auditSite } from "./audit.mjs";
import { STATUSES, STATUS_LABEL, addDays, addLeads, createStore, dueFollowUps, parseLines } from "./crm.mjs";
import { buildLanding } from "./landing.mjs";
import { buildMessages, buildOrderReply, DEFAULT_PROFILE } from "./message.mjs";
import { search2gis } from "./twogis.mjs";
import { CATEGORIES, CATEGORY_GROUPS, discover } from "./discover.mjs";
import { searchOSM } from "./osm.mjs";
import { analyzeOrder, summarize } from "./avito.mjs";
import { collectJobs, JOB_SOURCES } from "./jobs.mjs";
import { AI_PROVIDERS, askAI, jobReplyDraft, messageWithAI, parseJSON, scoreOrderWithAI } from "./ai.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = process.env.DATA_DIR || "/data";
const PUBLIC_DIR = path.join(ROOT, "public");

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json; charset=utf-8" };

// Промис с жёстким таймаутом: не даём запросу висеть до gateway-таймаута.
function withTimeout(promise, ms) {
  let timer;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

// ---------- OpenStreetMap: фоновый сбор с кэшем на диске ----------

const osmJobs = new Map(); // ключ -> промис, чтобы не запускать одно и то же дважды

function readOsmCache(file) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return {}; }
}

function writeOsmCache(file, cache) {
  const keys = Object.keys(cache);
  if (keys.length > 200) for (const k of keys.slice(0, keys.length - 200)) delete cache[k];
  try { writeFileSync(file, JSON.stringify(cache)); } catch {}
}

function startOsmJob(key, query, city, limit, file, fetchImpl) {
  if (osmJobs.has(key)) return;
  const job = (async () => {
    try {
      const items = await searchOSM({ query, city, limit, fetchImpl, timeoutMs: 240000 });
      const cache = readOsmCache(file);
      cache[key] = { at: Date.now(), items };
      writeOsmCache(file, cache);
      console.log(`[osm] ${key}: ${items.length}`);
    } catch (e) {
      console.log(`[osm] ${key}: ошибка ${e.message}`);
    } finally {
      osmJobs.delete(key);
    }
  })();
  osmJobs.set(key, job);
}

export function createApp({ dataDir = DATA_DIR, audit = auditSite, search = search2gis, fetchImpl = fetch } = {}) {
  const store = createStore(path.join(dataDir, "leads.json"));
  const profileFile = path.join(dataDir, "profile.json");
  const ordersFile = path.join(dataDir, "avito-orders.json");
  const jobsFile = path.join(dataDir, "jobs.json");
  const osmCacheFile = path.join(dataDir, "osm-cache.json");

  const loadProfile = () => {
    let saved = {};
    try {
      saved = JSON.parse(readFileSync(profileFile, "utf8"));
    } catch {}
    const envKey = process.env.AI_KEY || "";
    return {
      ...DEFAULT_PROFILE,
      ...saved,
      aiProvider: saved.aiProvider || process.env.AI_PROVIDER || "gigachat",
      aiKey: saved.aiKey || envKey,
      aiModel: saved.aiModel || "",
      twogisKey: saved.twogisKey || process.env.TWOGIS_KEY || "",
      yandexKey: saved.yandexKey || process.env.YANDEX_KEY || "",
    };
  };
  const saveProfile = (p) => {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(profileFile, JSON.stringify(p, null, 2));
  };
  const loadOrders = () => {
    try {
      return JSON.parse(readFileSync(ordersFile, "utf8"));
    } catch {
      return [];
    }
  };
  const saveOrders = (o) => {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(ordersFile, JSON.stringify(o, null, 2));
  };
  // Заказы тоже кэшируем в памяти: сбор площадок и импорт идут параллельно,
  // иначе более поздняя запись затирала бы более раннюю.
  let jobsCache = null;
  const loadJobs = () => {
    if (!jobsCache) {
      try {
        const parsed = JSON.parse(readFileSync(jobsFile, "utf8"));
        jobsCache = Array.isArray(parsed) ? parsed : [];
      } catch {
        jobsCache = [];
      }
    }
    return jobsCache;
  };
  const saveJobs = (j) => {
    if (Array.isArray(j)) jobsCache = j;
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(jobsFile, JSON.stringify(jobsCache, null, 2));
  };

  const ID = /^[a-f0-9]{10}$/;
  const PATCHABLE = ["name", "niche", "city", "phone", "site", "telegram", "service", "address", "url", "notes", "status", "followUpAt"];
  const touch = (lead) => (lead.updatedAt = new Date().toISOString());
  const find = (leads, id) => leads.find((l) => l.id === id);
  const publicProfile = (p) => ({
    ...p,
    aiKey: p.aiKey ? "задан" : "",
    twogisKey: p.twogisKey ? "задан" : "",
    yandexKey: p.yandexKey ? "задан" : "",
  });

  const aiOpts = (prof) => ({ provider: prof.aiProvider, key: prof.aiKey, model: prof.aiModel, fetchImpl });

  // «Горячий» лид: есть телефон, но нет нормального сайта — самый нужный клиент.
  const isHotLead = (l) => {
    if (!l.phone || !l.phone.trim()) return false;
    const a = l.audit;
    if (!a) return !l.site || !l.site.trim();
    return !!a.noSite || (a.score ?? 0) >= 60;
  };

  async function handle(method, url, body) {
    const p = url.pathname;

    // CSV-выгрузка базы лидов для звонков и таблицы.
    if (method === "GET" && p === "/api/leads.csv") {
      const leads = store.load();
      const fCity = (url.searchParams.get("city") || "").trim();
      const fNiche = (url.searchParams.get("niche") || "").trim();
      const fPhone = url.searchParams.get("phone") === "1";
      const fNoSite = url.searchParams.get("nosite") === "1";
      const fHot = url.searchParams.get("hot") === "1";
      const q = (s) => `"${String(s ?? "").replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;
      const head = ["id", "name", "niche", "city", "phone", "site", "telegram", "status", "audit_score", "problems", "first_message"];
      const rows = [head.join(";")];
      for (const l of leads) {
        if (fCity && l.city !== fCity) continue;
        if (fNiche && l.niche !== fNiche) continue;
        if (fPhone && !l.phone) continue;
        if (fNoSite && l.site) continue;
        if (fHot && !isHotLead(l)) continue;
        const a = l.audit || {};
        const m = l.messages || {};
        rows.push([
          l.id, l.name, l.niche, l.city, l.phone, l.site, l.telegram, l.status,
          a.score ?? "", (Array.isArray(a.problems) ? a.problems.join(", ") : ""),
          (m.first || "").replace(/\r?\n/g, " "),
        ].map(q).join(";"));
      }
      return { __csv: "\uFEFF" + rows.join("\r\n") };
    }

    if (method === "GET" && p === "/api/state") {
      const leads = store.load();
      const prof = loadProfile();
      const hot = leads.filter(isHotLead);
      return {
        leads,
        hotCount: hot.length,
        hot,
        profile: publicProfile(prof),
        providers: AI_PROVIDERS,
        statuses: STATUSES.map((s) => ({ id: s, label: STATUS_LABEL[s] })),
        due: dueFollowUps(leads).map((l) => l.id),
        categories: CATEGORIES,
        categoryGroups: CATEGORY_GROUPS,
      };
    }
    if (method === "GET" && p === "/api/landings") {
      const dir = path.join(dataDir, "landings");
      if (!existsSync(dir)) return { landings: [], count: 0 };
      const ids = readdirSync(dir).filter((n) => /^[a-f0-9]{10}$/.test(n));
      const byId = new Map(store.load().map((l) => [l.id, l]));
      const landings = ids
        .map((lid) => {
          const l = byId.get(lid);
          if (!l) return null;
          return { id: lid, name: l.name, niche: l.niche, city: l.city, phone: l.phone, url: `/preview/${lid}/` };
        })
        .filter(Boolean);
      return { landings, count: landings.length };
    }
    if (method === "GET" && p === "/api/orders") {
      return { orders: loadOrders() };
    }

    if (method === "POST" && p === "/api/import") {
      const leads = store.load();
      const input = Array.isArray(body.leads) && body.leads.length ? body.leads : parseLines(body.text, body.defaults || {});
      const res = addLeads(leads, input);
      store.save(leads);
      return res;
    }

    // Заказы Авито: правила + (если есть ключ) ИИ-оценка и черновик ответа.
    if (method === "POST" && p === "/api/avito/analyze") {
      const orders = Array.isArray(body.orders) ? body.orders : [];
      const prof = loadProfile();
      const useAI = body.ai !== false && !!prof.aiKey;
      const out = summarize(orders, prof).orders.map((o) => ({
        ...o,
        reply: o.score > 0 ? buildOrderReply(o.orderText, prof) : "",
      }));
      if (useAI) {
        const limit = Math.min(out.length, Number(body.limit) || 12);
        for (let i = 0; i < limit; i++) {
          const ai = await scoreOrderWithAI(out[i], prof, aiOpts(prof));
          if (!ai) continue;
          out[i] = { ...out[i], ...ai, reply: ai.reply || out[i].reply };
        }
      }
      return {
        total: out.length,
        relevant: out.filter((o) => o.score > 0).length,
        ai: useAI,
        aiScored: out.filter((o) => o.ai).length,
        orders: out,
      };
    }

    // Приём заказов от расширения «Авито-сканер»: сохраняем, чтобы не терять между сессиями.
    if (method === "POST" && p === "/api/avito/orders") {
      const incoming = Array.isArray(body.orders) ? body.orders : [];
      const known = loadOrders();
      const seen = new Set(known.map((o) => o.url));
      let added = 0;
      for (const o of incoming) {
        if (!o?.url || seen.has(o.url)) continue;
        seen.add(o.url);
        known.unshift({ ...o, seenAt: new Date().toISOString(), imported: false });
        added++;
      }
      saveOrders(known.slice(0, 500));
      return { added, total: known.length };
    }

    // Импорт заказов Авито в лиды одним кликом.
    if (method === "POST" && p === "/api/avito/import") {
      const prof = loadProfile();
      const known = loadOrders();
      const urls = new Set((Array.isArray(body.urls) ? body.urls : []).map(String));
      const picks = urls.size ? known.filter((o) => urls.has(o.url)) : known.filter((o) => o.score > 0);
      const leads = store.load();
      const res = addLeads(
        leads,
        picks.map((o) => ({
          name: o.title || "Заказ с Авито",
          niche: o.niche || (o.services || []).map((s) => s.label || s).join(", ") || "заказ с Авито",
          city: o.city || "",
          source: "Авито",
          service: (o.services || []).map((s) => s.label || s).join(", "),
          url: o.url || "",
          address: o.budget ? `Бюджет: ${o.budget} ₽` : "",
          notes: o.reason || "",
        }))
      );
      store.save(leads);
      for (const o of known) if (urls.has(o.url)) o.imported = true;
      saveOrders(known);
      return { ...res, imported: picks.length };
    }

    if (method === "POST" && p === "/api/profile") {
      const cur = loadProfile();
      const next = { ...cur };
      for (const k of ["name", "offer", "portfolio", "contact"]) if (typeof body[k] === "string") next[k] = body[k].slice(0, 300);
      for (const k of ["aiProvider", "aiModel"]) if (typeof body[k] === "string" && body[k].trim()) next[k] = body[k].trim().slice(0, 80);
      if (typeof body.freePreview === "boolean") next.freePreview = body.freePreview;
      if (typeof body.aiKey === "string" && body.aiKey.trim()) next.aiKey = body.aiKey.trim();
      if (typeof body.twogisKey === "string" && body.twogisKey.trim()) next.twogisKey = body.twogisKey.trim();
      if (typeof body.yandexKey === "string" && body.yandexKey.trim()) next.yandexKey = body.yandexKey.trim();
      saveProfile(next);
      return { ok: true };
    }

    // Проверка ключа ИИ: один короткий запрос.
    if (method === "POST" && p === "/api/ai/test") {
      const prof = loadProfile();
      const raw = await askAI({ ...aiOpts(prof), user: "Ответь одним словом: ok", timeoutMs: 20000 });
      if (!raw) return { httpStatus: 502, error: "Модель не ответила. Проверьте ключ и провайдера." };
      return { ok: true, answer: String(raw).slice(0, 100) };
    }

    // Поиск по нескольким источникам сразу: OpenStreetMap, Яндекс.Карты, 2ГИС, ЕГРЮЛ.
    if (method === "POST" && p === "/api/discover") {
      const prof = loadProfile();
      const query = String(body.query || "").trim();
      if (!query) return { httpStatus: 400, error: "Укажите нишу или услугу" };
      const city = String(body.city || "").trim();
      const sources = Array.isArray(body.sources) && body.sources.length ? body.sources : ["egrul"];
      const limit = Number(body.limit) || 40;
      // OSM: публичные зеркала Overpass медленные, а запрос к приложению живёт 30 секунд.
      // Поэтому сбор идёт в фоне, а пользователь сразу получает то, что уже есть в кэше.
      const osmKey = `${query.toLowerCase()}|${city.toLowerCase()}`;
      const cache = readOsmCache(osmCacheFile);
      const cached = cache[osmKey];
      const fresh = cached && Date.now() - cached.at < 24 * 3600 * 1000;
      const osmLive = !sources.includes("osm");
      if (sources.includes("osm") && !fresh) startOsmJob(osmKey, query, city, limit, osmCacheFile, fetchImpl);
      const res = await discover({
        query,
        city,
        sources,
        profile: prof,
        limit,
        fetchImpl,
        osmCache: fresh ? cached.items : null,
        osmLive,
      });
      const leads = store.load();
      const add = addLeads(leads, res.items.map((x) => ({ ...x, niche: query, service: query })));
      store.save(leads);
      return {
        ...add,
        found: res.items.length,
        errors: res.errors,
        cached: Boolean(fresh),
        osmPending: sources.includes("osm") && !fresh,
        osmNote: sources.includes("osm") && !fresh ? "Городская карта собирается в фоне — обновите страницу через минуту" : "",
      };
    }

    // Заказы Авито как источник подбора: превращаем в лиды одним запросом.
    if (method === "POST" && p === "/api/avito/queue") {
      const prof = loadProfile();
      const known = loadOrders();
      const picks = known.filter((o) => o.score > 0);
      const leads = store.load();
      const add = addLeads(
        leads,
        picks.map((o) => ({
          name: o.title || "Заказ с Авито",
          niche: (o.services || []).map((s) => s.label || s).join(", ") || "заказ с Авито",
          city: o.city || "",
          source: "Авито",
          service: (o.services || []).map((s) => s.label || s).join(", "),
          url: o.url || "",
          phone: o.phone || "",
          site: "",
          notes: o.reason || "",
        }))
      );
      store.save(leads);
      return { ...add, orders: picks.length };
    }

    // Заказы с открытых площадок: FL.ru, Kwork, Connect, Telegram, VK.
    if (method === "GET" && p === "/api/jobs") {
      const jobs = loadJobs();
      return { sources: JOB_SOURCES, total: jobs.length, orders: jobs };
    }

    // Черновик отклика на заказ: что писать заказчику.
    if (method === "POST" && p === "/api/jobs/draft") {
      const prof = loadProfile();
      const jobs = loadJobs();
      const ids = Array.isArray(body.ids) && body.ids.length ? new Set(body.ids.map(String)) : null;
      const wanted = jobs.filter((o) => !ids || ids.has(String(o.id)) || ids.has(String(o.url)));
      const out = [];
      for (const o of wanted.slice(0, 20)) {
        let text = null;
        try {
          text = await jobReplyDraft(o, prof, aiOpts(prof));
        } catch {
          text = null;
        }
        // Запасной вариант по шаблону, если AI не ответил или ответил пустым.
        if (!text) text = buildOrderReply(`${o.title || ""}\n${o.text || ""}`, prof);
        out.push({ id: o.id, url: o.url, title: o.title, budget: o.budget, source: o.source, draft: text });
      }
      return { drafts: out, count: out.length };
    }

    if (method === "POST" && p === "/api/jobs/collect") {
      const sources = Array.isArray(body.sources) && body.sources.length ? body.sources : JOB_SOURCES.map((s) => s.id);
      const res = await collectJobs({ sources, fetchImpl, limit: Number(body.limit) || 120 });
      const prev = loadJobs();
      const seen = new Set(prev.map((o) => o.url));
      const fresh = res.orders.filter((o) => !seen.has(o.url));
      const merged = [...fresh, ...prev].slice(0, 400);
      saveJobs(merged);
      return { added: fresh.length, total: merged.length, collected: res.total, errors: res.errors };
    }

    // Заказы с площадок в очередь лидов.
    if (method === "POST" && p === "/api/jobs/import") {
      const jobs = loadJobs();
      const picks = jobs.filter((o) => (o.score || 0) > 0);
      const leads = store.load();
      const add = addLeads(
        leads,
        picks.map((o) => ({
          name: o.title || "Заказ с площадки",
          niche: o.niche || (o.services || []).join(", ") || "заказ на разработку",
          city: "",
          source: o.source || "",
          service: (o.services || []).join(", "),
          url: o.url || "",
          phone: "",
          site: "",
          notes: `${o.source || ""}${o.budget ? " · Бюджет: " + o.budget : ""}\n${(o.text || "").slice(0, 600)}`,
        }))
      );
      store.save(leads);
      return { ...add, orders: picks.length };
    }

    // Импорт лидов из внешнего сборщика OSM: воркспейс ходит по Overpass без лимитов,
    // а приложение только принимает готовую выдачу.
    if (method === "POST" && p === "/api/leads/import") {
      const items = Array.isArray(body.items) ? body.items : [];
      if (!items.length) return { httpStatus: 400, error: "Нет данных для импорта" };
      const leads = store.load();
      const add = addLeads(
        leads,
        items.map((x) => ({
          name: String(x.name || "").trim(),
          niche: String(x.niche || body.niche || "").trim(),
          city: String(x.city || body.city || "").trim(),
          source: x.source ? String(x.source) : "OpenStreetMap",
          service: String(x.service || body.niche || "").trim(),
          url: String(x.url || ""),
          phone: String(x.phone || ""),
          site: String(x.site || ""),
          telegram: String(x.telegram || ""),
          notes: String(x.notes || ""),
        }))
      );
      store.save(leads);
      return { ...add, imported: items.length };
    }

    // Волновой сбор: приложение само ходит в городской справочник и отдаёт готовые карточки.
    // Воркспейс складывает их в приватный датасет и импортирует через /api/leads/import.
    if (method === "POST" && p === "/api/leads/collect") {
      const niche = String(body.niche || body.query || "").trim();
      const city = String(body.city || "").trim();
      if (!niche) return { httpStatus: 400, error: "Укажите нишу" };
      const pages = Math.min(Math.max(Number(body.pages) || 1, 1), 10);
      const limit = Math.min(Math.max(Number(body.limit) || 200, 1), 500);
      try {
        // Каталоговый API 2ГИС недоступен из контейнера приложения — обрываемся быстро,
        // чтобы запрос не висел до gateway-таймаута.
        const items = await withTimeout(search({ query: niche, city, pages, limit }), 20000);
        return { items, count: items.length, niche, city };
      } catch (e) {
        return {
          httpStatus: 502,
          error: "2ГИС недоступен из приложения (TCP-таймаут до catalog.api.2gis.ru). Сбор 2ГИС идёт через браузерный коллектор.",
        };
      }
    }

    if (method === "POST" && p === "/api/leads/delete") {
      const id = String(body.id || "").trim();
      if (!id) return { httpStatus: 400, error: "Нужен id лида" };
      const leads = store.load();
      const before = leads.length;
      const kept = leads.filter((x) => x.id !== id);
      store.save(kept);
      return { removed: before - kept.length, total: kept.length };
    }

    if (method === "POST" && p === "/api/search") {
      const key = process.env.TWOGIS_KEY || loadProfile().twogisKey;
      const found = await search({ query: String(body.query || ""), city: String(body.city || ""), key, pages: Number(body.pages) || 1 });
      const leads = store.load();
      const res = addLeads(leads, found.map((f) => ({ ...f, niche: body.query, city: body.city })));
      store.save(leads);
      return { ...res, found: found.length };
    }

    if (method === "POST" && p === "/api/reply") {
      const prof = loadProfile();
      const rules = buildOrderReply(String(body.text || ""), prof);
      if (body.ai !== false && prof.aiKey) {
        const ai = await scoreOrderWithAI({ title: body.title || "", text: body.text || "" }, prof, aiOpts(prof));
        if (ai?.reply) return { text: ai.reply, ai: true, score: ai.score };
      }
      return { text: rules, ai: false };
    }

    // «Подготовить до N»: массово проверить сайты и собрать сообщения для первых N лидов очереди.
    // Можно передать ids: [...] — тогда готовятся только эти лиды (в любом порядке).
    if (method === "POST" && p === "/api/prepare") {
      const prof = loadProfile();
      const n = Math.min(Number(body.limit) || 10, 30);
      const leads = store.load();
      let todo;
      if (Array.isArray(body.ids) && body.ids.length) {
        const want = new Set(body.ids.map(String));
        todo = leads.filter((l) => want.has(String(l.id)));
      } else {
        todo = leads.filter((l) => !["won", "lost", "skip"].includes(l.status)).slice(0, n);
      }
      // rebuild=1 — пересобрать сообщения даже у тех, кто их уже имеет (после правки шаблона).
      const rebuild = body.rebuild === true || body.rebuild === 1 || body.rebuild === "1";
      // onlyRules=1 — пересобрать только по шаблону, без обращения к AI (быстро и бесплатно).
      const onlyRules = body.onlyRules === true || body.onlyRules === 1 || body.onlyRules === "1";
      // skipAudit=1 — не ходить на сайт вообще: черновик по шаблону без проверки.
      // Нужен для массового прохода по тысячам лидов, где проверка сайта занимает секунды.
      const skipAudit = body.skipAudit === true || body.skipAudit === 1 || body.skipAudit === "1";
      // fastAudit=1 — короткий таймаут проверки сайта (5 с вместо 12): для массового аудита.
      const fastAudit = body.fastAudit === true || body.fastAudit === 1 || body.fastAudit === "1";
      let audited = 0;
      let drafted = 0;
      // Проверки сайтов и генерация текста идут пачками параллельно: иначе батч из 40 лидов
      // не укладывается в лимит шлюза (60 секунд) из-за медленных и мёртвых сайтов.
      const CONCURRENCY = 8;
      for (let i = 0; i < todo.length; i += CONCURRENCY) {
        const slice = todo.slice(i, i + CONCURRENCY);
        await Promise.all(
          slice.map(async (l) => {
            if (!l.audit && !skipAudit) {
              l.audit = fastAudit ? await audit(l.site, { timeoutMs: 5000 }) : await audit(l.site);
              audited++;
            }
            if (!l.messages || !l.messages.first || rebuild) {
              const ai = onlyRules ? null : await messageWithAI(l, l.audit, prof, aiOpts(prof)).catch(() => null);
              l.messages = ai?.text ? { ...buildMessages(l, l.audit, prof), first: ai.text, ai: true } : buildMessages(l, l.audit, prof);
              drafted++;
            }
            if (l.status === "new") l.status = "audited";
            touch(l);
          })
        );
      }
      store.save(leads);
      return { prepared: todo.length, audited, drafted };
    }

    if (method === "POST" && p === "/api/audit-all") {
      const leads = store.load();
      const todo = leads.filter((l) => !l.audit && !["won", "lost", "skip"].includes(l.status)).slice(0, 30);
      for (let i = 0; i < todo.length; i += 3) {
        await Promise.all(
          todo.slice(i, i + 3).map(async (l) => {
            l.audit = await audit(l.site);
            if (l.status === "new") l.status = "audited";
            touch(l);
          })
        );
      }
      store.save(leads);
      return { audited: todo.length };
    }

    const m = p.match(/^\/api\/lead\/([a-f0-9]{10})(?:\/(\w+))?$/);
    if (m) {
      const [, id, action] = m;
      const leads = store.load();
      const lead = find(leads, id);
      if (!lead) return { httpStatus: 404, error: "Лид не найден" };
      if (method === "DELETE" && !action) {
        store.save(leads.filter((l) => l.id !== id));
        return { ok: true };
      }
      if (method === "POST" && !action) {
        for (const k of PATCHABLE) if (typeof body[k] === "string") lead[k] = body[k].slice(0, 2000);
        if (body.status && !STATUSES.includes(body.status)) return { httpStatus: 400, error: "Неизвестный статус" };
        if (lead.followUpAt === "") lead.followUpAt = null;
        touch(lead);
        store.save(leads);
        return lead;
      }
      if (method === "POST" && action === "audit") {
        lead.audit = await audit(lead.site);
        if (lead.status === "new") lead.status = "audited";
        touch(lead);
        store.save(leads);
        return lead;
      }
      if (method === "POST" && action === "message") {
        const prof = loadProfile();
        const rules = buildMessages(lead, lead.audit, prof);
        let messages = rules;
        if (body.ai !== false && prof.aiKey) {
          const ai = await messageWithAI(lead, lead.audit, prof, aiOpts(prof));
          if (ai?.text) messages = { ...rules, first: ai.text, ai: true };
        }
        lead.messages = messages;
        if (["new", "audited"].includes(lead.status)) lead.status = "drafted";
        touch(lead);
        store.save(leads);
        return lead;
      }
      if (method === "POST" && action === "landing") {
        const dir = path.join(dataDir, "landings", id);
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, "index.html"), buildLanding(lead, { author: loadProfile().name }));
        return { url: `/preview/${id}/` };
      }
      if (method === "POST" && action === "contacted") {
        lead.status = "contacted";
        lead.contactedAt = new Date().toISOString();
        lead.followUpAt = addDays(new Date(), 3);
        touch(lead);
        store.save(leads);
        return lead;
      }
    }
    return { httpStatus: 404, error: "Не найдено" };
  }

  const readBody = (req) =>
    new Promise((resolve) => {
      // Копим буферами, а не строками: chunk может разрезать многобайтный UTF-8
      // посреди кириллицы, и raw += c превращал символ в два "�".
      const chunks = [];
      let size = 0;
      req.on("data", (c) => {
        chunks.push(c);
        size += c.length;
        if (size > 8 * 1024 * 1024) req.destroy();
      });
      req.on("end", () => {
        try {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve(raw ? JSON.parse(raw) : {});
        } catch {
          resolve({});
        }
      });
    });

  const send = (res, status, data, type = "application/json; charset=utf-8") => {
    res.writeHead(status, { "Content-Type": type, "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS" });
    if (Buffer.isBuffer(data)) return res.end(data);
    res.end(type.startsWith("application/json") ? JSON.stringify(data) : data);
  };

  async function handler(req, res) {
    const url = new URL(req.url, "http://x");
    if (req.method === "OPTIONS") return send(res, 204, "");
    const method = req.method;

    if (method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      const file = path.join(PUBLIC_DIR, "index.html");
      if (!existsSync(file)) return send(res, 500, "Нет интерфейса", "text/plain; charset=utf-8");
      return send(res, 200, readFileSync(file), MIME[".html"]);
    }
    const asset = path.join(PUBLIC_DIR, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ""));
    if (method === "GET" && asset.startsWith(PUBLIC_DIR) && existsSync(asset) && statSync(asset).isFile()) {
      return send(res, 200, readFileSync(asset), MIME[path.extname(asset)] || "application/octet-stream");
    }

    // Исходники проекта для синхронизации с GitHub (workflow забирает их отсюда).
    if (method === "GET" && url.pathname.startsWith("/repo/")) {
      const rel = path.normalize(decodeURIComponent(url.pathname.slice("/repo/".length))).replace(/^(\.\.[/\\])+/, "");
      const file = path.join(PUBLIC_DIR, "repo", rel);
      if (file.startsWith(ROOT) && existsSync(file) && statSync(file).isFile()) {
        return send(res, 200, readFileSync(file), MIME[path.extname(file)] || "application/octet-stream");
      }
      return send(res, 404, { error: "Не найдено" });
    }

    const preview = url.pathname.match(/^\/preview\/([a-f0-9]{10})\/(.*)$/);
    if (method === "GET" && preview) {
      const file = path.join(dataDir, "landings", preview[1], preview[2] || "index.html");
      if (!existsSync(file)) return send(res, 404, "Нет лендинга", "text/plain; charset=utf-8");
      return send(res, 200, readFileSync(file), MIME[".html"]);
    }

    if (url.pathname.startsWith("/api/")) {
      const body = method === "GET" ? {} : await readBody(req);
      try {
        const out = await handle(method, url, body);
        if (out?.httpStatus) return send(res, out.httpStatus, { error: out.error || "Ошибка" });
        if (out?.__csv) return send(res, 200, out.__csv, "text/csv; charset=utf-8");
        return send(res, 200, out);
      } catch (e) {
        return send(res, 500, { error: String(e?.message || e) });
      }
    }
    return send(res, 404, { error: "Не найдено" });
  }

  return { handler, handle, store, loadProfile, saveProfile };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const app = createApp();
  const port = Number(process.env.PORT || 3000);
  createServer(app.handler).listen(port, "0.0.0.0", () => {
    console.log(`lead-radar v2 на ${port}`);
    // Прогрев кэша OSM: базовые ниши для Москвы собираются сразу при старте.
    const warm = ["Стоматология", "Психолог", "Барбершоп", "Клининг", "Ремонт квартир", "Юрист", "Стоматолог"];
    const cacheFile = path.join(process.env.DATA_DIR || "/data", "osm-cache.json");
    for (const q of warm) startOsmJob(`${q.toLowerCase()}|москва`, q, "Москва", 40, cacheFile, fetch);
  });
}
