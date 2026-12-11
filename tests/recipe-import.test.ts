import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRecipe, parseBatch } from '../src/imports.ts';
import { findVersion, sourceKey } from '../src/model.ts';
import { parseIngredient, scaledIngredient, servingScale } from '../src/quantities.ts';
import { extractRecipe, recipeSource } from '../supabase/functions/import-recipe/extract.ts';

test('recipe imports retain YouTube video links and discard unrelated URLs', () => {
  const recipe = makeRecipe({ title: 'Noodles', video: { embedUrl: 'https://www.youtube-nocookie.com/embed/DGb5Vn0PkcQ?start=30' } });
  assert.equal(recipe.video, 'https://www.youtube.com/watch?v=DGb5Vn0PkcQ&t=30');
  assert.equal(makeRecipe({ title: 'Noodles', video: 'https://youtube.com.example.com/watch?v=DGb5Vn0PkcQ' }).video, undefined);
});

test('Codex imports keep HTTPS publisher photos and skip unsafe image links', () => {
  const valid = 'https://example.com/noodles.jpg';
  assert.equal(makeRecipe({ title: 'Noodles', image: ['javascript:alert(1)', { url: valid }] }).image, valid);
  assert.equal(makeRecipe({ title: 'Noodles', image: 'http://example.com/noodles.jpg' }).image, undefined);
});

test('publisher JSON-LD retains section headings and orders positioned siblings', () => {
  const structured = {
    '@type': 'Recipe', name: 'Layered dessert', recipeYield: '4 porsjoner (ett glass hver)',
    recipeIngredient: ['2 dl melk', '0,5 ts salt'],
    recipeInstructions: [
      { '@type': 'HowToSection', position: 2, name: 'Serve', itemListElement: [
        { '@type': 'HowToStep', text: 'Pour into glasses.' },
      ] },
      { '@type': 'HowToSection', position: 1, name: 'Mix &amp; chill', itemListElement: [
        { '@type': 'ListItem', position: '2', item: { '@type': 'HowToStep', text: 'Chill for 10 minutes.' } },
        { '@type': 'HowToStep', position: 1, name: 'First step', text: 'Mix until smooth.<br>Keep the bowl cold.' },
      ] },
    ],
  };
  const page = '<script type="application/ld+json">' + JSON.stringify({ '@graph': [structured] }) + '</script>';
  const version = findVersion(makeRecipe(extractRecipe(page)));
  assert.equal(version.servings, 4);
  assert.deepEqual(version.steps.map(({ text, section }) => [text, section]), [
    ['Mix until smooth. Keep the bowl cold.', 'Mix & chill'],
    ['Chill for 10 minutes.', 'Mix & chill'],
    ['Pour into glasses.', 'Serve'],
  ]);
  assert.equal(version.steps[1].minutes, 10);
});

test('a Codex batch retains tags and keeps linked fractions on the correct ingredient after blank rows', () => {
  const [recipe] = parseBatch(JSON.stringify({ recipes: [{
    title: 'Seed pudding', servings: ['about 4', '4 servings'], tags: ['Make ahead', 'make ahead', 'Dessert'],
    ingredients: ['', '1 and 1/2 cups oat drink', null, '2 tbsp seeds'],
    steps: [{ section: 'Mix', text: 'Use some seeds now.', uses: [
      { ingredient: 2 }, { ingredient: 3, fraction: 0.5 }, { ingredient: 1 },
    ] }],
  }] }));
  const version = findVersion(recipe);
  assert.deepEqual(recipe.tags, ['Make ahead', 'Dessert']);
  assert.equal(version.name, 'Original');
  assert.equal(version.servings, 4);
  assert.equal(version.steps[0].section, 'Mix');
  assert.deepEqual(version.steps[0].uses?.map(({ ingredient, fraction }) => {
    const item = version.ingredients[ingredient];
    return [item.name, scaledIngredient(item, servingScale(version, 8) * (fraction ?? 1), false).quantity];
  }), [['seeds', '2 tbsp'], ['oat drink', '3 cup']]);
});

test('publisher measurements keep original text and handle dotted units and dual weights', () => {
  const fluid = parseIngredient('2 fl. oz. juice, reserve ½ for later');
  assert.equal(fluid.name, 'juice');
  assert.equal(fluid.note, 'reserve ½ for later');
  assert.equal(fluid.unit, 'fl oz');
  assert.match(scaledIngredient(fluid, 2, true).quantity, / ml$/);
  const meat = parseIngredient('500g/ 18 oz ground meat');
  assert.equal(meat.raw, '500g/ 18 oz ground meat');
  assert.equal(meat.name, 'ground meat');
  assert.equal(scaledIngredient(meat, 1.5, true).quantity, '750 g');
  assert.equal(scaledIngredient(parseIngredient('0,5 ts salt'), 2, true).quantity, '1 tsp');
  assert.equal(scaledIngredient(parseIngredient('1 ss oil'), 2, true).quantity, '2 tbsp');
  assert.match(scaledIngredient(parseIngredient('2 oz chocolate'), 1, true).quantity, / g$/);
});

test('the publisher canonical URL shares a duplicate key with the main recipe link', () => {
  const requested = new URL('https://sallysbakingaddiction.com/example/comment-page-1/');
  const page = '<head><link href="/example/?utm_source=feed" rel="canonical"></head>';
  assert.equal(sourceKey(recipeSource(page, requested)), sourceKey('https://sallysbakingaddiction.com/example/'));
  assert.equal(recipeSource('<head><link rel="canonical" href="/"></head>', requested), requested.href);
  assert.equal(recipeSource('<head><link rel="canonical" href="https://allrecipes.com/example/"></head>', requested), requested.href);
});
