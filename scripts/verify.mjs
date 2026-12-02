#!/usr/bin/env node
// Повторна перевірка бази: node scripts/verify.mjs
// Нічого не змінює в products.json — лише друкує звіт і пише data/verify-report.md.
// Потрібен Node 18+ (вбудований fetch), залежностей немає.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'cotton-catalog-verify/1.0 (personal catalog check)';
// Верхня межа ціни: джинси до 3000 грн, усе інше до 2000 (нижньої межі немає)
export const maxPrice = category => (category === 'jeans' ? 3000 : 2000);
// Нижня межа (звичайна ціна, знижка не рахується): дешевші речі — неякісні; нічого з Китаю; Ager — поганий виробник
export const MIN_PRICE = 500;
export const BANNED_COUNTRIES = ['Китай'];
// Ager — поганий виробник; LC Waikiki і подібні дешеві мас-маркет мережі — погана якість (рішення власника каталогу)
export const BANNED_BRANDS = ['Ager', 'LC Waikiki', 'Diverse', 'DeFacto', 'Koton', "Colin's", 'Sinsay', 'C&A'];

// Заміри речей, які дядькові добре сидять: майка — півобхват грудей 65 см (обхват 130), довжина 75;
// штани — півобхват талії 55 см (обхват 110), W42 L30 (талія 107 см, внутрішній шов 76 см).
// Сорочці (тканина не тягнеться, як трикотаж) даємо +6 см у грудях. Верхня межа — щоб річ не була на кілька розмірів більшою.
// Діапазони [від, до] для замірів самої речі; таблиця обхватів тіла має «накривати» тіло (body*: діапазон розміру перетинається з цим).
export const UNCLE = {
  chestKnit: [130, 146], chestShirt: [136, 152], lengthTop: [72, 86], waist: [106, 116], inseam: [74, 79], // лише L30 (76 см), без підшивання
  chestBody: [130, 136], waistBody: [106, 112],
};
const range = v => { const m = String(v).replace(/,/g, '.').match(/(\d+(?:\.\d+)?)(?:\s*[–-]\s*(\d+(?:\.\d+)?))?/); return m ? [+m[1], +(m[2] || m[1])] : null; };
const within = (r, [lo, hi]) => r[1] >= lo && r[1] <= hi; // верхня межа заміру речі в діапазоні
const covers = (r, [lo, hi]) => r[1] >= lo && r[0] <= hi; // розмір з таблиці тіла перетинається з тілом дядька
// Чи підійде дядькові розмір size; півширину (<100 см) подвоюємо до обхвату
export function fitsUncle(p, size) {
  const row = p.measurements?.sizes?.[size] || {};
  const body = p.measurements?.kind === 'body';
  let chest = null, waist = null, length = null, inseam = null;
  for (const [k, v] of Object.entries(row)) {
    let r = range(v);
    if (!r) continue;
    if (/ширина|напівобхват/i.test(k) && r[1] < 100 && !/спини|плечей|рукава/i.test(k)) r = r.map(x => x * 2);
    if (/груд|^ширина$|ширина футболки|по проймі/i.test(k)) chest = r;
    else if (/тал|живот/i.test(k)) waist = r;
    else if (/внутр/i.test(k)) inseam = r;
    else if (/^довжина$|довжина (виробу|по спин|спин|футболки)|загальна довжина/i.test(k)) length = r;
  }
  if (['pants', 'jeans', 'shorts'].includes(p.category)) {
    if (!waist) return false; // без талії посадку не перевірити
    return (body ? covers(waist, UNCLE.waistBody) : within(waist, UNCLE.waist))
      && (p.category === 'shorts' || body || !inseam || within(inseam, UNCLE.inseam));
  }
  if (!chest) return false; // без грудей посадку не перевірити
  const ok = body ? covers(chest, UNCLE.chestBody) : within(chest, p.category === 'shirts' ? UNCLE.chestShirt : UNCLE.chestKnit);
  return ok && (body || !length || within(length, UNCLE.lengthTop));
}
// Лонгслів — не футболка: у назві магазин це не завжди пише, але видно з довжини рукава
const longSleeve = p => p.category === 'tshirts_polo' && Object.values(p.measurements?.sizes || {}).some(m => parseFloat(String(m['Довжина рукава'] || '').replace(',', '.')) > 70);
const KINDS = ['garment', 'body', 'unclear'];
const REQUIRED = ['id', 'title', 'manufacturer', 'category', 'cotton_group', 'composition', 'cotton_percent',
  'composition_sources', 'composition_confirmed_by', 'material_quality', 'country_of_origin', 'price_uah',
  'sizes_available', 'big_size_labels', 'measurements', 'color', 'image_url', 'product_url', 'store_name', 'seller_type', 'checked_at'];

// ---------- склад: розбір і порівняння ----------
const FIBERS = [
  ['cotton', /бавовн|baumwolle|cotton|pamuk|хлопок/i],
  ['elastane', /еластан|эластан|elasthan|elastan|elastane|spandex|лайкр/i],
  ['polyester', /поліестер|polyester|полиэстер/i],
  ['linen', /льон|leinen|linen|lino/i],
  ['viscose', /віскоз|вискоз|viskose|viscose/i],
  ['polyamide', /поліамід|polyamid|nylon|нейлон/i],
  ['lyocell', /ліоцел|lyocell|tencel/i],
  ['wool', /вовн|wolle|wool/i],
];
const fiberOf = s => (FIBERS.find(([, re]) => re.test(s)) || [s.trim().toLowerCase()])[0];

// "верх - 94% бавовна, 6% еластан; комір - ..." -> {cotton:94, elastane:6}; береться перша (основна) група
export function parseComposition(text) {
  if (!text) return null;
  let t = String(text).replace(/\s+/g, ' ');
  const main = t.split(/;|комір|rib|bündchen/i)[0];
  const out = {};
  for (const m of main.matchAll(/(\d{1,3}(?:[.,]\d+)?)\s*%\s*([^\d,;%]+)|%\s*(\d{1,3})\s*([^\d%]+)/g)) {
    const pct = parseFloat((m[1] || m[3]).replace(',', '.'));
    const f = fiberOf(m[2] || m[4] || '');
    out[f] = (out[f] || 0) + pct;
  }
  // зворотний порядок: «бавовна 95%, еластан 5%», «Бавовна - 100%»
  if (!Object.keys(out).length) for (const m of main.matchAll(/([A-Za-zА-ЯІЇЄҐа-яіїєґ'’]{3,})\s*[-–:]?\s*(\d{1,3}(?:[.,]\d+)?)\s*%/g)) {
    const f = fiberOf(m[1]);
    out[f] = (out[f] || 0) + parseFloat(m[2].replace(',', '.'));
  }
  return Object.keys(out).length ? out : null;
}
export const sameComposition = (a, b) => {
  if (!a || !b) return false;
  const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
  return ka.join() === kb.join() && ka.every(k => Math.abs(a[k] - b[k]) < 0.01);
};
export const sum = c => Object.values(c || {}).reduce((s, v) => s + v, 0);

// ---------- перевірки без мережі ----------
export function offlineChecks(p) {
  const issues = [];
  for (const f of REQUIRED) {
    const v = p[f];
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) issues.push(`порожнє поле ${f}`);
  }
  if (/невідом|unknown/i.test(JSON.stringify(p))) issues.push('десь стоїть «невідомо»');
  const c = parseComposition(p.composition);
  if (!c) issues.push('склад не розібрано');
  else {
    if (Math.abs(sum(c) - 100) > 0.01) issues.push(`склад у сумі ${sum(c)}%, а не 100%`);
    if ((c.cotton || 0) !== p.cotton_percent) issues.push(`cotton_percent ${p.cotton_percent} ≠ ${c.cotton || 0} у складі`);
  }
  const want = p.cotton_percent === 100 ? 'cotton_100' : p.cotton_percent >= 70 ? 'cotton_70' : 'менше 70%';
  if (p.cotton_group !== want) issues.push(`cotton_group ${p.cotton_group}, а за відсотком має бути ${want}`);
  if (!(p.price_uah <= maxPrice(p.category))) issues.push(`ціна ${p.price_uah} понад межу ${maxPrice(p.category)} грн`);
  if (!((p.old_price_uah || p.price_uah) >= MIN_PRICE)) issues.push(`ціна ${p.price_uah} нижча за ${MIN_PRICE} грн`);
  if (BANNED_COUNTRIES.includes(p.country_of_origin)) issues.push(`країна виробництва ${p.country_of_origin} — такі не беремо`);
  if (BANNED_BRANDS.some(b => (p.manufacturer || '').toLowerCase().startsWith(b.toLowerCase()))) issues.push(`виробник ${p.manufacturer} — такі не беремо`);
  if (p.rating?.count >= 3 && p.rating.value < 4) issues.push(`погані відгуки: ${p.rating.value} з 5 (${p.rating.count})`);
  // перевірені бренди: невідомий бренд від продавця-ФОП беремо лише з добрими відгуками
  if (p.seller_type === 'marketplace' && !p.is_known_brand && !(p.rating?.count >= 3 && p.rating.value >= 4.5)) issues.push('невідомий бренд від продавця-ФОП без добрих відгуків');
  const m = p.measurements;
  if (m) {
    const sizes = Object.entries(m.sizes || {});
    if (!KINDS.includes(m.kind)) issues.push(`measurements.kind «${m.kind}» — має бути ${KINDS.join(' / ')}`);
    if (!m.url || !m.source) issues.push('у замірів не вказано джерело');
    if (!sizes.length || sizes.some(([, row]) => !Object.keys(row).length)) issues.push('у замірах порожня таблиця');
    for (const [s] of sizes) if (!(p.big_size_labels || []).includes(s)) issues.push(`заміри для розміру ${s}, якого немає серед великих`);
    for (const [s] of sizes) if (!fitsUncle(p, s)) issues.push(`розмір ${s} за замірами не підійде дядькові`);
    if (longSleeve(p)) issues.push('це лонгслів (рукав понад 70 см), а не футболка');
    // приталений крій звужується до талії, а заміру талії в магазинів зазвичай немає
    if (/slim|сл[іи]м|притален/i.test(p.title)) issues.push('приталений крій (slim fit) — тісно в животі');
  }
  const n = (p.composition_sources || []).filter(s => s.counts).length;
  if (n !== p.composition_confirmed_by) issues.push(`composition_confirmed_by ${p.composition_confirmed_by}, а зарахованих джерел ${n}`);
  return issues;
}

// ---------- адаптери магазинів: що зараз на сторінці ----------
const decode = s => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"');
const plain = h => decode(h.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
const LACOSTE_SIZE = { T2: 'XS', T3: 'S', T4: 'M', T5: 'L', T6: 'XL', T7: 'XXL', T8: '3XL', T9: '4XL', T10: '5XL' };

export const ADAPTERS = {
  'www.lacoste.ua'(html) {
    const h = html.replace(/\\"/g, '"');
    const price = +(html.match(/"@type":"Offer"[^}]*?"price":"([\d.]+)"/)?.[1] || NaN);
    const composition = plain(html.match(/Матеріал:[^<]*/)?.[0] || '') || null;
    const i = h.indexOf('"attribute_key":"integration_beden"');
    const inStock = [];
    if (i > 0) for (const m of h.slice(i, i + 300000).matchAll(/"in_stock":(true|false),"order":"[^"]*","label":"(T\d+)"/g))
      if (m[1] === 'true' && !inStock.includes(LACOSTE_SIZE[m[2]])) inStock.push(LACOSTE_SIZE[m[2]]);
    return { price, composition, inStock };
  },
  'arber.ua'(html) {
    const p = JSON.parse(html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1] || '{}')?.props?.pageProps?.product;
    if (!p) return {};
    return {
      price: p.price?.value,
      composition: (p.materials || []).map(m => m.title).join('; ') || null,
      inStock: (p.skus || []).filter(s => s.is_sale > 0).map(s => s.title.split('/').slice(0, -1).join('/') || s.title),
    };
  },
  'megasport.ua'(html) {
    const i = html.indexOf('data-test-id="product-price"');
    const t = i < 0 ? '' : plain(html.slice(html.indexOf('>', i) + 1, i + 4000)); // «Попередня ціна: 840 грн -12% Ціна: 739 грн» або «1 990 грн — повна ціна»
    const price = +((t.match(/Ціна\s*:\s*([\d\s]+)грн/) || t.match(/^\s*([\d\s]+)грн/) || [])[1] || '').replace(/\s/g, '') || NaN;
    const composition = plain(html).match(/Матеріали\s*:\s*(.+?)\s+Виробник\s*:/)?.[1] || null;
    const inStock = [...html.matchAll(/<li data-item-value="([^"]+)">([\s\S]*?)<\/li>/g)].filter(m => !/не в наявності/i.test(plain(m[2]))).map(m => decode(m[1]));
    return { price, composition, inStock };
  },
  'www.marc-o-polo.com'(html) {
    const t = plain(html);
    const m = t.match(/Materialzusammensetzung\s*(Material:\s*.+?)\s+(?:Weitere Materialinformationen|Pflegehinweise)/);
    return { composition: m ? m[1].trim() : null };
  },
};

// Rozetka: сторінка закрита від скриптів, але відкритий JSON-API товару доступний; кожна картка — один розмір
async function rozetka(url) {
  const id = url.match(/\/p(\d+)\//)?.[1];
  const api = what => `https://product-api.rozetka.com.ua/v4/goods/${what}?front-type=xl&country=UA&lang=ua&goodsId=${id}`;
  const get = async what => (await fetch(api(what), { headers: { 'user-agent': UA } })).json();
  const main = (await get('get-main')).data;
  const opts = {};
  for (const g of (await get('get-characteristic')).data || []) for (const o of g.options || []) opts[o.title] = (o.values || []).map(v => v.title).join(', ');
  return {
    price: main.price,
    composition: opts['Склад'] || null,
    // seller_id 5 — «Продавець: Rozetka» (merchant_id 1 або 109), 128603 — RozetkaEU (ROZETKA EU Sp. z o.o.)
    inStock: main.sell_status === 'available' && [5, 128603].includes(main.seller_id) ? [opts['Розмір'] || opts['Розмір виробника']].filter(Boolean) : [],
  };
}

const BLOCKED = /cf-chl|challenge-platform|challenge_passed|Just a moment/i;
async function load(url) {
  const host = new URL(url).hostname;
  if (host === 'largemoda.com.ua') { // WooCommerce: відкритий Store API магазину
    try {
      const slug = new URL(url).pathname.split('/').filter(Boolean).pop();
      const [p] = await (await fetch(`https://largemoda.com.ua/wp-json/wc/store/v1/products?slug=${slug}`, { headers: { 'user-agent': UA } })).json();
      if (!p) return { host, error: 'товар зник' };
      const sizes = (p.attributes.find(a => a.name === 'Брендовий розмір')?.terms || []).map(t => t.name);
      return { host, status: 200, data: { price: +p.prices.price, composition: plain(p.short_description) || null, inStock: p.is_in_stock ? sizes : [] } };
    } catch (e) { return { host, error: e.message }; }
  }
  if (host === 'rozetka.com.ua') {
    try { return { host, status: 200, data: await rozetka(url) }; } catch (e) { return { host, error: e.message }; }
  }
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html', 'accept-language': 'uk-UA,uk;q=0.9' }, redirect: 'follow' });
    const html = await r.text();
    if (BLOCKED.test(html) && (r.status === 403 || r.status === 503 || html.length < 20000)) return { host, blocked: true, status: r.status };
    if (!r.ok) return { host, status: r.status, error: `HTTP ${r.status}` };
    return { host, status: r.status, html, data: ADAPTERS[host]?.(html) || null };
  } catch (e) { return { host, error: e.message }; }
}

// ---------- головний прохід ----------
async function verify(p) {
  const res = { id: p.id, title: p.title, url: p.product_url, ok: [], changed: [], broken: [], manual: [] };
  for (const i of offlineChecks(p)) res.broken.push(i);

  const page = await load(p.product_url);
  if (page.blocked) res.manual.push(`${page.host} не пускає скрипти (захист від ботів, HTTP ${page.status}) — відкрий посилання й перевір ціну, розміри та склад очима`);
  else if (page.error) res.broken.push(`сторінка недоступна: ${page.error}`);
  else if (!page.data) res.manual.push(`для ${page.host} немає автоматичного розбору — перевір вручну`);
  else {
    const d = page.data;
    res.ok.push('сторінка відкривається');
    if (Number.isFinite(d.price)) {
      if (d.price !== p.price_uah) res.changed.push(`ціна ${p.price_uah} → ${d.price}`);
      if (d.price > maxPrice(p.category)) res.changed.push(`ціна ${d.price} вища за межу ${maxPrice(p.category)} грн`);
      else if (d.price < MIN_PRICE && !(p.old_price_uah >= MIN_PRICE)) res.changed.push(`ціна ${d.price} нижча за ${MIN_PRICE} грн`);
      else res.ok.push(`ціна ${d.price}`);
    } else res.manual.push('ціну не вдалося прочитати');
    if (d.inStock) {
      const big = p.big_size_labels.filter(s => d.inStock.includes(s));
      if (big.length) res.ok.push(`є ${big.join(', ')}`);
      else res.changed.push(`великих розмірів (${p.big_size_labels.join(', ')}) більше немає в наявності`);
    } else res.manual.push('наявність розмірів не читається автоматично');
    if (d.composition !== undefined) {
      if (!d.composition) res.changed.push('склад зник зі сторінки');
      else if (!sameComposition(parseComposition(d.composition), parseComposition(p.composition))) res.changed.push(`склад змінився: «${d.composition}»`);
      else res.ok.push('склад той самий');
    }
  }
  // джерела складу на інших сайтах (сайт виробника тощо)
  for (const s of p.composition_sources || []) {
    if (!s.counts || !s.url || s.url === p.product_url) continue; // незараховані джерела — лише для довідки
    const src = await load(s.url);
    if (src.blocked) { res.manual.push(`джерело складу ${src.host} не пускає скрипти`); continue; }
    if (src.error) { res.changed.push(`джерело складу недоступне (${src.host}: ${src.error})`); continue; }
    const comp = src.data?.composition;
    if (comp === undefined) continue; // для цього сайту немає розбору складу
    if (!comp) res.changed.push(`склад зник на ${src.host}`);
    else if (!sameComposition(parseComposition(comp), parseComposition(s.text))) res.changed.push(`склад на ${src.host} змінився: «${comp}»`);
    else res.ok.push(`склад на ${src.host} той самий`);
  }
  res.status = res.broken.length ? '❌' : res.changed.length ? '⚠️' : res.manual.length ? '🔍' : '✅';
  return res;
}

async function main() {
  const products = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/products.json'), 'utf8'));
  const results = [];
  for (const p of products) {
    const r = await verify(p);
    results.push(r);
    console.log(`${r.status} ${p.id}  ${p.title}`);
    if (r.status !== '✅') r.manual.push(...r.ok.filter(x => x.startsWith('склад на')).map(x => `✓ ${x}`));
    for (const x of [...r.broken, ...r.changed, ...r.manual]) console.log(`     · ${x}`);
    await new Promise(ok => setTimeout(ok, 400)); // не смикаємо сайти надто часто
  }
  const count = s => results.filter(r => r.status === s).length;
  const summary = `✅ ок: ${count('✅')} · ⚠️ змінилось: ${count('⚠️')} · ❌ зламалось: ${count('❌')} · 🔍 ручна перевірка: ${count('🔍')} · усього: ${results.length}`;
  console.log('\n' + summary);
  const md = [`# Звіт verify — ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, '', summary, '',
    '✅ — сторінка доступна, ціна в межах, 3XL/4XL є, склад збігається.  ',
    '⚠️ — щось змінилося (що саме — нижче).  ❌ — зламалось.  🔍 — сайт не пускає скрипти, треба відкрити посилання й глянути очима.', '',
    '| | id | товар | що не так |', '|---|---|---|---|',
    ...results.map(r => `| ${r.status} | ${r.id} | [${r.title}](${r.url}) | ${[...r.broken, ...r.changed, ...r.manual].join('<br>') || '—'} |`)].join('\n');
  fs.writeFileSync(path.join(ROOT, 'data/verify-report.md'), md + '\n');
  console.log('Звіт: data/verify-report.md');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
