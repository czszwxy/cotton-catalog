'use strict';
const tg = window.Telegram?.WebApp;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => n.toLocaleString('uk-UA').replace(/ /g, ' ') + ' грн';
const tgOk = v => !!tg?.isVersionAtLeast?.(v);
const haptic = kind => { try { kind === 'tap' ? tg?.HapticFeedback?.selectionChanged() : tg?.HapticFeedback?.impactOccurred('light'); } catch {} };

const CATS = [['all', 'Усі'], ['tshirts_polo', 'Футболки й поло'], ['shirts', 'Сорочки'], ['pants', 'Штани'], ['jeans', 'Джинси'], ['shorts', 'Шорти']];
const SORTS = [['cheap', 'Дешевші'], ['expensive', 'Дорожчі'], ['new', 'Нові']];
const BIG = ['2XL', '3XL', '4XL', '5XL', '6XL'];
const SELLER = { manufacturer: 'сам виробник', authorized_retailer: 'офіційний продавець', retailer: 'великий магазин; авторизацію бренду не підтверджено', marketplace: 'продавець на маркетплейсі; авторизацію бренду не підтверджено' };
const state = { cat: 'all', cotton: 'all', q: '', sizes: new Set(), makers: new Set(), pmin: null, pmax: null, sort: 'cheap' };
let products = [], stores = {}, favs = new Set();

// ---------- обране: CloudStorage Telegram, інакше localStorage ----------
const FAV_KEY = 'favs';
let cloudReady = true;      // false, поки хмара Telegram не відповіла
const early = new Map();    // натискання до відповіді хмари: id → обрано чи ні
function loadFavs() {
  try { favs = new Set(JSON.parse(localStorage.getItem(FAV_KEY) || '[]')); } catch { favs = new Set(); }
  if (!tgOk('6.9')) return;
  cloudReady = false;
  tg.CloudStorage.getItem(FAV_KEY, (err, v) => {
    if (!err && v) { try { favs = new Set(JSON.parse(v)); } catch {} }
    for (const [id, on] of early) on ? favs.add(id) : favs.delete(id); // ранні натискання поверх хмари
    early.clear(); cloudReady = true;
    saveFavs(); render();
  });
}
function saveFavs() {
  const v = JSON.stringify([...favs]);
  try { localStorage.setItem(FAV_KEY, v); } catch {}
  if (tgOk('6.9') && cloudReady) tg.CloudStorage.setItem(FAV_KEY, v); // не перезаписуємо хмару, яку ще не прочитали
}
function toggleFav(id) {
  favs.has(id) ? favs.delete(id) : favs.add(id);
  if (!cloudReady) early.set(id, favs.has(id));
  saveFavs(); haptic('impact'); render();
}

// ---------- фільтрація ----------
// українська клавіатура й iPhone ставлять ’ або ʼ, а в базі прямий ' — зводимо до одного
const norm = s => s.toLowerCase().replace(/[’ʼ‘`´]/g, "'");
function filtered(list) {
  const q = norm(state.q.trim());
  let r = list.filter(p =>
    (state.cat === 'all' || p.category === state.cat) &&
    (state.cotton === 'all' || p.cotton_group === state.cotton) &&
    (!q || norm(p.title + ' ' + p.manufacturer).includes(q)) &&
    (!state.sizes.size || p.size_tags.some(s => state.sizes.has(s))) &&
    (!state.makers.size || state.makers.has(p.manufacturer)) &&
    (state.pmin == null || p.price_uah >= state.pmin) &&
    (state.pmax == null || p.price_uah <= state.pmax));
  const by = { cheap: (a, b) => a.price_uah - b.price_uah, expensive: (a, b) => b.price_uah - a.price_uah, new: (a, b) => b.checked_at.localeCompare(a.checked_at) };
  return r.sort(by[state.sort]);
}
const activeFilters = () => state.sizes.size + state.makers.size + (state.pmin != null) + (state.pmax != null);

// ---------- розмітка ----------
const badge = p => p.cotton_group === 'cotton_100' ? '<span class="badge full">100% бавовна</span>' : '<span class="badge">70%+ бавовна</span>';
const priceHtml = p => `<div class="price-now">${money(p.price_uah)}${p.old_price_uah ? `<span class="price-old">${money(p.old_price_uah)}</span>` : ''}</div>`;
const heart = p => `<button class="heart${favs.has(p.id) ? ' on' : ''}" data-fav="${esc(p.id)}" aria-label="${favs.has(p.id) ? 'Прибрати з обраного' : 'Додати в обране'}" aria-pressed="${favs.has(p.id)}"><svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-9.2-8.6C1.4 8.7 3 5 6.6 5c2 0 3.4 1.2 4.1 2.4h2.6C14 6.2 15.4 5 17.4 5 21 5 22.6 8.7 21.2 11.4 19 15.6 12 20 12 20z"/></svg></button>`;
// LC Waikiki віддає фото лише без Referer: з адресою github.io їхній сервер відповідає 403
const img = (p, cls) => `<div class="${cls}"><img src="${esc(p.image_url)}" alt="${esc(p.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add('broken')"></div>`;

// «58» -> «58 (4XL)»: великі розміри й буквені теги в базі йдуть у тому самому порядку
function sizeLabel(p, size) {
  const i = p.big_size_labels.indexOf(size), tag = p.size_tags[i];
  return BIG.includes(size) || p.big_size_labels.length !== p.size_tags.length || !tag ? size : `${size} (${tag})`;
}

// головний замір для картки: обхват грудей (верх) або талії (низ) першого великого розміру
function keyMeasure(p) {
  const [size, row] = Object.entries(p.measurements?.sizes || {})[0] || [];
  if (!row) return '';
  const [k, v] = Object.entries(row).find(([k]) => /груд|тал/i.test(k)) || Object.entries(row)[0];
  return `<div class="mini-m">${esc(sizeLabel(p, size))}: ${esc(k.toLowerCase())} <b>${esc(v)} см</b></div>`;
}

function card(p) {
  const big = p.size_tags.join(', ');
  return `<a class="card" href="#/p/${encodeURIComponent(p.id)}">
    ${img(p, 'ph')}${heart(p)}
    <div class="body">
      <div class="maker">${esc(p.manufacturer.replace(/ \(.*\)$/, ''))}</div>
      <div class="name">${esc(p.title)}</div>
      ${badge(p)}
      <div class="sizes-mini">Є <b>${esc(big)}</b></div>
      ${keyMeasure(p)}
      ${priceHtml(p)}
    </div></a>`;
}

const KIND = { garment: 'Заміри самої речі', body: 'Обхвати тіла, на які розрахований розмір', unclear: 'Таблиця магазину (не сказано, заміри тіла чи речі)' };
function measures(p) {
  const m = p.measurements;
  if (!m) return '';
  const rows = Object.entries(m.sizes).map(([size, r]) => `<div class="msize">
      <div class="mlabel">Розмір ${esc(sizeLabel(p, size))}</div>
      ${Object.entries(r).map(([k, v]) => `<div class="mrow"><span>${esc(k)}</span><b>${esc(v)} см</b></div>`).join('')}
    </div>`).join('');
  return `<section class="measure" aria-label="Заміри розміру">
      <h3>Заміри</h3>
      <div class="mkind">${KIND[m.kind]}</div>
      ${rows}
      <div class="note">Джерело: ${esc(m.source)}</div>
    </section>`;
}

function productView(p) {
  const st = stores[p.store_name] || {};
  const n = p.composition_confirmed_by;
  const mark = n >= 2 ? `<span class="mark ok">✓ склад підтверджено (${n} джерела)</span>` : '<span class="mark one">склад зі слів продавця</span>';
  const sizes = p.sizes_available.map(s => `<span class="pill${p.big_size_labels.includes(s.split('/')[0]) || BIG.includes(s) ? ' big' : ''}">${esc(s)}</span>`).join('');
  const sources = p.composition_sources.map(s => `<div class="src">${s.counts ? '✓' : '·'} ${esc(s.source)}: «${esc(s.text)}»</div>`).join('');
  const date = new Date(p.checked_at).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' });
  return `${img(p, 'hero')}
    <div class="head">
      <div class="maker">${esc(p.manufacturer)}</div>
      <h2>${esc(p.title)}</h2>
      ${priceHtml(p)}
      <div style="margin-top:8px">${badge(p)}</div>
    </div>
    ${measures(p)}
    <dl class="specs">
      <div><dt>Виробник / бренд</dt><dd>${esc(p.manufacturer)}</dd></div>
      <div><dt>Країна виробництва</dt><dd>${esc(p.country_of_origin)}</dd></div>
      <div><dt>Склад</dt><dd>${esc(p.composition)}<br>${mark}${sources}</dd></div>
      <div><dt>Якість матеріалу</dt><dd>${esc(p.material_quality)}</dd></div>
      <div><dt>Розміри в наявності</dt><dd>${sizes}${p.size_note ? `<div class="note">${esc(p.size_note)}</div>` : ''}</dd></div>
      <div><dt>Колір</dt><dd>${esc(p.color)}</dd></div>
      <div><dt>Магазин</dt><dd>${esc(p.store_name)} — ${SELLER[p.seller_type] || ''}${p.seller_name ? `<div class="note">Продавець: ${esc(p.seller_name)}</div>` : ''}${st.legal_entity ? `<div class="note">${esc(st.legal_entity)}</div>` : ''}<div class="note">Перевірено ${esc(date)} · артикул ${esc(p.article)}</div></dd></div>
    </dl>
    <div class="go glass"><button class="btn-yellow" id="goShop">Перейти в магазин</button></div>`;
}

// ---------- рендер ----------
function render() {
  const route = location.hash.replace(/^#/, '') || '/';
  const pid = route.startsWith('/p/') ? decodeURIComponent(route.slice(3)) : null;
  const favMode = route === '/fav';
  const p = pid && products.find(x => x.id === pid);

  $('#favCount').hidden = !favs.size; $('#favCount').textContent = favs.size;
  $('#tabAll').classList.toggle('on', !favMode && !p);
  $('#tabFav').classList.toggle('on', favMode);

  if (p) {
    $('.top').hidden = true; $('main').hidden = true; $('#product').hidden = false;
    $('#product').innerHTML = productView(p);
    $('#goShop').onclick = () => { haptic('impact'); tg?.openLink ? tg.openLink(p.product_url) : window.open(p.product_url, '_blank', 'noopener'); };
    tg?.BackButton?.show();
    return;
  }
  tg?.BackButton?.hide();
  $('.top').hidden = false; $('main').hidden = false; $('#product').hidden = true;

  const base = favMode ? products.filter(x => favs.has(x.id)) : products;
  const list = filtered(base);
  $('#list').innerHTML = list.map(card).join('');
  $('#count').textContent = `${list.length} з ${base.length}`;
  $('#empty').hidden = list.length > 0;
  $('#empty p').textContent = favMode && !favs.size ? 'Тут з’являться речі, які ви позначите сердечком.' : 'За цими фільтрами нічого немає.';
  $('#reset').hidden = favMode && !favs.size;

  $('#cats').innerHTML = CATS.map(([v, l]) => `<button class="chip${state.cat === v ? ' on' : ''}" data-cat="${v}">${l}</button>`).join('');
  document.querySelectorAll('#cotton button').forEach(b => b.classList.toggle('on', b.dataset.v === state.cotton));
  const n = activeFilters(); $('#fbadge').hidden = !n; $('#fbadge').textContent = n;
}

function renderFilters() {
  const chips = (items, on, attr) => items.map(([v, l]) => `<button type="button" class="chip${on(v) ? ' on' : ''}" data-${attr}="${esc(v)}">${esc(l)}</button>`).join('');
  $('#fSize').innerHTML = chips(BIG.map(s => [s, s]), v => state.sizes.has(v), 'size');
  $('#fSort').innerHTML = chips(SORTS, v => state.sort === v, 'sort');
  const makers = [...new Set(products.map(p => p.manufacturer))].sort();
  $('#fMaker').innerHTML = chips(makers.map(m => [m, m.replace(/ \(.*\)$/, '')]), v => state.makers.has(v), 'maker');
  $('#pmin').value = state.pmin ?? ''; $('#pmax').value = state.pmax ?? '';
}

// ---------- події ----------
document.addEventListener('click', e => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.fav) { e.preventDefault(); return toggleFav(t.dataset.fav); }
  if (t.dataset.cat) { state.cat = t.dataset.cat; haptic('tap'); return render(); }
  if (t.closest('#cotton')) { state.cotton = t.dataset.v; haptic('tap'); return render(); }
  if (t.dataset.size) { state.sizes.has(t.dataset.size) ? state.sizes.delete(t.dataset.size) : state.sizes.add(t.dataset.size); haptic('tap'); return renderFilters(); }
  if (t.dataset.sort) { state.sort = t.dataset.sort; haptic('tap'); return renderFilters(); }
  if (t.dataset.maker) { state.makers.has(t.dataset.maker) ? state.makers.delete(t.dataset.maker) : state.makers.add(t.dataset.maker); haptic('tap'); return renderFilters(); }
});
document.addEventListener('click', e => { if (e.target.closest('a.card')) haptic('impact'); });
$('#q').addEventListener('input', e => { state.q = e.target.value; render(); });
$('#openFilters').onclick = () => { renderFilters(); document.body.dataset.sheet = 'open'; $('#filters').showModal(); };
const num = v => (v === '' ? null : Math.max(0, +v));
$('#pmin').oninput = e => { state.pmin = num(e.target.value); };
$('#pmax').oninput = e => { state.pmax = num(e.target.value); };
$('#fClear').onclick = e => { e.preventDefault(); Object.assign(state, { sizes: new Set(), makers: new Set(), pmin: null, pmax: null, sort: 'cheap' }); renderFilters(); };
$('#filters').addEventListener('close', () => { delete document.body.dataset.sheet; render(); });
$('#filters').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.close(); }); // тап по затемненню
$('#reset').onclick = () => { Object.assign(state, { cat: 'all', cotton: 'all', q: '', sizes: new Set(), makers: new Set(), pmin: null, pmax: null }); $('#q').value = ''; render(); };
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
// Шапка прилипає так, що над рядком пошуку лишається 10px; решта шапки ховається вгорі екрана.
const head = $('.top');
new ResizeObserver(() => { head.style.top = -($('#stick').offsetTop - 10) + 'px'; }).observe(head);
// Фокус клавіатурою чи читачем екрана на схованій частині шапки — показати її.
head.addEventListener('focusin', e => { if (e.target.getBoundingClientRect().top < 0) window.scrollTo(0, 0); });

// ---------- старт ----------
if (tg) {
  tg.ready(); tg.expand();
  const applyTheme = () => {
    const dark = tg.colorScheme === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    try { const bg = dark ? '#1c2629' : '#f7f4ee'; tg.setHeaderColor(bg); tg.setBackgroundColor(bg); tg.setBottomBarColor?.(bg); } catch {}
  };
  applyTheme();
  tg.onEvent?.('themeChanged', applyTheme);
  tg.BackButton?.onClick(() => (history.length > 1 ? history.back() : (location.hash = '#/')));
}
Promise.all([fetch('products.json').then(r => r.json()), fetch('stores.json').then(r => r.json())])
  .then(([p, s]) => { products = p; stores = Object.fromEntries(s.map(x => [x.name, x])); loadFavs(); render(); })
  .catch(() => { $('#list').innerHTML = ''; $('#empty').hidden = false; $('#empty p').textContent = 'Не вдалося завантажити каталог. Перевірте інтернет і відкрийте ще раз.'; $('#reset').hidden = true; });
