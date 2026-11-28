/* In-page collector 2GIS -> Lead Radar.
   Runs inside a 2gis.ru page context via `browser eval`.
   Config injected by collect_twogis.mjs as window.__TW_CONFIG__ before eval. */
(async () => {
  const CFG = window.__TW_CONFIG__ || {};
  const SECRET = 'baf4c54e9dae';
  const IMPORT_URL = CFG.importUrl || 'https://lead-radar.spru.run/api/leads/import';
  const FIELDS = [
    'items.ads', 'items.name', 'items.stop_factors', 'items.reviews', 'items.schedule',
    'items.schedule_special', 'items.context', 'items.name_ex', 'items.timezone_offset',
    'items.flags', 'items.floor_id', 'items.has_exchange', 'items.temporary_unavailable_atm_services',
    'items.friends', 'search_attributes', 'items.has_ads_model', 'items.adm_div',
    'items.contact_groups', 'items.point', 'items.address', 'items.links', 'items.org',
    'items.detailed_address'
  ].join(',');
  const TYPES = [
    'adm_div.city', 'adm_div.district', 'adm_div.district_area', 'adm_div.division',
    'adm_div.living_area', 'adm_div.place', 'adm_div.region', 'adm_div.settlement',
    'attraction', 'branch', 'building', 'crossroad', 'foreign_city', 'gate', 'parking',
    'road', 'route', 'station', 'street', 'coordinates', 'kilometer_road_sign'
  ].join(',');

  let req = null;
  try { window.webpackChunk.push([[Math.floor(Math.random() * 1e9)], {}, (r) => { req = r; }]); } catch (e) { /* ignore */ }
  if (!req) return { err: 'no_webpack_module' };
  let M = null;
  try { M = req(48442); } catch (e) { return { err: 'no_signer_module' }; }
  if (!M || typeof M.on !== 'function') return { err: 'signer_unavailable' };

  const cfg = window.__customcfg || {};
  const urls = performance.getEntriesByType('resource').map((e) => e.name)
    .filter((n) => n.indexOf('catalog.api.2gis.ru') !== -1);
  const clustered = urls.filter((n) => n.indexOf('/3.0/markers/clustered') !== -1);
  const base = {};
  if (clustered.length) {
    const u = new URL(clustered[clustered.length - 1]);
    for (const [k, v] of u.searchParams) if (k !== 'r') base[k] = v;
  }
  if (!base.key) {
    base.key = 'c7f1a769-c8a5-4636-b14d-d8c987808a12';
    base.locale = 'ru_RU';
    base.type = TYPES;
    base.search_device_type = 'desktop';
    base.shv = '2026-11-27-20';
  }
  if (!base['stat[sid]'] && cfg.sessionId) base['stat[sid]'] = cfg.sessionId;
  if (!base['stat[user]'] && cfg.userId) base['stat[user]'] = cfg.userId;
  if (!base.search_user_hash && cfg.searchUserHash) base.search_user_hash = cfg.searchUserHash;
  base.fields = FIELDS;

  const call = async (params) => {
    const r = M.on('/3.0/items', params, SECRET);
    const u = new URL('https://catalog.api.2gis.ru/3.0/items');
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
    u.searchParams.set('r', String(r));
    let resp = null, lastErr = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        resp = await fetch(u.toString(), { credentials: 'omit' });
        break;
      } catch (e) {
        lastErr = e;
        await new Promise((res2) => setTimeout(res2, 1200));
      }
    }
    if (!resp) throw lastErr || new Error('fetch_failed');
    const j = await resp.json().catch(() => null);
    return { http: resp.status, meta: (j && j.meta) || null, items: (j && j.result && j.result.items) || [], total: (j && j.result && j.result.total) || 0 };
  };

  const mapItem = (it, niche, cityName, slug) => {
    const cg = {};
    for (const g of (it.contact_groups || [])) {
      for (const c of (g.contacts || [])) {
        const t = c.type || 'other';
        (cg[t] = cg[t] || []).push(c);
      }
    }
    const first = (t) => (cg[t] && cg[t][0]) || null;
    const phoneC = first('phone');
    const siteC = first('website');
    const tgC = first('telegram');
    const emailC = first('email');
    const phone = phoneC ? (phoneC.value || phoneC.text || '') : '';
    let site = siteC ? (siteC.url || siteC.value || siteC.text || '') : '';
    if (!site) {
      const rawLinks = it.links;
      const arr = Array.isArray(rawLinks) ? rawLinks
        : (rawLinks && typeof rawLinks === 'object' ? Object.keys(rawLinks).map((k) => {
          const v = rawLinks[k];
          return (v && typeof v === 'object') ? Object.assign({ type: k }, v) : { type: k, url: String(v || '') };
        }) : []);
      const lk = arr.find((l) => l && (l.type === 'website' || l.type === 'site'));
      if (lk) site = lk.url || lk.href || '';
    }
    const alias = (it.adm_div && it.adm_div.city_alias) || slug;
    let city = (it.adm_div && it.adm_div.city) || cityName;
    if (!city || city.indexOf('\uFFFD') !== -1) city = cityName;
    const firmId = String(it.id || '').split('_')[0];
    let cleanSite = site;
    if (cleanSite) {
      try {
        const su = new URL(cleanSite);
        for (const k of Array.from(su.searchParams.keys())) if (k.indexOf('utm_') === 0) su.searchParams.delete(k);
        cleanSite = su.toString().replace(/\?$/, '');
      } catch (e) { /* keep as is */ }
    }
    const address = it.address_name || (it.address && (it.address.name || it.address.address_name)) || '';
    const notesBits = [];
    if (address) notesBits.push(address);
    const extra = [];
    for (const k of ['email', 'vkontakte', 'whatsapp', 'telegram']) {
      const c = first(k);
      if (c) extra.push(k + ': ' + (c.value || c.text || c.url || ''));
    }
    if (extra.length) notesBits.push(extra.join('; '));
    return {
      name: it.name || '',
      niche: niche,
      city: city,
      source: '2ГИС',
      service: niche,
      url: 'https://2gis.ru/' + alias + '/firm/' + firmId,
      phone: String(phone || '').replace(/[^\d+]/g, '') === String(phone || '').replace(/[^\d+]/g, '') ? (phone || '') : (phone || ''),
      site: cleanSite || '',
      telegram: tgC ? (tgC.value || tgC.text || '') : '',
      notes: notesBits.join(' | ')
    };
  };

  const niches = CFG.niches || [];
  const cityName = CFG.city || '';
  const slug = CFG.slug || '';
  const pages = CFG.pages || 2;
  const pageSize = CFG.pageSize || 50;
  const qWithCity = CFG.useCityInQuery === false ? null : (cityName ? ' ' + cityName : '');

  const seen = new Set();
  const leads = [];
  const perNiche = [];
  for (const niche of niches) {
    let got = 0, kept = 0, err = null, total = 0;
    for (let p = 1; p <= pages; p++) {
      const params = Object.assign({}, base);
      params.q = niche + (qWithCity || '');
      params.page = p;
      params.page_size = pageSize;
      let res = null;
      try { res = await call(params); } catch (e) { err = String(e); break; }
      if (res.meta && res.meta.code && res.meta.code !== 200) {
        err = 'meta ' + res.meta.code + ' ' + ((res.meta.error && res.meta.error.message) || '');
        break;
      }
      total = res.total;
      if (!res.items.length) break;
      got += res.items.length;
      for (const it of res.items) {
        const lead = mapItem(it, niche, cityName, slug);
        if (!lead.name) continue;
        if (cityName && lead.city && lead.city.toLowerCase() !== cityName.toLowerCase()) continue;
        const key = (lead.phone || '') + '|' + lead.name.toLowerCase() + '|' + (lead.city || '').toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        leads.push(lead);
        kept++;
      }
    }
    perNiche.push({ niche: niche, got: got, kept: kept, total: total, err: err });
  }

  let posted = 0, importStatus = null;
  if (leads.length) {
    try {
      const resp = await fetch(IMPORT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: leads, niche: niches[0] || '', city: cityName })
      });
      importStatus = resp.status;
      const txt = await resp.text().catch(() => '');
      posted = leads.length;
      return {
        ok: true, city: cityName, slug: slug, niches: perNiche,
        leads: leads.length, withPhone: leads.filter((l) => l.phone).length,
        withSite: leads.filter((l) => l.site).length,
        importStatus: importStatus, importBody: txt.slice(0, 200),
        sample: leads.slice(0, 3).map((l) => ({ n: l.name, p: l.phone, s: l.site, c: l.city, u: l.url }))
      };
    } catch (e) {
      return { ok: false, err: 'import:' + String(e), city: cityName, niches: perNiche, leads: leads.length };
    }
  }
  return { ok: true, city: cityName, slug: slug, niches: perNiche, leads: 0, importStatus: null };
})()
