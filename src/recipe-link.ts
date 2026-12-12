export function recipeLink(base: string, recipeId: string, versionId?: string) {
  const url = new URL(base);
  url.searchParams.set('recipe', recipeId);
  if (versionId) url.searchParams.set('version', versionId);
  else url.searchParams.delete('version');
  url.hash = '';
  return url.href;
}

export function linkedRecipe(href: string) {
  const params = new URL(href).searchParams;
  const id = params.get('recipe');
  if (!id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return;
  return { id, version: params.get('version') ?? '' };
}
