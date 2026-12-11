import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogue, canonicalIngredient, stapleCoverage, suggestIngredients } from '../src/catalogue.ts';
import { makeRecipe } from '../src/imports.ts';
import { findVersion } from '../src/model.ts';
import { combineNeeds, foodKey, parseIngredient } from '../src/quantities.ts';
import { matchesRecipeTags, recipePublisher, recipeTags } from '../src/recipe-tags.ts';

test('catalogue ranks partial names and spelling suggestions without changing custom text', () => {
  assert.ok(catalogue.length > 1000);
  const spellings = catalogue.flatMap(item => [item.name, ...item.aliases].map(word => word.toLowerCase()));
  assert.equal(new Set(spellings).size, spellings.length);
  assert.equal(suggestIngredients('hvitl')[0].name, 'garlic');
  assert.equal(suggestIngredients('cinamon')[0].name, 'ground cinnamon');
  assert.equal(suggestIngredients('cinamon')[0].correction, true);
  assert.ok(suggestIngredients('cinam').some(item => item.name === 'ground cinnamon' && item.correction));
  assert.equal(suggestIngredients('blend', ['Sunday spice blend'])[0].name, 'Sunday spice blend');
  assert.equal(canonicalIngredient('cinamon'), 'cinamon');
});

test('exact aliases combine shopping amounts while keeping distinct ingredient forms', () => {
  const fresh = parseIngredient('100 g finely chopped scallions');
  const alias = parseIngredient('80 g spring onions');
  const dried = parseIngredient('20 g dried minced onion');
  const version = findVersion(makeRecipe({ title: 'Test recipe' }));
  version.ingredients = [fresh, alias, dried];
  const needs = combineNeeds([{ version, scale: 1, source: 'Test recipe' }]);
  assert.equal(needs.length, 2);
  assert.equal(needs.find(row => row.name === 'Scallion')?.measure?.amount, 180);
  assert.notEqual(foodKey('fresh ginger'), foodKey('ground ginger'));
  assert.notEqual(foodKey('chickpeas'), foodKey('canned chickpeas'));
});

test('coverage distinguishes tracked, low, and untracked without counting optional or repeated items', () => {
  const ingredients = ['1 garlic clove', '2 cloves garlic', '2 carrots', '1 red onion', 'parsley (optional)'].map(parseIngredient);
  assert.deepEqual(stapleCoverage(ingredients, new Map([['garlic', 'Plenty'], ['carrot', 'Low']])),
    { required: 3, stocked: 1, low: 1, untracked: 1 });
});

test('recipe labels preserve authored tags and reflect the chosen version', () => {
  const recipe = makeRecipe({ title: 'One pot chicken noodles', tags: ['Weeknight'], prep: 10, cook: 15,
    ingredients: ['200 g chicken thighs', '200 g ramen noodles'], steps: ['Marinate the chicken overnight.', 'Serve hot.'] });
  const version = findVersion(recipe);
  const labels = recipeTags(recipe, version);
  for (const tag of ['Weeknight', 'Under 30 min', 'Fewer than 8 ingredients', 'One pot', 'Chicken', 'Noodles', 'Day-before prep', 'Serve hot']) {
    assert.ok(labels.includes(tag), tag);
  }
  assert.ok(recipeTags(recipe, { ...version, total: 80 }).includes('Over 1 hour'));
  assert.deepEqual(recipe.tags, ['Weeknight']);
});

test('source tags use publisher names and can be combined with other tags', () => {
  const recipe = makeRecipe({ title: 'Beef phở', source: 'https://www.joshuaweissman.com/recipes/example', tags: ['Vietnamese', 'joshua weissman'] });
  const tags = recipeTags(recipe, findVersion(recipe));
  assert.deepEqual(tags.filter(tag => tag.toLowerCase() === 'joshua weissman'), ['Joshua Weissman']);
  assert.equal(recipePublisher('https://example.com/stew'), 'example.com');
  assert.equal(recipePublisher(''), '');
  assert.equal(matchesRecipeTags(tags, ['joshua weissman', 'vietnamese'], 'all'), true);
  assert.equal(matchesRecipeTags(tags, ['Joshua Weissman', 'Japanese'], 'all'), false);
  assert.equal(matchesRecipeTags(tags, ['Joshua Weissman', 'Japanese'], 'any'), true);
  assert.equal(matchesRecipeTags(tags, [], 'any'), true);
});
