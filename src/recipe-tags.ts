import { canonicalIngredient } from './catalogue.ts';
import { labelKey, safeLink, tagsFrom, totalTime, type Recipe, type Version } from './model.ts';

const publisherNames = new Map(Object.entries({
  'allrecipes.com': 'Allrecipes', 'asianinspirations.com.au': 'Asian Inspirations',
  'delightfulplate.com': 'Delightful Plate', 'hot-thai-kitchen.com': 'Hot Thai Kitchen',
  'japanesecookbook.com': 'Japanese Cookbook', 'joshuaweissman.com': 'Joshua Weissman',
  'justonecookbook.com': 'Just One Cookbook', 'kingarthurbaking.com': 'King Arthur Baking',
  'koreanbapsang.com': 'Korean Bapsang', 'maangchi.com': 'Maangchi',
  'omnivorescookbook.com': 'Omnivore’s Cookbook', 'rasamalaysia.com': 'Rasa Malaysia',
  'recipetineats.com': 'RecipeTin Eats', 'redhousespice.com': 'Red House Spice',
  'sudachirecipes.com': 'Sudachi', 'thewoksoflife.com': 'The Woks of Life',
}));

export function recipePublisher(source: string) {
  const url = safeLink(source);
  if (!url) return '';
  const host = new URL(url).hostname.replace(/^www\./, '');
  return publisherNames.get(host) ?? host;
}

export function matchesRecipeTags(tags: string[], selected: string[], mode: 'all' | 'any') {
  if (!selected.length) return true;
  const keys = new Set(tags.map(labelKey));
  const hasTag = (tag: string) => keys.has(labelKey(tag));
  return mode === 'all' ? selected.every(hasTag) : selected.some(hasTag);
}

const titleTags: [RegExp, string][] = [
  [/\b(?:pasta|spaghetti|linguine|penne|macaroni|lasagn[ae]|rigatoni|gnocchi|fettuccine|ravioli)\b/i, 'Pasta'],
  [/\b(?:noodles?|ramen|udon|soba|pho|pad thai|lo mein|chow mein)\b/i, 'Noodles'],
  [/\bsalads?\b/i, 'Salad'], [/\bsoups?\b/i, 'Soup'], [/\bstews?\b/i, 'Stew'],
  [/\bcurr(?:y|ies)\b/i, 'Curry'], [/\bstir[ -]?fr(?:y|ies|ied)\b/i, 'Stir-fry'],
  [/\b(?:sheet pan|traybake|tray bake)\b/i, 'Tray bake'],
  [/\bone[ -]pot\b/i, 'One pot'], [/\bone[ -](?:pan|skillet)\b/i, 'One pan'],
  [/\bno[ -]bake\b/i, 'No bake'], [/\bno[ -]cook\b/i, 'No cook'],
  [/\b(?:overnight|make[ -]ahead)\b/i, 'Make ahead'], [/\b(?:meal prep|batch cook)\b/i, 'Meal prep'],
  [/\b(?:budget|budget-friendly|cheap|low-cost)\b/i, 'Budget-friendly'],
  [/\b(?:sandwich(?:es)?|toastie|panini|grilled cheese)\b/i, 'Sandwich'],
  [/\b(?:flatbreads?|pizza)\b/i, 'Pizza & flatbread'],
  [/\b(?:bread|brioche|bagels?|focaccia|buns?|rolls)\b/i, 'Bread'],
  [/\b(?:cake|cupcake|muffin|brownie|biscuit|cookie|scone)s?\b/i, 'Baking'],
  [/\b(?:ice cream|sorbet|gelato|tiramisu|cheesecake|pudding)\b/i, 'Dessert'],
  [/\b(?:smoothie|shake|lemonade|cocktail)s?\b/i, 'Drinks'],
  [/\b(?:salsa|dressings?|sauces?|gravy|marinade)\b/i, 'Sauce & dressing'],
  [/\b(?:tacos?|burritos?|enchiladas?|quesadillas?)\b/i, 'Tacos & wraps'],
  [/\b(?:burgers?|sliders?)\b/i, 'Burgers'],
  [/\b(?:pancakes?|waffles?|porridge|oatmeal|granola)\b/i, 'Breakfast'],
  [/\b(?:serve chilled|served cold|chilled|cold brew)\b/i, 'Serve cold'],
  [/\b(?:serve hot|serve warm|served hot|served warm)\b/i, 'Serve hot'],
];

const ingredientTags: [RegExp, string][] = [
  [/\bchicken\b/, 'Chicken'], [/\bturkey\b/, 'Turkey'], [/\bduck\b/, 'Duck'],
  [/\b(?:beef|veal|oxtail)\b/, 'Beef'], [/\b(?:pork|bacon|pancetta|prosciutto|guanciale|ham)\b/, 'Pork'],
  [/\b(?:lamb|mutton)\b/, 'Lamb'], [/\b(?:salmon|gravlax)\b/, 'Salmon'],
  [/\b(?:cod|trout|tuna|haddock|sardines|mackerel|halibut|sea bass|anchovies)\b/, 'Fish'],
  [/\b(?:prawns?|shrimp|crab|lobster|mussels|clams|scallops|squid|oysters|octopus)\b/, 'Seafood'],
  [/\b(?:tofu|tempeh|seitan)\b/, 'Tofu & plant proteins'],
  [/\b(?:chickpeas|lentils|black beans|kidney beans|cannellini beans|butter beans|pinto beans|black-eyed peas)\b/, 'Beans & lentils'],
  [/\b(?:rice|risotto)\b/, 'Rice'], [/\b(?:potato|potatoes)\b/, 'Potatoes'],
  [/\bmushrooms?\b/, 'Mushrooms'], [/\beggs?\b/, 'Eggs'],
];

export function recipeTags(recipe: Pick<Recipe, 'title' | 'tags' | 'source'>, version: Version) {
  const publisher = labelKey(recipePublisher(recipe.source));
  const topicTags = recipe.tags.filter(tag => !publisher || labelKey(tag) !== publisher);
  const source = [recipe.title, ...topicTags].join(' ');
  const directions = version.steps.map(step => step.text).join(' ');
  const ingredients = [...new Set(version.ingredients.filter(item => !item.optional)
    .map(item => labelKey(canonicalIngredient(item.name))).filter(Boolean))];
  const proteins = ingredients.filter(item => !/\b(?:stock|broth|bouillon|sauce|powder|fat)\b/.test(item));
  const duration = totalTime(version);
  const derived = [
    ...(duration !== null ? [duration < 15 ? 'Under 15 min' : duration < 30 ? 'Under 30 min' : duration <= 60 ? '30–60 min' : 'Over 1 hour'] : []),
    ...(ingredients.length > 0 && ingredients.length < 8 ? ['Fewer than 8 ingredients'] : []),
    ...titleTags.filter(([pattern]) => pattern.test(source)).map(([, tag]) => tag),
    ...ingredientTags.filter(([pattern]) => proteins.some(name => pattern.test(name))).map(([, tag]) => tag),
    ...(/\b(?:chill|refrigerate|soak|marinate|rest|proof)\b[^.!?]{0,70}\bovernight\b/i.test(directions) ? ['Day-before prep'] : []),
    ...(/\b(?:serve chilled|serve cold)\b/i.test(directions) ? ['Serve cold'] : []),
    ...(/\b(?:serve hot|serve warm)\b/i.test(directions) ? ['Serve hot'] : []),
  ];
  return tagsFrom([...topicTags, ...derived], 72);
}
