// node --test scripts/
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseComposition, sameComposition, offlineChecks } from './verify.mjs';

test('розбір складу різними мовами', () => {
  assert.deepEqual(parseComposition('98% бавовна, 2% еластан'), { cotton: 98, elastane: 2 });
  assert.deepEqual(parseComposition('Material: 95% Baumwolle, 5% Elasthan'), { cotton: 95, elastane: 5 });
  assert.deepEqual(parseComposition('%94 PAMUK %6 ELASTAN'), { cotton: 94, elastane: 6 });
  assert.deepEqual(parseComposition('97 % бавовна, 3% еластан'), { cotton: 97, elastane: 3 });
  // Lacoste: береться основна тканина, комір ігнорується
  assert.deepEqual(parseComposition('Матеріал: верх - 94% бавовна, 6% еластан; комір - 95% бавовна, 5% поліестер'), { cotton: 94, elastane: 6 });
  assert.equal(parseComposition('бавовна з домішками'), null);
});

test('порівняння складу', () => {
  assert.ok(sameComposition(parseComposition('100% бавовна'), parseComposition('Material: 100% Baumwolle')));
  assert.ok(!sameComposition(parseComposition('100% бавовна'), parseComposition('97% бавовна, 3% еластан')));
});

const good = {
  id: 'x', title: 't', manufacturer: 'm', is_known_brand: false, category: 'shirts', cotton_group: 'cotton_70',
  composition: '97% бавовна, 3% еластан', cotton_percent: 97,
  composition_sources: [{ source: 'сторінка товару', url: 'u', text: '97 % бавовна, 3% еластан', counts: true }],
  composition_confirmed_by: 1, material_quality: 'q', country_of_origin: 'Україна', price_uah: 3499, old_price_uah: null,
  sizes_available: ['58'], big_size_labels: ['58'], color: 'c', image_url: 'i', product_url: 'u', store_name: 's',
  seller_type: 'manufacturer', checked_at: '2026-12-01',
};

test('узгоджений товар проходить без зауважень', () => assert.deepEqual(offlineChecks(good), []));

test('ловить неузгодженість', () => {
  assert.ok(offlineChecks({ ...good, cotton_group: 'cotton_100' }).some(s => s.includes('cotton_group')));
  assert.ok(offlineChecks({ ...good, composition: '90% бавовна, 3% еластан', cotton_percent: 90 }).some(s => s.includes('у сумі')));
  assert.ok(offlineChecks({ ...good, price_uah: 5600 }).some(s => s.includes('поза')));
  assert.ok(offlineChecks({ ...good, country_of_origin: 'невідомо' }).some(s => s.includes('невідомо')));
  assert.ok(offlineChecks({ ...good, composition_confirmed_by: 2 }).some(s => s.includes('confirmed_by')));
});
