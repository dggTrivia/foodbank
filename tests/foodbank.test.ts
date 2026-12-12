import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRecipe, parseBatch } from '../src/imports.ts';
import { findVersion, shiftDate, sourceKey, totalTime, weekOf } from '../src/model.ts';
import { combineNeeds, limitingScale, metric, parseIngredient, scaledIngredient, servingScale } from '../src/quantities.ts';
import { stepAmounts, suggestedStepUses } from '../src/step-ingredients.ts';
import { prepCheck, prepDay } from '../src/prep-check.ts';
import { linkedRecipe, recipeLink } from '../src/recipe-link.ts';
import { shoppingAisles, shoppingText } from '../src/shopping-view.ts';
import { cookMatch, cookMatchSuggestions } from '../src/cook-match.ts';
import type { Entry } from '../src/model.ts';
import { approvedRecipeUrl, extractRecipe } from '../supabase/functions/import-recipe/extract.ts';

test('combine scaled versions and count each supply against the total once', () => {
  const soup = makeRecipe({ title: 'Soup', servings: 4, ingredients: ['2 onions', '1 cup stock', '2 cloves garlic'] });
  const salad = makeRecipe({ title: 'Salad', servings: 2, ingredients: ['1 onion', '2 tbsp stock', 'Parsley (optional)'] });
  const original = findVersion(soup);
  const extra = { ...original, id: 'extra', name: 'Extra garlic', ingredients: [...original.ingredients.slice(0, 2), parseIngredient('4 cloves garlic')] };
  soup.versions.push(extra);
  soup.preferred = extra.id;
  const needs = combineNeeds([
    { source: 'Soup · Extra garlic', version: findVersion(soup), scale: servingScale(extra, 6) },
    { source: 'Salad', version: findVersion(salad), scale: 1 },
  ]);
  const onion = needs.find(row => row.name === 'Onion')!;
  assert.equal(onion.measure?.amount, 4);
  assert.equal(onion.measure!.amount - 1, 3);
  assert.deepEqual(onion.sources, ['Soup · Extra garlic', 'Salad']);
  assert.equal(needs.find(row => row.name === 'Garlic')?.measure?.amount, 6);
  assert.equal(needs.filter(row => row.name === 'Stock').length, 1);
  assert.equal(needs.some(row => row.name.includes('Parsley')), false);
});

test('scale by the tightest measured ingredient, including repeated lines', () => {
  const recipe = makeRecipe({ title: 'Rice', servings: 4, ingredients: ['160 g rice', '80 g rice', '2 onions'] });
  const needs = combineNeeds([{ source: 'Rice', version: findVersion(recipe), scale: 1 }]);
  assert.deepEqual(limitingScale(needs, { 'rice|mass': 180, 'onion|count': 2 }), { scale: .75, ingredient: 'Rice' });
});

test('structured imports preserve original measurements and named cook step references', () => {
  const [recipe] = parseBatch(JSON.stringify({ recipes: [{ title: 'Cake', servings: '4 servings', prepTime: 'PT15M', cookTime: 'PT30M',
    ingredients: ['1½ cups all-purpose flour', '2 tbsp oil, divided'], tags: ['Baking', 'baking', 'Make ahead'],
    steps: [{ text: 'Mix half the oil in the bowl.', uses: [{ ingredient: 1, fraction: .5 }] }] }] }));
  const version = findVersion(recipe);
  assert.equal(totalTime(version), 45);
  assert.equal(version.ingredients[0].amount, 1.5);
  assert.equal(version.ingredients[1].note, 'divided');
  assert.equal(version.steps[0].uses?.[0].fraction, .5);
  assert.equal(version.ingredients[0].raw, '1½ cups all-purpose flour');
  assert.equal(metric(1.5, 'cup', 'all-purpose flour').amount, 180);
  assert.equal(metric(1, 'cup', 'unknown ingredient').unit, 'ml');
  assert.deepEqual(recipe.tags, ['Baking', 'Make ahead']);
});

test('unmeasured and incompatible amounts stay distinct', () => {
  const recipe = makeRecipe({ title: 'Bowl', ingredients: ['1 can tomatoes', '250 g tomatoes', '2–3 tomatoes'] });
  const needs = combineNeeds([{ source: recipe.title, version: findVersion(recipe), scale: 1 }]);
  assert.equal(needs.length, 3);
  assert.equal(parseIngredient('2–3 tomatoes').amount, null);
});

test('step amounts scale with portions and ingredient shares, and suggestions skip ambiguous links', () => {
  const version = findVersion(makeRecipe({ title: 'Rice bowl', servings: 2,
    ingredients: ['160 g rice', '4 tbsp sauce', '2 tbsp oil, divided', '1 carrot', '1 onion', '1 tsp sugar'],
    steps: ['Cook the rice.', 'Add half the sauce.', 'Heat the oil.', 'Add the carrot and onion.',
      'Garnish with onion.', 'Stir in 1/2 tsp sugar.'],
  }));
  assert.deepEqual(suggestedStepUses(version), [[{ ingredient: 0 }], [], [], [{ ingredient: 3 }], [], []]);
  version.steps[0].uses = [];
  assert.deepEqual(suggestedStepUses(version)[0], []);
  assert.equal(stepAmounts(version, [{ ingredient: 1, fraction: 0.5 }], 6, true)[0].quantity, '6 tbsp');
});

test('recipe view keeps spoons and existing metric units while converting US units', () => {
  assert.equal(scaledIngredient(parseIngredient('1 tablespoon olive oil'), 2, true).quantity, '2 tbsp');
  assert.equal(scaledIngredient(parseIngredient('2 tsp smoked paprika'), 0.5, true).quantity, '1 tsp');
  assert.equal(scaledIngredient(parseIngredient('2 dl water'), 1, true).quantity, '2 dl');
  assert.equal(scaledIngredient(parseIngredient('1 cup all-purpose flour'), 1, true).quantity, '≈ 120 g');
  assert.match(scaledIngredient(parseIngredient('1 fl oz water'), 1, true).quantity, / ml$/);
  assert.match(scaledIngredient(parseIngredient('1 lb potatoes'), 1, true).quantity, / g$/);
});

test('prep reminders keep source instructions and distinguish advance prep from cooking reminders', () => {
  const version = findVersion(makeRecipe({ title: 'Pasta', ingredients: ['80 g butter, softened'],
    steps: [
      'Let the sauce simmer for 2 hours. Keep leftovers in the fridge overnight.',
      'Marinate the chicken for at least 4 hours or overnight.',
      'Before draining, reserve 1/2 cup of pasta water.',
    ],
  }));
  assert.deepEqual(prepCheck(version), [
    { timing: 'Make ahead', text: 'Marinate the chicken for at least 4 hours or overnight.', reference: 'Step 2' },
    { timing: 'Get ready', text: 'butter, softened', reference: 'Ingredient' },
    { timing: 'During cooking', text: 'Before draining, reserve 1/2 cup of pasta water.', reference: 'Step 3' },
  ]);
  assert.equal(prepDay('Marinate overnight.', '2027-01-01'), '2026-12-31');
  assert.equal(prepDay('Prepare the filling 2 days ahead.', '2027-01-01'), '2026-12-30');
  assert.equal(prepDay('Marinate for 4 hours.', '2027-01-01'), undefined);
  assert.equal(prepDay('Marinate overnight.', ''), undefined);
});

test('recipe sources deduplicate common tracking URLs and dates use Monday weeks', () => {
  assert.equal(sourceKey('https://www.example.com/recipe/?utm_source=feed#method'), sourceKey('http://example.com/recipe'));
  assert.equal(sourceKey('javascript:alert(1)'), '');
  assert.equal(weekOf('2026-12-13'), '2026-12-07');
  assert.equal(shiftDate('2026-12-28', 7), '2027-01-04');
});

test('shopping aisles reuse catalogue names and copied lists skip checked items', () => {
  const rows: Entry<'item'>[] = [
    { name: 'Olive oil', quantity: '2 tbsp', checked: true },
    { name: 'Onions', quantity: '2', checked: false },
    { name: 'Paper party hats', quantity: '', checked: false },
  ].map((item, index) => ({ kind: 'item', id: String(index), revision: 1, data: { ...item, shopId: 'trip', sources: [] } }));
  assert.deepEqual(shoppingAisles(rows).map(([aisle]) => aisle), ['Produce', 'Seasonings & condiments', 'Household & other']);
  assert.equal(shoppingText('Weeknight shop', rows), 'Weeknight shop\n\nProduce\n- 2 Onions\n\nHousehold & other\n- Paper party hats');
});

test('recipe links keep the Pages path and decode the recipe and version IDs', () => {
  const id = '1d35bcdc-3e33-48bc-87ed-3da567950a46';
  const url = recipeLink('https://example.test/foodbank/#main', id, 'batch');
  assert.equal(new URL(url).pathname, '/foodbank/');
  assert.deepEqual(linkedRecipe(url), { id, version: 'batch' });
  assert.equal(linkedRecipe('https://example.test/foodbank/?recipe=wrong'), undefined);
});

test('cook finder uses staple levels, temporary checks, and distinct required ingredients', () => {
  const ingredients = ['1 onion', '2 onions', '5 g salt', '200 ml water', 'Parsley (optional)', '2 cloves garlic', '100 g rice']
    .map(parseIngredient);
  const staples = new Map([['salt', 'Medium'], ['garlic', 'Low']] as const);
  const initial = cookMatch(ingredients, staples, new Set());
  assert.equal(initial.required, 5);
  assert.deepEqual(initial.checks.map(({ key, low }) => [key, low]), [['onion', false], ['garlic', true], ['rice', false]]);
  const after = cookMatch(ingredients, staples, new Set(['garlic', 'onion']));
  assert.deepEqual(after.checks.map(item => item.key), ['rice']);
  assert.equal(cookMatchSuggestions([initial, after], 1)[0].name, 'rice');
});

test('hosted importer extracts JSON-LD without accepting arbitrary origins or ports', () => {
  const page = '<script type="application/ld+json">{"@graph":[{"@type":["Thing","Recipe"],"name":"Soup","recipeYield":"2 servings"}]}</script>';
  assert.deepEqual(extractRecipe(page), { name: 'Soup', recipeYield: '2 servings' });
  assert.equal(approvedRecipeUrl('https://www.allrecipes.com/recipe/1/').hostname, 'www.allrecipes.com');
  for (const url of ['https://allrecipes.com.evil.test', 'https://allrecipes.com:8777', 'https://allrecipes.com@127.0.0.1/', 'file:///a', 'https://169.254.169.254/']) {
    assert.throws(() => approvedRecipeUrl(url));
  }
});
