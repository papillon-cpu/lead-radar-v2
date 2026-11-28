#!/usr/bin/env node
/* 2GIS collector driver (browser side).
 *
 * One run = one city + one or more niches.
 * The 2GIS catalog API is not reachable from the sandbox or from the Lead Radar
 * container, so the collection runs inside a live 2gis.ru page in the browser
 * session: the page's own webpack signer (module 48442) signs /3.0/items
 * requests, and the resulting leads are POSTed to the Lead Radar import API.
 *
 * Usage:
 *   node collect_twogis.mjs --city "Казань" --slug kazan \
 *        --niches "стоматология,психолог" --pages 2 --page-size 50
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const LOG_DIR = '/workspace/logs';
const DEFAULT_IMPORT = 'https://lead-radar.spru.run/api/leads/import';

function arg(name, def = null) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  return { code: r.status, out: (r.stdout || ''), err: (r.stderr || '') };
}

/* The browser CLI prints the evaluation result as a Python repr. Convert it to JSON. */
function toJson(text) {
  const r = run('/home/sandbox/venv/bin/python', ['-c',
    'import ast,json,sys\ns=sys.stdin.read()\ni=s.rfind("result: ")\ns=s[i+8:] if i!=-1 else s[s.find("{"):]\nprint(json.dumps(ast.literal_eval(s.strip()),ensure_ascii=False))'
  ], { input: text });
  if (r.code !== 0) return null;
  try { return JSON.parse(r.out.trim().split('\n').pop()); } catch { return null; }
}

const city = arg('city');
const slug = arg('slug');
const niches = String(arg('niches', '')).split(',').map((s) => s.trim()).filter(Boolean);
const pages = parseInt(arg('pages', '2'), 10);
const pageSize = parseInt(arg('page-size', '50'), 10);
const importUrl = arg('import-url', DEFAULT_IMPORT);
const keepTab = !!arg('keep-tab', false);
const dry = !!arg('dry', false);

if (!city || !slug || !niches.length) {
  console.error('usage: node collect_twogis.mjs --city CITY --slug SLUG --niches "a,b" [--pages N] [--page-size N]');
  process.exit(2);
}

const script = readFileSync(resolve(HERE, 'inpage_collect.js'), 'utf8');

function parseTabs(out) {
  const tabs = [];
  for (const line of String(out).split('\n')) {
    const m = line.match(/(\*?)\s*([0-9A-Fa-f]{4})\s+(.*)$/);
    if (!m) continue;
    const u = line.match(/\((https?:\/\/[^)]*)\)/);
    tabs.push({ active: m[1] === '*', id: m[2], title: m[3], url: u ? u[1] : '' });
  }
  return tabs;
}

const cfg = {
  city, slug, niches, pages, pageSize,
  importUrl: dry ? '' : importUrl,
  useCityInQuery: true
};

mkdirSync(LOG_DIR, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const safeSlug = slug.replace(/[^a-z0-9_-]/gi, '_');
const logFile = resolve(LOG_DIR, `twogis-${safeSlug}-${stamp}.log`);

const logLines = [];
const log = (s) => { logLines.push(s); console.log(s); };

log(`# 2GIS collect ${city} (${slug}) niches=${niches.join('|')} pages=${pages} page_size=${pageSize} dry=${dry}`);

const searchUrl = `https://2gis.ru/${slug}/search/${encodeURIComponent(niches[0])}`;
const opened = run('browser', ['tab', 'open', searchUrl]);
logLines.push(opened.out.slice(0, 2000));
if (opened.code !== 0) {
  logLines.push(opened.err.slice(0, 2000));
  log('ERR: cannot open 2gis tab');
  writeFileSync(logFile, logLines.join('\n'));
  process.exit(1);
}

/* wait for the page to issue its own catalog request */
const waitRes = run('browser', ['wait', 'text', '2ГИС']);
logLines.push('[wait] ' + (waitRes.out || '').slice(0, 300));

/* make sure the eval runs in the freshly opened 2GIS tab */
const tabList = parseTabs(run('browser', ['tab', 'list']).out);
const target = tabList.filter((t) => t.url.indexOf('2gis.ru') !== -1).pop();
if (target) {
  run('browser', ['tab', 'switch', target.id]);
  logLines.push('[tab] switched to ' + target.id + ' ' + target.url);
}

const js = `window.__TW_CONFIG__ = ${JSON.stringify(cfg)};\n` + script;
let parsed = null;
let raw = '';
for (let attempt = 1; attempt <= 2; attempt++) {
  const ev = run('browser', ['eval', js]);
  raw = (ev.out || '') + (ev.err || '');
  logLines.push('--- eval raw (attempt ' + attempt + ') ---');
  logLines.push(raw.slice(-4000));
  parsed = toJson(raw);
  const errs = (parsed && parsed.niches ? parsed.niches : []).filter((n) => n.err).map((n) => n.err);
  if (parsed && (!errs.length || errs.every((e) => String(e).indexOf('Failed to fetch') === -1))) break;
  if (attempt === 1) {
    logLines.push('[retry] reload page and try again');
    run('browser', ['tab', 'switch', target ? target.id : '']);
    run('browser', ['open', searchUrl]);
    run('browser', ['wait', 'text', '2ГИС']);
  }
}
writeFileSync(logFile, logLines.join('\n'));

if (!parsed) {
  log('ERR: cannot parse eval result, see ' + logFile);
  process.exit(1);
}

if (!dry) {
  log(`import=${parsed.importStatus} leads=${parsed.leads} phone=${parsed.withPhone} site=${parsed.withSite}`);
} else {
  log(`dry-run leads=${parsed.leads} phone=${parsed.withPhone} site=${parsed.withSite}`);
}
for (const n of parsed.niches || []) log(`  niche=${n.niche} got=${n.got} kept=${n.kept} total=${n.total} err=${n.err || '-'}`);
if (parsed.sample) for (const s of parsed.sample) log(`  sample: ${s.n} | ${s.p || '-'} | ${s.s || '-'}`);

if (!keepTab) {
  const closed = run('browser', ['tab', 'close']);
  logLines.push('[close] ' + (closed.out || '').slice(0, 200));
  writeFileSync(logFile, logLines.join('\n'));
}

const outFile = resolve(HERE, '..', 'twogis-data', `result-${safeSlug}-${Date.now()}.json`);
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify(parsed, null, 2), 'utf8');
log('result: ' + outFile);
console.log(JSON.stringify({ city, slug, leads: parsed.leads, withPhone: parsed.withPhone, withSite: parsed.withSite, importStatus: parsed.importStatus }));
