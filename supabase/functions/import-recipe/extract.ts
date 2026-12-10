type JsonObject = Record<string, unknown>;

function findRecipe(value: unknown, depth = 0): JsonObject | null {
  if (depth > 12 || !value || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const recipe = findRecipe(item, depth + 1);
      if (recipe) return recipe;
    }
    return null;
  }
  const node = value as JsonObject;
  const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
  if (types.some(type => typeof type === 'string' && /(?:^|[/:])Recipe$/.test(type)) && typeof node.name === 'string') return node;
  return findRecipe(node['@graph'], depth + 1) ?? findRecipe(node.mainEntity, depth + 1) ?? findRecipe(node.itemListElement, depth + 1);
}

export function extractRecipe(html: string): JsonObject | null {
  for (const script of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/\btype\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json(?=\s|$))/i.test(script[1])) continue;
    try {
      const recipe = findRecipe(JSON.parse(script[2].trim().replace(/^<!--\s*|\s*-->$/g, '')));
      if (!recipe) continue;
      const fields = ['name', 'recipeYield', 'prepTime', 'cookTime', 'totalTime', 'recipeIngredient', 'recipeInstructions', 'keywords', 'recipeCategory', 'recipeCuisine'];
      return Object.fromEntries(fields.filter(key => recipe[key] !== undefined).map(key => [key, recipe[key]]));
    } catch { continue; }
  }
  return null;
}

const supported = new Set([
  'allrecipes.com', 'bbcgoodfood.com', 'goodfood.com', 'bbc.co.uk', 'bbc.com', 'sallysbakingaddiction.com',
  'recipetineats.com', 'seriouseats.com', 'kingarthurbaking.com', 'budgetbytes.com', 'minimalistbaker.com',
  'simplyrecipes.com', 'thekitchn.com', 'foodnetwork.com', 'loveandlemons.com', 'matprat.no', 'matstart.no',
  'godt.no', 'meny.no', 'tine.no', 'nrk.no', 'trinesmatblogg.no', 'frukt.no', 'coop.no', 'ica.se',
  'pickuplimes.com', 'cookieandkate.com', 'onceuponachef.com', '101cookbooks.com',
]);

export function approvedRecipeUrl(input: string) {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !supported.has(url.hostname.replace(/^www\./, ''))) {
    throw new Error('Direct import is available for supported recipe sites. Paste a Codex batch or save this link manually.');
  }
  url.hash = '';
  return url;
}

export function recipeSource(html: string, fetched: URL) {
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i)?.[1] ?? '';
  for (const link of head.matchAll(/<link\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    const attributes = new Map([...link[1].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/g)]
      .map(([, name, quoted, singleQuoted, bare]) => [name.toLowerCase(), quoted ?? singleQuoted ?? bare]));
    const href = attributes.get('href');
    if (!href || !attributes.get('rel')?.toLowerCase().split(/\s+/).includes('canonical')) continue;
    try {
      const canonical = approvedRecipeUrl(new URL(href.replace(/&amp;/gi, '&'), fetched).href);
      if (canonical.hostname.replace(/^www\./, '') === fetched.hostname.replace(/^www\./, '')
        && (canonical.pathname !== '/' || fetched.pathname === '/')) return canonical.href;
    } catch {
      continue;
    }
  }
  return fetched.href;
}
