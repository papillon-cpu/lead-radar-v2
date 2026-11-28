#!/usr/bin/env node
/* Проверка собранных лидов 2ГИС в живой базе Lead Radar + приватная выгрузка.
 * Usage: node verify_leads.mjs [--source 2ГИС] [--out /workspace/files/twogis-leads-2gis.json]
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

function arg(name, def = null) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}

const BASE = arg('base', 'https://lead-radar.spru.run');
const SOURCE = arg('source', '2ГИС');
const OUT = arg('out', '/workspace/files/twogis-leads-2gis.json');

const res = await fetch(BASE + '/api/state');
if (!res.ok) {
  console.error('state failed', res.status);
  process.exit(1);
}
const state = await res.json();
const leads = Array.isArray(state.leads) ? state.leads : [];
const mine = leads.filter((l) => String(l.source || '') === SOURCE);

const byCity = {};
const byNiche = {};
for (const l of mine) {
  const c = byCity[l.city] = byCity[l.city] || { leads: 0, phone: 0, site: 0 };
  c.leads++;
  if (l.phone) c.phone++;
  if (l.site) c.site++;
  const n = byNiche[l.niche] = byNiche[l.niche] || { leads: 0, phone: 0, site: 0 };
  n.leads++;
  if (l.phone) n.phone++;
  if (l.site) n.site++;
}

const summary = {
  source: SOURCE,
  totalLeads: leads.length,
  sourceLeads: mine.length,
  withPhone: mine.filter((l) => l.phone).length,
  withSite: mine.filter((l) => l.site).length,
  withTelegram: mine.filter((l) => l.telegram).length,
  cities: Object.keys(byCity).length,
  niches: Object.keys(byNiche).length,
  byCity,
  byNiche
};

mkdirSync(dirname(resolve(OUT)), { recursive: true });
writeFileSync(resolve(OUT), JSON.stringify({ summary, leads: mine }, null, 2), 'utf8');

console.log(JSON.stringify(summary, null, 2));
console.log('private export: ' + resolve(OUT));
