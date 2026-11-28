// Сбор заказов на разработку с открытых площадок: Kwork, FL.ru (RSS), Connect, Telegram-превью, VK-группы.
// Только публичные страницы и фиды, которые отдают серверный HTML. Никаких логинов и обхода капчи.

import { matchOrder } from "./avito.mjs";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

export const JOB_SOURCES = [
  { id: "flru", label: "FL.ru", note: "RSS, свежие заказы" },
  { id: "kwork", label: "Kwork", note: "проекты, встроенный JSON" },
  { id: "connect", label: "Connect", note: "агрегатор Telegram+Kwork" },
  { id: "telegram", label: "Telegram-каналы", note: "публичное превью" },
  { id: "vk", label: "VK-группы", note: "публичные страницы" },
];

export const TG_CHANNELS = [
  "@webfrl", "@frilans", "@zakazy_dlya_frilanserov", "@digitaltender", "@freelancetaverna",
  "@workk_on", "@normrabota", "@theyseeku", "@bot_jobs",
];

export const VK_GROUPS = ["freelance4site", "na__zakaze", "freelance_work", "free_lanceru"];

const CONNECT_NICHES = [
  "chatbot-developer", "website-developer", "design", "marketing", "copywriting",
];

const stripHtml = (s) =>
  String(s || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

async function get(url, { headers = {}, timeoutMs = 25000, fetchImpl = fetch } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: {
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "ru-RU,ru;q=0.9",
        ...headers,
      },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(String(res.status));
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

const uniq = (list) => {
  const seen = new Set();
  const out = [];
  for (const x of list) {
    const key = (x.url || "") + "|" + (x.title || "");
    if (!x.title || seen.has(key)) continue;
    seen.add(key);
    out.push(x);
  }
  return out;
};

/* ------------------------------- FL.ru RSS ------------------------------- */

export async function fetchFlru({ fetchImpl = fetch, limit = 60 } = {}) {
  const xml = await get("https://www.fl.ru/rss/all.xml", {
    fetchImpl,
    headers: { Accept: "application/rss+xml, application/xml;q=0.9, */*;q=0.8", Referer: "https://www.fl.ru/" },
  });
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const chunk = m[1];
    const pick = (tag) => {
      const r = chunk.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`));
      if (!r) return "";
      return r[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
    };
    const title = stripHtml(pick("title"));
    const link = pick("link");
    const desc = stripHtml(pick("description"));
    if (!title) continue;
    items.push({ title, url: link, text: desc, source: "FL.ru", budget: detectBudgetLocal(desc) });
  }
  return items.slice(0, limit);
}

/* --------------------------------- Kwork --------------------------------- */

/** Вырезает JSON-объект из html начиная с позиции start: баланс фигурных скобок со строковыми литералами. */
function balanceJson(html, start) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  return "";
}

export async function fetchKwork({ fetchImpl = fetch, pages = 2 } = {}) {
  const items = [];
  for (let p = 1; p <= pages; p++) {
    const html = await get(`https://kwork.ru/projects?page=${p}`, { fetchImpl });
    const marker = '"wants"';
    const i = html.indexOf(marker);
    if (i < 0) continue;
    let depth = 0;
    let start = -1;
    for (let j = i - 1; j >= 0; j--) {
      const c = html[j];
      if (c === "}") depth++;
      else if (c === "{") {
        depth--;
        if (depth < 0) {
          start = j;
          break;
        }
      }
    }
    if (start < 0) continue;
    let obj = null;
    try {
      obj = JSON.parse(balanceJson(html, start));
    } catch {}
    const wants = obj?.wants || [];
    for (const w of wants) {
      const title = String(w.name || "").trim();
      if (!title) continue;
      const budget = w.possiblePriceLimit ? String(w.possiblePriceLimit) : "";
      items.push({
        title,
        url: w.id ? `https://kwork.ru/projects/${w.id}` : "https://kwork.ru/projects",
        text: String(w.description || "").slice(0, 1500),
        source: "Kwork",
        budget,
        date: w.date_active || "",
      });
    }
  }
  return items;
}

/* -------------------------------- Connect -------------------------------- */

export async function fetchConnect({ fetchImpl = fetch, niches = CONNECT_NICHES } = {}) {
  const items = [];
  for (const n of niches) {
    let html = "";
    try {
      html = await get(`https://connect.tg/orders/development/${n}`, { fetchImpl });
    } catch {
      continue;
    }
    const arts = html.match(/<article class="order-card-shadow[\s\S]*?<\/article>/g) || [];
    for (const a of arts) {
      const href = a.match(/href="\/orders\/([0-9a-f-]{36})"/i);
      const title = stripHtml((a.match(/<h3[^>]*>([\s\S]*?)<\/h3>/) || [])[1] || "");
      const body = stripHtml(a);
      if (!title) continue;
      const budget = (body.match(/([\d\s\u00a0]+)\s*₽\s*до\s*([\d\s\u00a0]+)\s*₽/i) || [])[0] || "";
      items.push({
        title,
        url: href ? `https://connect.tg/orders/${href[1]}` : "https://connect.tg/orders/development/" + n,
        text: body.slice(0, 2500),
        source: "Connect",
        budget,
      });
    }
  }
  return items;
}

/* ------------------------------ Telegram ---------------------------------- */

export async function fetchTelegram({ fetchImpl = fetch, channels = TG_CHANNELS } = {}) {
  const items = [];
  for (const ch of channels) {
    let html = "";
    try {
      html = await get(`https://t.me/s/${ch.replace(/^@/, "")}`, { fetchImpl });
    } catch {
      continue;
    }
    const blocks = html.split('class="tgme_widget_message ').slice(1);
    for (const b of blocks) {
      const tm = b.match(/datetime="([^"]+)"/);
      const tm2 = b.match(/<time[^>]*datetime="([^"]+)"/);
      const date = (tm || tm2 || [])[1] || "";
      const text = stripHtml((b.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || "");
      if (!text) continue;
      const link = (b.match(/class="tgme_widget_message_owner_name"[\s\S]*?href="([^"]+)"/) || [])[1] || "";
      const postId = (b.match(/data-post="([^"]+)"/) || [])[1] || "";
      items.push({
        title: text.split("\n")[0].slice(0, 120),
        url: postId ? `https://t.me/${postId.replace("/", "/")}` : link ? `https://t.me/${link.replace("https://t.me/", "")}` : `https://t.me/s/${ch}`,
        text: text.slice(0, 2000),
        source: "Telegram",
        date,
        channel: ch,
      });
    }
  }
  return items;
}

/* ---------------------------------- VK ------------------------------------ */

/** Вырезает JSON-массив или объект из html начиная с позиции start: баланс скобок со строковыми литералами. */
function balanceAny(html, start) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  const open = { "[": "]", "{": "}" };
  const stack = [];
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (open[c]) stack.push(open[c]);
    else if (c === "]" || c === "}") {
      if (!stack.length) return html.slice(start, i);
      const want = stack.pop();
      if (want !== c) return html.slice(start, i);
      if (!stack.length) return html.slice(start, i + 1);
    }
  }
  return "";
}

export async function fetchVk({ fetchImpl = fetch, groups = VK_GROUPS } = {}) {
  const items = [];
  for (const g of groups) {
    let html = "";
    try {
      html = await get(`https://vk.ru/${g}`, { fetchImpl });
    } catch {
      continue;
    }
    const pref = html.indexOf("apiPrefetchCache = [");
    if (pref < 0) continue;
    const arrStart = html.indexOf("[", pref);
    if (arrStart < 0) continue;
    const raw = balanceAny(html, arrStart);
    let arr = [];
    try {
      arr = JSON.parse(raw);
    } catch {
      continue;
    }
    for (const entry of arr) {
      const resp = entry?.response;
      const itemsArr = resp?.items || resp?.groups?.[0]?.items;
      const list = Array.isArray(itemsArr) ? itemsArr : [];
      const owner = resp?.groups?.[0]?.id || resp?.object_id;
      for (const p of list) {
        const text = String(p.text || "").trim();
        if (!text) continue;
        const date = p.date ? new Date(p.date * 1000).toISOString() : "";
        items.push({
          title: text.split("\n")[0].slice(0, 120),
          url: p.id && owner ? `https://vk.ru/wall${Math.abs(owner)}_${p.id}` : `https://vk.ru/${g}`,
          text: text.slice(0, 2000),
          source: "VK",
          date,
          group: g,
        });
      }
    }
  }
  return items;
}

function detectBudgetLocal(text) {
  const m = String(text).match(/([\d\s\u00a0]+)\s*(?:₽|руб)/i);
  return m ? m[1].replace(/[\s\u00a0]/g, "") : "";
}

/** Собирает заказы со всех площадок и оценивает их теми же правилами, что и Авито. */
export async function collectJobs({ sources = ["flru", "kwork", "connect", "telegram", "vk"], fetchImpl = fetch, limit = 120 } = {}) {
  const errors = [];
  let raw = [];
  const jobs = {
    flru: () => fetchFlru({ fetchImpl }),
    kwork: () => fetchKwork({ fetchImpl }),
    connect: () => fetchConnect({ fetchImpl }),
    telegram: () => fetchTelegram({ fetchImpl }),
    vk: () => fetchVk({ fetchImpl }),
  };
  const results = await Promise.all(
    sources.map(async (id) => {
      try {
        const list = await jobs[id]();
        return list.map((x) => ({ ...x, sourceId: id }));
      } catch (e) {
        errors.push(`${id}: ${e.message}`);
        return [];
      }
    })
  );
  for (const r of results) raw = raw.concat(r);

  const scored = raw
    .map((x) => {
      const m = matchOrder({ title: x.title, text: x.text, url: x.url, budget: x.budget });
      return {
        title: x.title,
        url: x.url,
        text: String(x.text || "").slice(0, 1200),
        source: x.source,
        date: x.date || "",
        budget: x.budget || m.budget,
        score: m.score,
        services: m.services.map((s) => s.label),
        niche: m.niche,
        reason: m.reason,
      };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  return { orders: scored.slice(0, limit), total: raw.length, errors };
}
