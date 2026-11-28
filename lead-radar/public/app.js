// Лид-радар: рабочий стол. Три панели — поиск, отбор, карточка клиента.
const $ = (s) => document.querySelector(s);
const state = { leads: [], orders: [], profile: {}, statuses: [], selected: null, categories: [], categoryGroups: [] };

const STATUS_LABEL = {
  new: "Новый", audited: "Проверен", drafted: "Сообщение готово", contacted: "Написали",
  replied: "Ответил", call: "Созвон", won: "Клиент", lost: "Отказ", skip: "Пропустить",
};
const ACTIVE = ["new", "audited", "drafted", "contacted", "replied", "call"];

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json" },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Ошибка " + res.status);
  return data;
}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function loadLandings() {
  const box = $("#landings");
  if (!box) return;
  try {
    const r = await api("/api/landings");
    const list = r.landings || [];
    if (!list.length) {
      box.innerHTML = '<p class="muted small">Лендингов пока нет. Выбери лида без сайта в очереди и нажми «Сделать лендинг».</p>';
      return;
    }
    box.innerHTML = list
      .map(
        (l) => `<a class="row space" style="text-decoration:none;color:inherit" href="${l.url}" target="_blank">
        <div><b>${l.name}</b><div class="muted small">${l.niche || ""} · ${l.city || ""} · ${l.phone || "без телефона"}</div></div>
        <span class="chip">открыть</span>
      </a>`
      )
      .join("");
  } catch (e) {
    box.innerHTML = `<p class="muted small">Не удалось загрузить: ${e.message}</p>`;
  }
}

async function load() {
  const data = await api("/api/state");
  state.leads = data.leads || [];
  state.profile = data.profile || {};
  state.statuses = data.statuses || [];
  state.categories = data.categories || [];
  state.categoryGroups = data.categoryGroups || [];
  renderCats();
  renderCityFilter();
  renderNicheFilter();
  renderQueue();
  renderSettings();
  const hotN = state.leads.filter(isHot).length;
  $("#queueCount").textContent = `${state.leads.filter((l) => ACTIVE.includes(l.status)).length} в очереди · 🔥 ${hotN} нужен сайт`;
  if (state.selected) renderCard(findLead(state.selected));
}

const findLead = (id) => state.leads.find((l) => l.id === id);

function renderCats() {
  const groups = state.categoryGroups?.length
    ? state.categoryGroups
    : [{ group: "", items: state.categories || [] }];
  $("#cats").innerHTML = groups
    .map(
      (g) => `<div class="catgroup"><div class="catgroup-t">${esc(g.group)}</div><div class="chips">` +
        g.items.map((c) => `<button data-cat="${esc(c)}">${esc(c)}</button>`).join("") +
        `</div></div>`
    )
    .join("");
  $("#cats").onclick = (e) => {
    const b = e.target.closest("button[data-cat]");
    if (!b) return;
    $("#q").value = b.dataset.cat;
    $("#city").focus();
  };
}

function isHot(l) {
  if (!l.phone || !String(l.phone).trim()) return false;
  const a = l.audit;
  if (!a) return !l.site || !String(l.site).trim();
  return !!a.noSite || (a.score ?? 0) >= 60;
}

function visibleLeads() {
  const onlyActive = $("#onlyActive").checked;
  const onlyPhone = $("#onlyPhone").checked;
  const onlyHot = $("#onlyHot") ? $("#onlyHot").checked : false;
  const citySel = $("#cityFilter") ? $("#cityFilter").value : "";
  const nicheSel = $("#nicheFilter") ? $("#nicheFilter").value : "";
  const f = $("#filter").value.trim().toLowerCase();
  return state.leads.filter((l) => {
    if (onlyActive && !ACTIVE.includes(l.status)) return false;
    if (onlyPhone && !l.phone) return false;
    if (onlyHot && !isHot(l)) return false;
    if (citySel && l.city !== citySel) return false;
    if (nicheSel && l.niche !== nicheSel) return false;
    if (!f) return true;
    return (l.name + " " + l.city + " " + l.niche).toLowerCase().includes(f);
  });
}

function renderCityFilter() {
  const sel = $("#cityFilter");
  if (!sel) return;
  const cur = sel.value;
  const counts = {};
  state.leads.forEach((l) => {
    if (l.city) counts[l.city] = (counts[l.city] || 0) + 1;
  });
  const cities = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  sel.innerHTML =
    '<option value="">Все города (' + state.leads.length + ")</option>" +
    cities.map((c) => `<option value="${esc(c)}">${esc(c)} (${counts[c]})</option>`).join("");
  sel.value = cur;
}

function renderNicheFilter() {
  const sel = $("#nicheFilter");
  if (!sel) return;
  const cur = sel.value;
  const counts = {};
  state.leads.forEach((l) => {
    if (l.niche) counts[l.niche] = (counts[l.niche] || 0) + 1;
  });
  const niches = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  sel.innerHTML =
    '<option value="">Все ниши (' + Object.keys(counts).length + ")</option>" +
    niches.map((n) => `<option value="${esc(n)}">${esc(n)} (${counts[n]})</option>`).join("");
  sel.value = cur;
}

function renderQueue() {
  const list = visibleLeads();
  const cc = $("#cityCount");
  if (cc) {
    const phones = list.filter((l) => l.phone).length;
    cc.textContent = `Показано ${list.length}, с телефоном ${phones}`;
  }
  $("#queue").innerHTML = list.length
    ? list
        .map((l) => {
          const badges = [];
          if (l.source) badges.push(`<span class="badge">${esc(l.source)}</span>`);
          if (isHot(l)) badges.push(`<span class="badge hot">🔥 нужен сайт</span>`);
          if (l.audit && l.audit.ok) badges.push(`<span class="badge ok">сайт проверен</span>`);
          else if (l.audit) badges.push(`<span class="badge warn">есть замечания</span>`);
          else badges.push(`<span class="badge">не проверен</span>`);
          if (l.messages) badges.push(`<span class="badge info">${esc(STATUS_LABEL[l.status] || l.status)}</span>`);
          return `<div class="qitem ${l.id === state.selected ? "sel" : ""}" data-id="${l.id}">
            <div class="qname">${esc(l.name)}</div>
            <div class="qmeta">${esc(l.niche || "")}${l.city ? " · " + esc(l.city) : ""}</div>
            <div>${badges.join("")}</div>
          </div>`;
        })
        .join("")
    : `<div class="empty">Пока пусто. Задайте нишу и нажмите «Найти клиентов».</div>`;
  $("#queue").onclick = (e) => {
    const it = e.target.closest(".qitem");
    if (!it) return;
    state.selected = it.dataset.id;
    renderQueue();
    renderCard(findLead(state.selected));
  };
}

function renderCard(l) {
  if (!l) {
    $("#cardBox").innerHTML = `<h2 class="muted">Клиент не выбран</h2>`;
    return;
  }
  const a = l.audit;
  const auditText = a
    ? a.ok
      ? "Сайт в порядке — можно предлагать."
      : (a.problems || []).join("; ") || "Есть замечания."
    : "Ещё не проверена.";
  const yandexLink = l.site
    ? `https://yandex.ru/maps/?text=${encodeURIComponent(l.name + " " + l.city)}`
    : `https://yandex.ru/maps/?text=${encodeURIComponent(l.name + " " + (l.city || ""))}`;
  const avitoLink = `https://www.avito.ru/${encodeURIComponent((l.city || "").replace(/ /g, "/"))}?q=${encodeURIComponent(l.name)}`;
  const wa = l.phone ? "https://wa.me/7" + String(l.phone).replace(/\D/g, "").slice(-10) : "";
  $("#cardBox").innerHTML = `
    <h2>${esc(l.name)}</h2>
    <div class="row">
      <span class="badge">${esc(STATUS_LABEL[l.status] || l.status)}</span>
      ${l.source ? `<span class="badge">${esc(l.source)}</span>` : ""}
    </div>
    <div class="label">ПРОВЕРКА САЙТА</div>
    <p class="small">${esc(auditText)}</p>
    <div class="row">
      <a href="${yandexLink}" target="_blank">Открыть на карте ↗</a>
      <a href="${avitoLink}" target="_blank">Найти на Авито ↗</a>
    </div>
    <div class="row" style="margin-top:12px">
      <button class="primary" data-act="audit">Проверить сайт</button>
      <button data-act="message">Составить сообщение</button>
      <button data-act="landing">Лендинг-превью</button>
      <button data-act="contacted" class="${l.status === "contacted" ? "" : "primary"}">${l.status === "contacted" ? "✓ Написали" : "✍️ Отметить: написал"}</button>
    </div>
    <div id="cardOut"></div>
    <div class="label">ДАННЫЕ КЛИЕНТА</div>
    <dl class="kv">
      <dt>САЙТ</dt><dd>${l.site ? `<a href="${esc(l.site)}" target="_blank">${esc(l.site)}</a>` : "Не указан"}</dd>
      <dt>ТЕЛЕФОН</dt><dd>${esc(l.phone || "Не указан")}</dd>
      <dt>TELEGRAM</dt><dd>${esc(l.telegram || "Не указан")}</dd>
      <dt>WHATSAPP</dt><dd>${wa ? `<a href="${wa}" target="_blank">${esc(l.phone)}</a>` : "Не указан"}</dd>
      <dt>АДРЕС</dt><dd>${esc(l.address || "Не указан")}</dd>
      ${l.url ? `<dt>АВИТО</dt><dd><a href="${esc(l.url)}" target="_blank">Объявление ↗</a></dd>` : ""}
      ${l.notes ? `<dt>ЗАМЕТКА</dt><dd>${esc(l.notes)}</dd>` : ""}
    </dl>
    <div class="label">СТАТУС</div>
    <select id="statusSel">${state.statuses
      .map((s) => `<option value="${s.id}" ${s.id === l.status ? "selected" : ""}>${esc(s.label)}</option>`)
      .join("")}</select>`;

  $("#cardBox").onclick = async (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    btn.disabled = true;
    const out = $("#cardOut");
    try {
      if (act === "audit") {
        out.innerHTML = `<div class="muted small">Проверяю сайт…</div>`;
        await api(`/api/lead/${l.id}/audit`, { method: "POST", body: {} });
      }
      if (act === "message") {
        out.innerHTML = `<div class="muted small">Готовлю сообщение…</div>`;
        await api(`/api/lead/${l.id}/message`, { method: "POST", body: {} });
      }
      if (act === "landing") {
        const r = await api(`/api/lead/${l.id}/landing`, { method: "POST", body: {} });
        out.innerHTML = `<div class="msgbox">Превью готово: <a href="${r.url}" target="_blank">${r.url}</a></div>`;
        loadLandings();
      }
      if (act === "contacted") {
        await api(`/api/lead/${l.id}/contacted`, { method: "POST", body: {} });
        out.innerHTML = `<div class="msgbox">Отмечено как «Написали». Напомню через 3 дня.</div>`;
      }
      await load();
      const fresh = findLead(l.id);
      if (fresh?.messages?.first) {
        $("#cardOut").innerHTML = `<div class="label">СООБЩЕНИЕ</div><div class="msgbox">${esc(fresh.messages.first)}</div>`;
      }
    } catch (err) {
      out.innerHTML = `<div class="msgbox">Не получилось: ${esc(err.message)}</div>`;
    } finally {
      btn.disabled = false;
    }
  };
  $("#statusSel").onchange = async (e) => {
    await api(`/api/lead/${l.id}`, { method: "POST", body: { status: e.target.value } });
    await load();
  };
}

async function loadOrders() {
  try {
    const r = await api("/api/orders");
    state.orders = r.orders || [];
    const good = state.orders.filter((o) => o.score > 0).length;
    $("#ordersBox").innerHTML = state.orders.length
      ? `${state.orders.length} заказов, ${good} подходящих`
      : "Заказов пока нет — запустите расширение «Авито-сканер». ";
  } catch {
    $("#ordersBox").textContent = "Не удалось загрузить заказы";
  }
}

// Стемы ключевых слов: «бот» не должен ловиться внутри «работа»,
// а «сайт» должен находить «сайта», «сайты», «сайт».
const CODEC_STEMS = [
  "сайт", "лендинг", "бот", "телеграм", "автоматиз", "python", "разработ",
  "верстк", "frontend", "backend", "back-end", "парсер", "автоотвеч",
  "нейросет", "нейро", "искусственн", "интеграц", "дороботк", "доработк",
  "автоматизац", "программист", "разработчик", "программ", "софт",
  "chatgpt", "gpt", "openai", "gemini", "claude", "cursor", "codex",
  "prompt", "llm", "агент", "teleg", "telegram", "discord", "вк",
];

// В JS \b не работает с кириллицей (\w — только ASCII),
// поэтому границы слов задаём вручную через [^а-яёa-z0-9].
const CODEC_RE = new RegExp(
  "(^|[^а-яёa-z0-9])(" +
    CODEC_STEMS.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[а-яёa-z0-9]{0,3}").join("|") +
    ")([^а-яёa-z0-9]|$)",
  "i"
);

const AI_WORD_RE = /(^|[^а-яёa-z0-9])(ии|ai)([^а-яёa-z0-9]|$)/i;

// Роли, которые не про разработку, даже если в тексте есть «сайт».
const CODEC_NEG_RE = new RegExp(
  "(^|[^а-яёa-z0-9])(" +
    [
      "smm", "смм", "копирайт", "сео", "seo", "дизайнер", "дизайн", "моушн",
      "ассистент", "менеджер", "реклам", "маркетолог", "оператор", "модератор",
      "аниматор", "иллюстратор", "фотограф", "видеограф", "рекрутер",
      "бухгалтер", "юрист", "логист", "курьер", "продавец", "кассир",
      "анимирован", "ролик", "монтаж", "озвучк", "ссылочн", "продвижени",
      "аккаунт", "тг-канал", "вакансия", "подработк", "трафик", "лид",
    ].join("|") +
    ")([а-яёa-z0-9]{0,4})([^а-яёa-z0-9]|$)",
  "i"
);

// Служебные фразы площадок («контакт заказчика — в боте») — не признак разработки.
const CODEC_NOISE_RE =
  /(^|[^а-яёa-z0-9])(в боте|в телеграм боте|контакт заказчика|заказчик в боте)([^а-яёa-z0-9]|$)/i;

function jobIsRelevant(o) {
  // services — это авто-теги площадки, они шумные; смотрим только на исходный текст.
  let s = ((o.title || "") + " " + (o.text || "")).toLowerCase();
  s = s.replace(CODEC_NOISE_RE, " ");
  const isDev = CODEC_RE.test(s) || AI_WORD_RE.test(s);
  if (!isDev) return false;
  const t = (o.title || "").toLowerCase();
  if (CODEC_NEG_RE.test(t) && !STRONG_DEV_RE.test(t)) return false;
  return true;
}

// Прямое попадание в разработку — даже если в заголовке есть «менеджер» и т.п.
const STRONG_DEV_RE =
  /(разработ|программист|бот|лендинг|автоматизац|верстк|python|frontend|backend|back-end|api|интеграц|парсер|деплой|выкат)/i;

// Числовое значение бюджета для сортировки: 20 000 ₽ -> 20000.
function jobBudgetNum(o) {
  const m = String(o.budget || "").match(/[\d\s\u00a0]+/);
  if (!m) return 0;
  const n = parseInt(m[0].replace(/[\s\u00a0]/g, ""), 10);
  return Number.isFinite(n) ? n : 0;
}

async function loadJobs() {
  try {
    const r = await api("/api/jobs");
    const list = r.orders || [];
    const onlyRelevant = $("#jobsRelevant") && $("#jobsRelevant").checked;
    const srcSel = $("#jobsSource") ? $("#jobsSource").value : "";
    let shown = list;
    if (srcSel) shown = shown.filter((o) => o.source === srcSel);
    const relevant = shown.filter(jobIsRelevant);
    const use = (onlyRelevant ? relevant : shown).slice().sort((a, b) => {
      const sc = (b.score || 0) - (a.score || 0);
      if (sc !== 0) return sc;
      return jobBudgetNum(b) - jobBudgetNum(a);
    });
    const srcCounts = {};
    list.forEach((o) => {
      if (o.source) srcCounts[o.source] = (srcCounts[o.source] || 0) + 1;
    });
    const srcSelEl = $("#jobsSource");
    if (srcSelEl) {
      const cur = srcSelEl.value;
      srcSelEl.innerHTML =
        '<option value="">Все площадки (' + list.length + ")</option>" +
        Object.keys(srcCounts)
          .sort((a, b) => srcCounts[b] - srcCounts[a])
          .map((s) => `<option value="${esc(s)}">${esc(s)} (${srcCounts[s]})</option>`)
          .join("");
      srcSelEl.value = cur;
    }
    $("#jobsBox").innerHTML = use.length
      ? `${list.length} заказов · ${relevant.length} подходят под сайты/ботов/автоматизацию · показано ${use.length}`
      : "Пока пусто — нажмите «Собрать заказы».";
    $("#jobsList").innerHTML = use
      .slice(0, 60)
      .map(
        (o, i) =>
          `<div class="jobrow"><span class="score">${o.score || 0}</span>` +
          `<a href="${esc(o.url)}" target="_blank" rel="noopener">${esc(o.title || "").slice(0, 90)}</a>` +
          `<span class="src">${esc(o.source || "")}</span>` +
          `<span class="muted small">${esc((o.services || []).join(", "))}${o.budget ? " · " + esc(o.budget) : ""}</span></div>`
      )
      .join("");
  } catch {
    $("#jobsBox").textContent = "Не удалось загрузить заказы с площадок";
  }
}

// Черновики откликов на заказы: берём текущий отфильтрованный список.
$("#draftJobs").onclick = async (e) => {
  e.target.disabled = true;
  const old = e.target.textContent;
  e.target.textContent = "Пишу черновики…";
  const box = $("#jobsDraftBox");
  box.innerHTML = '<span class="muted small">Собираю черновики откликов, это занимает до минуты…</span>';
  try {
    const list = (await api("/api/jobs")).orders || [];
    const onlyRelevant = $("#jobsRelevant") && $("#jobsRelevant").checked;
    const srcSel = $("#jobsSource") ? $("#jobsSource").value : "";
    let use = list;
    if (srcSel) use = use.filter((o) => o.source === srcSel);
    if (onlyRelevant) use = use.filter(jobIsRelevant);
    use = use.slice().sort((a, b) => {
      const sc = (b.score || 0) - (a.score || 0);
      if (sc !== 0) return sc;
      return jobBudgetNum(b) - jobBudgetNum(a);
    }).slice(0, 20);
    if (!use.length) {
      box.innerHTML = '<span class="muted small">Нет заказов под текущий фильтр.</span>';
      return;
    }
    const r = await api("/api/jobs/draft", { method: "POST", body: { ids: use.map((o) => o.url) } });
    const drafts = r.drafts || [];
    box.innerHTML =
      drafts
        .map(
          (d) =>
            `<details class="draftbox"><summary>${esc(d.title || "").slice(0, 90)}` +
            `<span class="muted small"> · ${esc(d.source || "")}${d.budget ? " · " + esc(d.budget) : ""}</span></summary>` +
            `<pre class="drafttext">${esc(d.draft || "")}</pre>` +
            `<div class="row"><a class="btn small" href="${esc(d.url || "")}" target="_blank" rel="noopener">Открыть заказ</a>` +
            `<button class="small" data-copy="${esc(d.draft || "")}">Скопировать</button></div></details>`
        )
        .join("") || '<span class="muted small">Черновики не получились.</span>';
    box.querySelectorAll("button[data-copy]").forEach((b) => {
      b.onclick = async () => {
        try {
          await navigator.clipboard.writeText(b.dataset.copy);
          b.textContent = "Скопировано";
        } catch {
          b.textContent = "Не вышло";
        }
      };
    });
  } catch (err) {
    box.innerHTML = '<span class="muted small">Ошибка: ' + esc(err.message) + "</span>";
  } finally {
    e.target.disabled = false;
    e.target.textContent = old;
  }
};

$("#collectJobs").onclick = async (e) => {
  e.target.disabled = true;
  const old = e.target.textContent;
  e.target.textContent = "Собираю…";
  try {
    const r = await api("/api/jobs/collect", { method: "POST", body: {} });
    $("#jobsBox").innerHTML = `Добавлено ${r.added} новых, всего ${r.total}. Собрано на площадках: ${r.collected}.` +
      (r.errors?.length ? `<br><span class="muted small">${esc(r.errors.join("; "))}</span>` : "");
    await loadJobs();
  } catch (err) {
    $("#jobsBox").textContent = "Ошибка: " + err.message;
  } finally {
    e.target.disabled = false;
    e.target.textContent = old;
  }
};

$("#importJobs").onclick = async (e) => {
  e.target.disabled = true;
  try {
    const r = await api("/api/jobs/import", { method: "POST", body: {} });
    $("#jobsBox").textContent = `В очередь добавлено лидов: ${r.added} из ${r.orders} заказов.`;
    await load();
  } finally {
    e.target.disabled = false;
  }
};

async function doSearch() {
  const q = $("#q").value.trim();
  if (!q) return ($("#searchMsg").textContent = "Укажите нишу или услугу");
  const sources = [...document.querySelectorAll('input[name="src"]:checked')].map((i) => i.value);
  $("#searchMsg").textContent = "Ищу…";
  $("#searchBtn").disabled = true;
  try {
    const parts = [];
    if (sources.includes("egrul") || sources.includes("yandex") || sources.includes("ymaps") || sources.includes("osm") || sources.includes("twogis")) {
      const r = await api("/api/discover", {
        method: "POST",
        body: { query: q, city: $("#city").value.trim(), sources: sources.filter((s) => s !== "avito") },
      });
      parts.push(`найдено ${r.found}, добавлено ${r.added}`);
      if (r.osmPending) parts.push(r.osmNote || "OpenStreetMap собирается в фоне");
      if (r.errors?.length) parts.push(r.errors.join("; "));
    }
    if (sources.includes("avito")) {
      const r = await api("/api/avito/queue", { method: "POST", body: {} });
      parts.push(`Авито: добавлено ${r.added}`);
    }
    $("#searchMsg").textContent = parts.join(" · ");
    await load();
  } catch (e) {
    $("#searchMsg").textContent = "Ошибка: " + e.message;
  } finally {
    $("#searchBtn").disabled = false;
  }
}

function renderSettings() {
  const p = state.profile;
  $("#sName").value = p.name || "";
  $("#sOffer").value = p.offer || "";
  $("#sPortfolio").value = p.portfolio || "";
  $("#sContact").value = p.contact || "";
  $("#sModel").value = p.aiModel || "";
  $("#sProvider").innerHTML = (state.providers || [])
    .map((pr) => `<option value="${pr.id}" ${pr.id === p.aiProvider ? "selected" : ""}>${esc(pr.label)}</option>`)
    .join("");
  $("#sProvider").innerHTML = (window.__providers || [])
    .map((pr) => `<option value="${pr.id}" ${pr.id === p.aiProvider ? "selected" : ""}>${esc(pr.label)}</option>`)
    .join("");
}

async function openSettings() {
  const data = await api("/api/state");
  window.__providers = data.providers || [];
  renderSettings();
  $("#settings").showModal();
}

$("#settingsBtn").onclick = openSettings;
$("#searchBtn").onclick = doSearch;
$("#csvBtn").onclick = () => {
  const city = $("#cityFilter") ? $("#cityFilter").value : "";
  const niche = $("#nicheFilter") ? $("#nicheFilter").value : "";
  const phone = $("#onlyPhone") && $("#onlyPhone").checked ? "1" : "";
  const hot = $("#onlyHot") && $("#onlyHot").checked ? "1" : "";
  const p = new URLSearchParams();
  if (city) p.set("city", city);
  if (niche) p.set("niche", niche);
  if (phone) p.set("phone", phone);
  if (hot) p.set("hot", hot);
  const qs = p.toString();
  window.open("/api/leads.csv" + (qs ? "?" + qs : ""), "_blank");
};
$("#hotCsvBtn").onclick = () => {
  const p = new URLSearchParams();
  p.set("hot", "1");
  p.set("phone", "1");
  window.open("/api/leads.csv?" + p.toString(), "_blank");
};
$("#landingsBtn").onclick = loadLandings;
$("#filter").oninput = renderQueue;
$("#onlyActive").onchange = renderQueue;
$("#onlyPhone").onchange = renderQueue;
if ($("#onlyHot")) $("#onlyHot").onchange = renderQueue;
$("#cityFilter").onchange = renderQueue;
$("#nicheFilter").onchange = renderQueue;
$("#refreshOrders").onclick = loadOrders;
if ($("#jobsRelevant")) $("#jobsRelevant").onchange = loadJobs;
if ($("#jobsSource")) $("#jobsSource").onchange = loadJobs;
$("#importAvito").onclick = async () => {
  const r = await api("/api/avito/queue", { method: "POST", body: {} });
  $("#ordersBox").textContent = `Добавлено в очередь: ${r.added}`;
  await load();
};
$("#prepareBtn").onclick = async (e) => {
  e.target.disabled = true;
  e.target.textContent = "Готовлю…";
  try {
    const r = await api("/api/prepare", { method: "POST", body: { limit: 10 } });
    e.target.textContent = `Готово: ${r.prepared}`;
    await load();
  } finally {
    setTimeout(() => {
      e.target.disabled = false;
      e.target.textContent = "Подготовить до 10";
    }, 1500);
  }
};

$("#settings").addEventListener("close", async () => {
  const res = $("#settings").returnValue;
  if (res === "save" || res === "test") {
    const body = {
      name: $("#sName").value,
      offer: $("#sOffer").value,
      portfolio: $("#sPortfolio").value,
      contact: $("#sContact").value,
      aiProvider: $("#sProvider").value,
      aiModel: $("#sModel").value,
    };
    if ($("#sAiKey").value) body.aiKey = $("#sAiKey").value;
    if ($("#sYandexKey").value) body.yandexKey = $("#sYandexKey").value;
    if ($("#s2gisKey").value) body.twogisKey = $("#s2gisKey").value;
    await api("/api/profile", { method: "POST", body });
    $("#settingsMsg").textContent = res === "test" ? "Проверяю…" : "Сохранено";
    if (res === "test") {
      const r = await api("/api/ai/test", { method: "POST", body: {} });
      $("#settingsMsg").textContent = "ИИ отвечает: " + (r.answer || "ок");
    }
    await load();
  }
});

load();
loadOrders();
loadJobs();
loadLandings();
