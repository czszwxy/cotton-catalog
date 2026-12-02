// node --test scripts/
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseComposition, sameComposition, offlineChecks, ADAPTERS, fitsUncle } from './verify.mjs';

test('MEGASPORT: ціна, склад і наявність зі сторінки', () => {
  // розмітка скорочена з реальних сторінок megasport.ua (грудень 2026)
  const sizes = '<li data-item-value="XXL"><button type="button">XXL, EUR 54. Обхват грудей: 124-136 см</button></li>'
    + '<li data-item-value="XXXL"><button type="button">XXXL, EUR 58. ⚡️ Останній. Обхват грудей: 136-148 см</button></li>'
    + '<li data-item-value="M"><button type="button">M, не в наявності. Обхват грудей: 96-104 см</button></li>';
  const chars = '<li>Матеріали <span>:</span> <span>100% бавовна</span></li><li>Виробник <span>:</span> <span>В&#x27;єтнам</span></li>';
  const full = ADAPTERS['megasport.ua']('<div class="txLisI" data-test-id="product-price"><div data-has-discount="false"><svg viewBox="0 0 16 16"><path d="M1 2"></path></svg>'
    + '<span>1 990 грн</span><span><span data-visually-hidden="true"> — </span>повна ціна</span></div><div><span>1 791 грн </span><span>з клубною карткою</span></div></div>' + sizes + chars);
  assert.equal(full.price, 1990);
  assert.equal(full.composition, '100% бавовна');
  assert.deepEqual(full.inStock, ['XXL', 'XXXL']);
  const sale = ADAPTERS['megasport.ua']('<div class="txLisI" data-test-id="product-price"><div data-has-discount="true"><span>Попередня ціна</span><span>:</span> <span>840 грн</span> <span>-12%</span> '
    + '<span>Ціна</span><span>:</span> <span>739 грн</span><span>702 грн</span> — <span>з клубною карткою</span></div></div>' + sizes + chars);
  assert.equal(sale.price, 739);
});

test('розбір складу різними мовами', () => {
  assert.deepEqual(parseComposition('98% бавовна, 2% еластан'), { cotton: 98, elastane: 2 });
  assert.deepEqual(parseComposition('Material: 95% Baumwolle, 5% Elasthan'), { cotton: 95, elastane: 5 });
  assert.deepEqual(parseComposition('%94 PAMUK %6 ELASTAN'), { cotton: 94, elastane: 6 });
  assert.deepEqual(parseComposition('97 % бавовна, 3% еластан'), { cotton: 97, elastane: 3 });
  // Lacoste: береться основна тканина, комір ігнорується
  assert.deepEqual(parseComposition('Матеріал: верх - 94% бавовна, 6% еластан; комір - 95% бавовна, 5% поліестер'), { cotton: 94, elastane: 6 });
  assert.equal(parseComposition('бавовна з домішками'), null);
  // відсоток після назви (MEGASPORT, «Тризуб»)
  assert.deepEqual(parseComposition('бавовна 95%, еластан 5%'), { cotton: 95, elastane: 5 });
  assert.deepEqual(parseComposition('Бавовна 100 %'), { cotton: 100 });
  assert.deepEqual(parseComposition('5% вискоза, 95% хлопок'), { viscose: 5, cotton: 95 });
});

test('порівняння складу', () => {
  assert.ok(sameComposition(parseComposition('100% бавовна'), parseComposition('Material: 100% Baumwolle')));
  assert.ok(!sameComposition(parseComposition('100% бавовна'), parseComposition('97% бавовна, 3% еластан')));
});

const good = {
  id: 'x', title: 't', manufacturer: 'm', is_known_brand: false, category: 'shirts', cotton_group: 'cotton_70',
  composition: '97% бавовна, 3% еластан', cotton_percent: 97,
  composition_sources: [{ source: 'сторінка товару', url: 'u', text: '97 % бавовна, 3% еластан', counts: true }],
  composition_confirmed_by: 1, material_quality: 'q', country_of_origin: 'Україна', price_uah: 1999, old_price_uah: null,
  sizes_available: ['58'], big_size_labels: ['58'], color: 'c', image_url: 'i', product_url: 'u', store_name: 's',
  measurements: { kind: 'body', source: 'таблиця розмірів', url: 'u', sizes: { 58: { 'Обхват грудей': '128–136', 'Обхват талії': '108–114' } } },
  seller_type: 'manufacturer', checked_at: '2026-12-01',
};

test('узгоджений товар проходить без зауважень', () => assert.deepEqual(offlineChecks(good), []));

test('межа ціни: від 500; джинси до 3000, решта до 2000', () => {
  assert.ok(offlineChecks({ ...good, price_uah: 2001 }).some(s => s.includes('понад межу 2000')));
  assert.deepEqual(offlineChecks({ ...good, price_uah: 500 }), []);
  assert.ok(offlineChecks({ ...good, price_uah: 499 }).some(s => s.includes('нижча за 500')));
  assert.deepEqual(offlineChecks({ ...good, price_uah: 450, old_price_uah: 600 }), []); // знижка: рахуємо звичайну ціну
  assert.ok(offlineChecks({ ...good, manufacturer: 'Ager (Україна)' }).some(s => s.includes('Ager')));
  assert.ok(offlineChecks({ ...good, manufacturer: 'LC WAIKIKI' }).some(s => s.includes('не беремо'))); // мас-маркет мережа
  assert.ok(offlineChecks({ ...good, rating: { value: 3.5, count: 12 } }).some(s => s.includes('погані відгуки')));
  assert.deepEqual(offlineChecks({ ...good, rating: { value: 3, count: 2 } }), []); // 2 оцінки — ще не показник
  assert.ok(offlineChecks({ ...good, seller_type: 'marketplace' }).some(s => s.includes('невідомий бренд')));
  assert.deepEqual(offlineChecks({ ...good, seller_type: 'marketplace', is_known_brand: true }), []);
  assert.deepEqual(offlineChecks({ ...good, seller_type: 'marketplace', rating: { value: 4.8, count: 20 } }), []);
});

test('посадка за речами, що сидять добре: майка 65×2 / 75 см, штани 55×2, W42 L30', () => {
  const p = (kind, row, category = 'tshirts_polo') => ({ category, measurements: { kind, sizes: { X: row } } });
  assert.ok(fitsUncle(p('garment', { Ширина: '65', Довжина: '75' }), 'X')); // як його майка
  assert.ok(!fitsUncle(p('garment', { Ширина: '64', Довжина: '75' }), 'X')); // на 2 см вужча
  assert.ok(!fitsUncle(p('garment', { 'Обхват грудей': '130', 'Довжина виробу': '70' }), 'X')); // закоротка
  assert.ok(!fitsUncle(p('garment', { 'Ширина грудей': '132' }, 'shirts'), 'X')); // сорочка не тягнеться: треба 136
  assert.ok(fitsUncle(p('unclear', { 'Ширина грудей': '136' }, 'shirts'), 'X'));
  assert.ok(fitsUncle(p('body', { 'Обхват грудей': '126–130' }), 'X'));
  assert.ok(!fitsUncle(p('body', { 'Обхват під грудьми': '116–120' }), 'X'));
  assert.ok(!fitsUncle(p('garment', { Довжина: '80' }), 'X')); // без грудей посадку не перевірити
  assert.ok(fitsUncle(p('unclear', { 'Обхват талії': '107', 'Довжина внутрішнього шва': '76' }, 'jeans'), 'X')); // W42 L30
  assert.ok(!fitsUncle(p('unclear', { 'Обхват талії': '107', 'Довжина внутрішнього шва': '80' }, 'jeans'), 'X')); // GAP W42L32: лише L30
  assert.ok(!fitsUncle(p('unclear', { 'Обхват талії': '107', 'Довжина внутрішнього шва': '71' }, 'jeans'), 'X')); // закороткі
  assert.ok(!fitsUncle(p('unclear', { 'Обхват талії': '102' }, 'pants'), 'X'));
  // завеликі теж не беремо
  assert.ok(!fitsUncle(p('unclear', { 'Ширина грудей': '160' }, 'shirts'), 'X')); // 6XL
  assert.ok(!fitsUncle(p('garment', { 'Обхват грудей': '154–156' }), 'X')); // Fruit of the Loom 5XL
  assert.ok(!fitsUncle(p('unclear', { 'Обхват талії': '119' }, 'shorts'), 'X'));
  assert.ok(!fitsUncle(p('body', { 'Груди': '142' }), 'X')); // LC Waikiki 5XL за таблицею тіла
  assert.ok(fitsUncle(p('body', { 'Обхват грудей': '136–148' }), 'X')); // Nike XXXL: накриває 130–136
  assert.ok(!fitsUncle(p('unclear', { 'Обхват талії': '107', 'Довжина внутрішнього шва': '86' }, 'jeans'), 'X')); // L34 задовгі
  assert.ok(offlineChecks({ ...good, title: 'Оксфордська сорочка slim fit' }).some(s => s.includes('slim')));
  assert.ok(offlineChecks({ ...good, category: 'tshirts_polo', measurements: { ...good.measurements, sizes: { 58: { 'Обхват грудей': '136', 'Довжина рукава': '92' } } } }).some(s => s.includes('лонгслів')));
  assert.deepEqual(offlineChecks({ ...good, category: 'jeans', price_uah: 2999 }), []);
  assert.ok(offlineChecks({ ...good, category: 'jeans', price_uah: 3001 }).some(s => s.includes('понад межу 3000')));
});

test('заміри обовʼязкові й лише для великих розмірів', () => {
  assert.ok(offlineChecks({ ...good, measurements: undefined }).some(s => s.includes('measurements')));
  assert.ok(offlineChecks({ ...good, measurements: { ...good.measurements, kind: 'x' } }).some(s => s.includes('kind')));
  assert.ok(offlineChecks({ ...good, measurements: { ...good.measurements, sizes: { 58: {} } } }).some(s => s.includes('порожня')));
  assert.ok(offlineChecks({ ...good, measurements: { ...good.measurements, sizes: { L: { a: '1' } } } }).some(s => s.includes('розміру L')));
});

test('ловить неузгодженість', () => {
  assert.ok(offlineChecks({ ...good, cotton_group: 'cotton_100' }).some(s => s.includes('cotton_group')));
  assert.ok(offlineChecks({ ...good, composition: '90% бавовна, 3% еластан', cotton_percent: 90 }).some(s => s.includes('у сумі')));
  assert.ok(offlineChecks({ ...good, country_of_origin: 'невідомо' }).some(s => s.includes('невідомо')));
  assert.ok(offlineChecks({ ...good, country_of_origin: 'Китай' }).some(s => s.includes('Китай')));
  assert.ok(offlineChecks({ ...good, composition_confirmed_by: 2 }).some(s => s.includes('confirmed_by')));
});
