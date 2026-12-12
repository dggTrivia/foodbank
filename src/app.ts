import './style.css';
import { blankVersion, dateKey, findVersion, labelKey, queueLimit, safeLink, shiftDate, sourceKey, tagsFrom, totalTime, weekOf, youtubeLink,
  type CookNote, type Entry, type QueuedDish, type ScheduledPlan, type Recipe, type Selection, type Step, type Version } from './model.ts';
import { combineNeeds, foodKey, ingredientsEditor, limitingScale, parseAmount, parseIngredient, scaledIngredient, servingScale, showAmount, type Need } from './quantities.ts';
import { makeRecipe, parseBatch, stepLines } from './imports.ts';
import { client, draft, localPreview, setupError, Store } from './store.ts';
import { actions, button, dateField, dateLabel, examples, html, icon, option, ratingStars, sourceAnchor, times, toggle, versionOptions, videoAnchor } from './ui.ts';
import { canonicalIngredient, stapleCoverage } from './catalogue.ts';
import { catalogueField, initCatalogueFields } from './catalogue-fields.ts';
import { matchesRecipeTags, recipePublisher, recipeTags } from './recipe-tags.ts';
import { stepAmounts, suggestedStepUses } from './step-ingredients.ts';
import { stepEditor } from './step-editor.ts';
import { resumeStep, stepId, timerStep } from './cook-progress.ts';
import { mergeGrocery } from './shopping-merge.ts';
import { planRestore, readBackup } from './backup.ts';
import { ProgressSync, type ProgressValue } from './progress-sync.ts';
import { prepCheck, prepDay } from './prep-check.ts';
import { shoppingAisles, shoppingText } from './shopping-view.ts';
import { linkedRecipe, recipeLink } from './recipe-link.ts';
import { cookMatch, cookMatchSuggestions } from './cook-match.ts';

const app = document.querySelector<HTMLElement>('#app')!;
const dialog = document.querySelector<HTMLDialogElement>('#editor')!;
const notice = document.querySelector<HTMLElement>('#notice')!;
const noticeText = document.querySelector<HTMLElement>('#notice-text')!;
const undoGroceryButton = notice.querySelector<HTMLButtonElement>('button')!;
const pages = [
  { name: 'Recipes', icon: 'book' }, { name: 'Planner', icon: 'calendar' },
  { name: 'Shopping', icon: 'basket' }, { name: 'Staples', icon: 'jar' },
] as const;
type Page = (typeof pages)[number]['name'];
const filters = ['All recipes', 'Not cooked yet', 'Cooked', 'Shortlist', 'Favorites'] as const;
type Filter = (typeof filters)[number];
let page: Page = 'Recipes';
let filter: Filter = 'All recipes';
let query = '';
let selectedTags: string[] = [];
let selectedSources: string[] = [];
const ownRecipes = 'My recipes';
let tagMatch: 'all' | 'any' = 'all';
let quick = '';
let recipeIngredients: string[] = [];
let cookFinder = false;
let cookMissing = 'up-to-2';
let extraIngredients: string[] = [];
let recipeSort = '';
let recipeId = '';
let versionId = '';
let recipeServings: number | null = null;
let metricMode = true;
let shopId = '';
let shopDestination: string | null = null;
let showFinishedShops = false;
let boughtOpen = false;
let mealWeek = weekOf(dateKey());
let plannerView: 'queue' | 'calendar' = 'queue';
const queueSelection = new Set<string>();
let cookingQueueId = '';
let previousShopping: { selection: typeof selection; cupboards: typeof cupboards; destination: string | null } | null = null;
let selection = new Map<string, Selection>();
let cupboards = new Map<string, { enough: boolean; amount: string }>();
let review = false;
type ShoppingSave = { trip: Entry<'trip'>; rows: Entry<'item'>[]; existing: boolean };
let shoppingSave: ShoppingSave | null = null;
let shoppingStorageKey = '';
let lastShoppingSnapshot: string | null = null;
let progressSync: ProgressSync | undefined;
let progressStatus = '';
let syncTimer = 0;
let applyingProgress = false;
const incomingProgress = new Map<string, { value: ProgressValue; conflict: boolean }>();
let store: Store | null = null;
let account = '';
let busy = false;
let noticeTimer = 0;
let undoGrocery: Entry<'item'> | undefined;
type CookProgress = {
  versionId: string; servings: number | null; step: number; stepId?: string; ready: Record<number, string>;
  timers: Record<string, number>; queueId: string; metric: boolean; updatedAt?: number;
};
type CookingSession = { entry: Entry<'recipe'>; version: Version; progress: CookProgress };
let cooking: CookingSession | null = null;
let savedCooks: Record<string, CookProgress> = {};
let cookingStorageKey = '';
let lastTimerCheck = Date.now();
let wake: WakeLockSentinel | undefined;
let wakeRequest: CookingSession | null = null;

initCatalogueFields(() => store ? [...new Set([
  ...store.all('staple').map(row => row.data.name),
  ...store.all('item').map(row => row.data.name),
  ...store.all('recipe').flatMap(row => findVersion(row.data).ingredients.map(item => item.name)),
])] : []);

function message(text: string, error = false, undo?: Entry<'item'>) {
  noticeText.textContent = text;
  undoGrocery = undo;
  undoGroceryButton.hidden = !undo;
  notice.className = error ? 'visible error' : 'visible';
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => { notice.className = ''; undoGrocery = undefined; }, undo || error ? 6500 : 3200);
}

function errorText(error: unknown) {
  return error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error);
}

function byId<K extends 'recipe' | 'plan' | 'trip' | 'staple' | 'item'>(kind: K, id: string) {
  return store?.all(kind).find(row => row.id === id);
}

const text = (data: FormData, name: string) => String(data.get(name) ?? '').trim();
const number = (data: FormData, name: string) => parseAmount(text(data, name));
const navigate = (target: Page) => {
  const url = new URL(window.location.href);
  if (url.searchParams.has('recipe')) {
    url.searchParams.delete('recipe');
    url.searchParams.delete('version');
    window.history.replaceState(null, '', url);
  }
  page = target;
  recipeId = '';
  cookingQueueId = '';
  render();
  window.scrollTo(0, 0);
};

function header(title: string, description: string, action = '') {
  return '<header class="page-head"><div><h1>' + html(title) + '</h1><p>' + html(description) + '</p></div>' + action + '</header>';
}

function empty(title: string, text: string, action = '') {
  return '<div class="empty"><div class="empty-icon">' + icon('leaf') + '</div><h2>' + html(title)
    + '</h2><p>' + html(text) + '</p>' + action + '</div>';
}

function readRecipeFilters(data: FormData) {
  const nextQuery = text(data, 'query');
  const nextQuick = text(data, 'quick');
  const nextSort = text(data, 'sort');
  const changed = query !== nextQuery || quick !== nextQuick || recipeSort !== nextSort;
  query = nextQuery;
  quick = nextQuick;
  recipeSort = nextSort;
  return changed;
}

function themePicker() {
  const theme = document.documentElement.dataset.theme ?? 'system';
  return '<label class="theme-picker">Theme <select id="theme">'
    + option('system', 'System', theme) + option('light', 'Light', theme) + option('dark', 'Dark', theme) + '</select></label>';
}

function syncTheme(theme: string) {
  const root = document.documentElement;
  if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
  else delete root.dataset.theme;

  document.querySelectorAll<HTMLMetaElement>('meta[data-scheme]').forEach(meta => {
    const scheme = meta.dataset.scheme;
    meta.media = root.dataset.theme ? (root.dataset.theme === scheme ? 'all' : 'not all') : `(prefers-color-scheme: ${scheme})`;
  });
  const picker = document.querySelector<HTMLSelectElement>('#theme');
  if (picker) picker.value = root.dataset.theme ?? 'system';
}

syncTheme(document.documentElement.dataset.theme ?? 'system');
window.addEventListener('storage', event => {
  if (event.key === 'foodbank-theme') syncTheme(event.newValue ?? 'system');
});

function render() {
  if (!store) return;
  saveShoppingDraft();
  const content = cooking ? renderCooking() : page === 'Recipes'
    ? (recipeId ? renderRecipe() : renderRecipes())
    : page === 'Planner' ? renderPlanner() : page === 'Shopping' ? renderShopping() : renderStaples();
  const nav = pages.map(tab => '<button type="button" data-action="nav" data-page="' + tab.name
    + '" ' + (page === tab.name ? 'aria-current="page"' : '') + '>' + icon(tab.icon) + '<span>' + tab.name + '</span></button>').join('');
  const accountLabel = html(localPreview ? 'Local preview' : account);
  app.innerHTML = '<a class="skip-link" href="#main">Skip to content</a><div class="layout"><aside class="sidebar">'
    + '<a class="brand" href="./" data-action="home"><span>' + icon('leaf') + '</span>FoodBank</a>'
    + '<nav aria-label="Main">' + nav + '</nav><div class="sidebar-footer"><div class="account">'
    + icon('shield') + '<span title="' + accountLabel + '">' + accountLabel + '</span></div>'
    + (progressSync ? '<small class="progress-status" role="status">' + html(progressStatus) + '</small>' : '')
    + themePicker() + '<div class="sidebar-actions">' + button('backup', 'Export kitchen', 'quiet')
    + button('restore-backup', 'Restore backup', 'quiet')
    + (localPreview ? '' : button('signout', 'Sign out', 'quiet')) + '</div></div></aside><main id="main" tabindex="-1">' + content + '</main></div>';
  updateTimers();
}

function renderRecipeResults() {
  const all = store!.all('recipe');
  const staples = new Map(store!.all('staple').map(row => [foodKey(row.data.name), row.data.status]));
  const extras = new Set(extraIngredients.map(foodKey));
  const rowsWithDetails = all.map(row => {
    const version = findVersion(row.data);
    const lastCooked = row.data.history[0]?.date ?? '';
    const rating = row.data.history.find(log => log.rating !== undefined)?.rating;
    return { ...row, version, tags: recipeTags(row.data, version), publisher: recipePublisher(row.data.source),
      coverage: stapleCoverage(version.ingredients, staples), lastCooked, rating,
      match: cookFinder ? cookMatch(version.ingredients, staples, extras) : undefined };
  });
  const wanted = recipeIngredients.map(foodKey);
  const filterMatch = (recipe: Recipe, view: Filter) => view === 'All recipes' || (view === 'Cooked' && recipe.history.length > 0)
    || (view === 'Not cooked yet' && !recipe.history.length) || (view === 'Favorites' && recipe.favorite)
    || (view === 'Shortlist' && recipe.shortlist);
  const matchingFilters = rowsWithDetails.filter(({ data: recipe, version, tags, publisher, coverage }) => {
    const ingredientKeys = version.ingredients.map(item => foodKey(item.name));
    const searchable = [recipe.title, publisher, ...tags, ...version.ingredients.map(i => i.name), ...ingredientKeys, recipe.notes, ...recipe.history.map(item => item.note)].join(' ');
    return filterMatch(recipe, filter) && (labelKey(searchable).includes(labelKey(query)) || ingredientKeys.includes(foodKey(query)))
      && matchesRecipeTags(tags, selectedTags, tagMatch)
      && (!selectedSources.length || selectedSources.includes(publisher || ownRecipes))
      && wanted.every(ingredient => ingredientKeys.includes(ingredient))
      && (quick !== 'quick' || (totalTime(version) !== null && totalTime(version)! < 30))
      && (quick !== 'few' || (coverage.required > 0 && coverage.required < 8));
  });
  const rows = matchingFilters.filter(({ match }) => !cookFinder || !!(match?.required
    && (cookMissing === 'up-to-2' ? match.checks.length <= 2 : match.checks.length === Number(cookMissing)))).sort((a, b) => {
    const byTitle = a.data.title.localeCompare(b.data.title);
    if (a.match && b.match && a.match.checks.length !== b.match.checks.length) return a.match.checks.length - b.match.checks.length;
    if (recipeSort === 'rating') return (b.rating ?? 0) - (a.rating ?? 0) || byTitle;
    if (filter === 'Cooked' && !recipeSort) return b.lastCooked.localeCompare(a.lastCooked) || byTitle;
    if (recipeSort === 'total' || recipeSort === 'prep' || recipeSort === 'cook') {
      const minutes = (version: Version) => (recipeSort === 'total' ? totalTime(version) : recipeSort === 'prep' ? version.prep : version.cook) ?? Infinity;
      return minutes(a.version) - minutes(b.version) || byTitle;
    }
    if (recipeSort === 'publisher') return Number(!a.publisher) - Number(!b.publisher) || a.publisher.localeCompare(b.publisher) || byTitle;
    if (recipeSort === 'fewest') return (a.coverage.required || Infinity) - (b.coverage.required || Infinity) || byTitle;
    if (recipeSort === 'staples') {
      return (a.coverage.required ? a.coverage.required - a.coverage.stocked : Infinity)
        - (b.coverage.required ? b.coverage.required - b.coverage.stocked : Infinity)
        || b.coverage.stocked - a.coverage.stocked || byTitle;
    }
    return byTitle;
  });
  const cards = rows.map(({ id, data, version: v, tags, publisher, coverage, lastCooked, rating, match }) => {
    const sortedTime = recipeSort === 'prep' ? v.prep : recipeSort === 'cook' ? v.cook : null;
    const meta = [publisher, sortedTime === null ? '' : sortedTime + ' min ' + recipeSort,
      totalTime(v) === null ? '' : totalTime(v) + ' min total', v.servings ? v.servings + ' servings' : '',
      coverage.required ? coverage.required + ' required' : '',
      data.versions.length > 1 ? data.versions.length + ' versions' : ''].filter(Boolean).join(' · ');
    const pantry = coverage.required && (staples.size || recipeSort === 'staples')
      ? [coverage.stocked + ' of ' + coverage.required + ' tracked in stock', coverage.low ? coverage.low + ' low' : '',
        coverage.untracked ? coverage.untracked + ' untracked' : ''].filter(Boolean).join(' · ') : '';
    return '<article class="recipe-row"><div class="recipe-mark">' + icon('book') + '</div><div class="recipe-info">'
      + '<button type="button" class="text-button recipe-name" data-action="open" ' + actions(id) + '>' + html(data.title) + '</button>'
      + (meta ? '<p>' + html(meta) + '</p>' : '')
      + (lastCooked && (filter === 'Cooked' || recipeSort === 'rating') ? '<div class="cook-summary"><small>Last cooked '
        + cookDate(lastCooked) + '</small>' + (rating === undefined ? '' : ratingStars(rating)) + '</div>' : '')
      + (match ? '<p class="cook-match-line"><strong>' + (match.checks.length ? 'Check ' + match.checks.length : 'Ingredients covered') + '</strong>'
        + (match.checks.length ? ' · ' + html(match.checks.map(item => item.name + (item.low ? ' (low)' : '')).join(', ')) : '') + '</p>'
        : pantry ? '<p>' + html(pantry) + '</p>' : '')
      + (tags.length ? '<div class="tags">' + tags.slice(0, 4).map(name => '<span>' + html(name) + '</span>').join('') + '</div>' : '')
      + '</div><div class="row-actions" ' + actions(id) + '>' + toggle('favorite', 'heart', 'Favorite ' + data.title, data.favorite)
      + toggle('shortlist', 'bookmark', 'Shortlist ' + data.title, data.shortlist)
      + (filter === 'Shortlist' ? button('queue-recipe', icon('plus'), 'icon-button', 'aria-label="Add ' + html(data.title) + ' to Up Next"') : '')
      + (filter === 'Cooked' || filter === 'Not cooked yet' ? button('made', icon('calendar'), 'icon-button',
        'title="Log cooking" aria-label="Log cooking for ' + html(data.title) + '"') : '')
      + button('addshop', icon('basket'), 'icon-button', 'title="Add to shop" aria-label="Add ' + html(data.title) + ' to shop"')
      + '</div></article>';
  }).join('');
  const suggestions = cookFinder ? cookMatchSuggestions(matchingFilters.flatMap(row => row.match ? [row.match] : [])) : [];
  return (cookFinder ? '<p class="recipe-results-count" role="status">' + rows.length + (rows.length === 1 ? ' recipe matches' : ' recipes match') + '</p>'
    + (suggestions.length ? '<div class="cook-finder-picks"><small>Have any of these?</small><div class="row-actions">'
      + suggestions.map(({ name }) => button('have-ingredient', html(name), 'ingredient-chip',
        'data-ingredient="' + html(name) + '" aria-label="I have ' + html(name) + '"')).join('') + '</div></div>' : '')
    : recipeSort === 'staples' ? '<p><small>Based on your staple levels. Review quantities before shopping.</small></p>' : '')
    + (selectedSources.length ? '<div class="active-tag-filters"><span>Source</span><div class="tags">'
      + selectedSources.map(name => '<span>' + html(name) + '</span>').join('') + '</div>' + button('clear-sources', 'Clear sources', 'quiet') + '</div>' : '')
    + (selectedTags.length ? '<div class="active-tag-filters"><span>' + (tagMatch === 'all' ? 'All of' : 'Any of') + '</span><div class="tags">'
      + selectedTags.map(name => '<span>' + html(name) + '</span>').join('') + '</div>' + button('clear-tags', 'Clear tags', 'quiet') + '</div>' : '')
    + (selection.size ? '<div class="selection-bar"><strong>' + selection.size + ' selected for shopping</strong>'
      + button('goto-review', 'Review ingredients ' + icon('chevron'), 'primary') + '</div>' : '')
    + (cards ? '<div class="recipe-list">' + cards + '</div>'
      : cookFinder && all.length
        ? empty('No matches yet', 'Add a few things you have on hand or widen your search.',
          (cookMissing !== 'up-to-2' ? button('cook-up-to-two', 'Show up to 2 to check') : '')
          + (filter !== 'All recipes' || query || moreFiltersCount() ? button('reset-filters', 'Clear recipe filters', 'quiet') : ''))
        : all.length && filter === 'Cooked' && !rowsWithDetails.some(row => row.lastCooked)
        ? empty('You haven’t logged any cooking yet', 'Open a recipe and choose Log cooking to record the date and rate it.',
          button('filter', 'See recipes to cook', '', 'data-filter="Not cooked yet"'))
        : empty(all.length ? 'No recipes here yet' : 'Your recipe book is empty',
          all.length ? 'Try another view or search.' : 'Add a recipe from a link, a Codex import, or your own ingredients and steps.',
          all.length ? button('reset-filters', 'Clear filters') : button('import', 'Add your first recipe', 'primary')
            + (localPreview ? button('examples', 'Try two examples', 'quiet') : '')));
}

function filterLabel(label: string, count: number) {
  return label + (count ? ' (' + count + ')' : '');
}

function renderRecipes() {
  const inProgress = cookingSessions();
  const recent = inProgress[0]?.entry;
  return header('Recipe book', 'Save the dishes you love and the ones you want to try.', button('import', icon('plus') + ' Add recipe', 'primary'))
    + (recent ? '<div class="selection-bar" ' + actions(recent.id) + '><strong>' + html(recent.data.title)
      + '</strong><div class="row-actions">' + button('resume-cook', 'Resume cooking')
      + (inProgress.length > 1 ? button('switch-cook', 'All cooks', 'quiet') : '') + '</div></div>' : '')
    + '<div class="tabs" aria-label="Recipe views">' + filters.map(name => button('filter', html(name), name === filter ? 'selected' : '',
      'data-filter="' + html(name) + '" aria-pressed="' + (name === filter) + '"')).join('') + '</div>'
    + '<form id="search" class="filters"><label class="search-field">' + icon('search') + '<input type="search" name="query" placeholder="Search recipes, ingredients or tags" aria-label="Search recipes" value="' + html(query) + '"></label>'
    + button('cook-finder', 'What can I cook?', cookFinder ? 'selected' : '', 'aria-pressed="' + cookFinder + '" aria-controls="cook-finder"')
    + '<label>Sort by<select name="sort">' + option('', filter === 'Cooked' ? 'Last cooked' : 'Recipe name', recipeSort)
    + (filter === 'Cooked' ? option('name', 'Recipe name', recipeSort) : '')
    + option('total', 'Total time', recipeSort) + option('prep', 'Prep time', recipeSort) + option('cook', 'Cook time', recipeSort)
    + option('rating', 'Highest rating', recipeSort)
    + option('staples', 'Fewest ingredients to check', recipeSort) + option('fewest', 'Fewest ingredients', recipeSort)
    + option('publisher', 'Source website', recipeSort) + '</select></label>'
    + '<details class="recipe-more-filters"' + (selectedSources.length || selectedTags.length || quick || recipeIngredients.length ? ' open' : '') + '>'
    + '<summary id="more-filters-label">' + moreFiltersLabel() + '</summary><div class="row-actions">'
    + button('filter-source', filterLabel('Source', selectedSources.length), '', 'aria-haspopup="dialog"')
    + button('filter-tags', filterLabel('Tags', selectedTags.length), '', 'aria-haspopup="dialog"')
    + '<select name="quick" aria-label="Recipe filter">' + option('', 'All times and sizes', quick) + option('quick', 'Under 30 min', quick)
    + option('few', 'Fewer than 8 ingredients', quick) + '</select></div>'
    + catalogueField('recipe-ingredient', 'Uses ingredients', 'filter', '', 'e.g. chickpeas')
    + '<div class="ingredient-chips" id="recipe-ingredients">' + ingredientFilterChips() + '</div></details></form>'
    + '<div id="cook-finder">' + cookFinderPanel() + '</div>'
    + '<div id="recipe-results">' + renderRecipeResults() + '</div>';
}

function refreshRecipeResults() {
  const results = app.querySelector('#recipe-results');
  if (!results) return;
  results.innerHTML = renderRecipeResults();
  app.querySelector('#recipe-ingredients')!.innerHTML = ingredientFilterChips();
  app.querySelector('#more-filters-label')!.textContent = moreFiltersLabel();
  app.querySelector('[data-action="filter-source"]')!.textContent = filterLabel('Source', selectedSources.length);
  app.querySelector('[data-action="filter-tags"]')!.textContent = filterLabel('Tags', selectedTags.length);
}

function moreFiltersCount() {
  return selectedSources.length + selectedTags.length + recipeIngredients.length + Number(!!quick);
}

function moreFiltersLabel() {
  return filterLabel('More filters', moreFiltersCount());
}

function onHandChips() {
  return extraIngredients.map(name => button('remove-on-hand', html(name) + ' ' + icon('x'), 'ingredient-chip',
    'data-ingredient="' + html(name) + '" aria-label="Remove on hand: ' + html(name) + '"')).join('');
}

function cookFinderPanel() {
  if (!cookFinder) return '';
  return '<section class="cook-finder-panel" aria-label="What can I cook?">'
    + '<p>Uses Medium and Plenty staples and assumes you have water. Add anything else you have today.</p>'
    + '<form id="cook-on-hand">' + catalogueField('cook-extra', 'On hand today', 'filter', '', 'e.g. eggs or noodles')
    + '<button type="submit" class="button">Add</button></form>'
    + '<div class="ingredient-chips" id="cook-on-hand-chips">' + onHandChips() + '</div>'
    + '<label>Ingredients to check<select id="cook-missing">' + option('up-to-2', 'Up to 2', cookMissing)
    + option('0', 'None', cookMissing) + option('1', 'Exactly 1', cookMissing) + option('2', 'Exactly 2', cookMissing) + '</select></label>'
    + '<small>Low and untracked ingredients count as items to check. Confirm quantities before cooking.</small></section>';
}

function changeOnHand(value: string, remove = false) {
  const name = canonicalIngredient(value.trim());
  if (!name) return;
  const key = foodKey(name);
  if (remove) extraIngredients = extraIngredients.filter(item => foodKey(item) !== key);
  else if (!extraIngredients.some(item => foodKey(item) === key)) extraIngredients.push(name);
  const chips = app.querySelector('#cook-on-hand-chips');
  if (chips) chips.innerHTML = onHandChips();
  refreshRecipeResults();
}

function ingredientFilterChips() {
  return recipeIngredients.map(name => button('remove-ingredient-filter', html(name) + ' ' + icon('x'), 'ingredient-chip',
    'data-ingredient="' + html(name) + '" aria-label="Remove ingredient filter: ' + html(name) + '"')).join('');
}

function addIngredientFilter(field: HTMLInputElement) {
  const name = canonicalIngredient(field.value.trim());
  if (!name) return false;
  field.value = '';
  if (recipeIngredients.some(value => foodKey(value) === foodKey(name))) return false;
  recipeIngredients.push(name);
  return true;
}

function cookDate(date: string) {
  return '<time datetime="' + html(date) + '">' + html(dateLabel(date)
    + (date.slice(0, 4) === dateKey().slice(0, 4) ? '' : ' ' + date.slice(0, 4))) + '</time>';
}

function renderRecipe() {
  const row = byId('recipe', recipeId);
  if (!row) { recipeId = ''; return renderRecipes(); }
  const recipe = row.data;
  const v = findVersion(recipe, versionId || undefined);
  const servings = recipeServings ?? v.servings;
  const scale = servingScale(v, servings);
  const tags = recipeTags(recipe, v);
  const image = safeLink(recipe.image ?? '');
  const pausedVersion = cookingVersion(row, savedCooks[row.id]);
  return '<div class="back-row">' + (cookingQueueId ? button('return-queue', icon('back') + ' Up Next', 'quiet')
    : button('back', icon('back') + ' Recipe book', 'quiet')) + '</div>'
    + header(recipe.title, recipe.history.length ? 'Last cooked ' + dateLabel(recipe.history[0].date, true) : 'Not cooked yet',
      '<div class="row-actions" ' + actions(row.id) + '>' + toggle('favorite', 'heart', 'Favorite', recipe.favorite) + toggle('shortlist', 'bookmark', 'Shortlist', recipe.shortlist) + '</div>')
    + '<p class="print-version">' + html(v.name + (servings ? ' · ' + servings + ' servings' : '')) + '</p>'
    + (tags.length ? '<div class="tags detail-tags" aria-label="Recipe tags">' + tags.map(name => '<span>' + html(name) + '</span>').join('') + '</div>' : '')
    + '<div class="recipe-tools"><label>Version <select id="version">' + versionOptions(recipe, v.id) + '</select></label>'
    + toggle('star-version', 'star', 'Select as preferred version', v.id === recipe.preferred)
    + button('new-version', 'New version') + button('edit-recipe', 'Edit recipe') + button('print-recipe', 'Print version')
    + button('copy-recipe-link', 'Copy recipe link', 'quiet')
    + (recipe.versions.length > 1 ? button('compare', 'Compare with original') : '') + '</div>'
    + times(v) + (recipe.source || recipe.video ? '<div class="row-actions recipe-links">' + sourceAnchor(recipe.source) + videoAnchor(recipe.video) + '</div>' : '')
    + '<div class="recipe-tools tight"><div class="portion-controls"><label>Portions <input id="servings" type="number" min="0.1" max="1000" step="any" value="' + html(servings) + '"'
    + (v.servings ? '' : ' disabled') + '></label>' + button('reset-servings', 'Reset portions', '', v.servings ? '' : 'disabled')
    + '</div>' + button('units', metricMode ? 'Show original units' : 'Show metric')
    + button('fit', 'Fit to what I have') + button('plan-recipe', 'Add to planner') + button('addshop', 'Add to shop')
    + ([...selection.values()].some(pick => pick.recipeId === row.id) ? button('goto-review', 'Review ingredients') : '')
    + button('queue-recipe', 'Add to Up Next')
    + (pausedVersion ? button('resume-cook', 'Resume cooking', 'primary') + button('discard-cook', 'Discard progress', 'quiet')
      : button('start-cook', 'Start cooking', 'primary', v.steps.length ? '' : 'disabled')) + '</div>'
    + (pausedVersion ? '<p class="cook-resume">In progress · ' + html(pausedVersion.name) + ' · Step '
      + (resumeStep(pausedVersion.steps, savedCooks[row.id].step, savedCooks[row.id].stepId) + 1) + ' of ' + pausedVersion.steps.length + '</p>' : '')
    + (image.startsWith('https://') ? '<details class="recipe-photo"><summary>Recipe photo</summary><img loading="lazy" referrerpolicy="no-referrer" src="'
      + html(image) + '" alt="' + html(recipe.title) + '"></details>' : '')
    + prepReminders(v)
    + '<section class="recipe-notes"><div class="recipe-section-head"><h2>Recipe notes</h2><div class="row-actions">'
    + button('edit-recipe-notes', recipe.notes ? 'Edit notes' : 'Add notes', 'quiet') + '</div></div>'
    + (recipe.notes ? '<p>' + html(recipe.notes) + '</p>' : '') + '</section>'
    + '<div class="recipe-detail"><section><h2>Ingredients</h2>'
    + (v.ingredients.length ? '<ul class="ingredients">' + v.ingredients.map(item => {
      const result = scaledIngredient(item, scale, metricMode);
      return '<li><strong>' + html(result.quantity) + '</strong><span>' + html(item.name)
        + (item.note ? ' <small>' + html(item.note) + '</small>' : '') + (item.optional ? ' <small>Optional</small>' : '') + '</span></li>';
    }).join('') + '</ul>' : '<p>Ingredients haven’t been added yet.</p>')
    + '</section><section><div class="recipe-section-head"><h2>Instructions</h2><div class="row-actions">'
    + button('edit-instructions', v.steps.length ? 'Edit instructions' : 'Add instructions', 'quiet') + '</div></div>'
    + (v.steps.length ? renderSteps(v, servings) : '<p>This version has no instructions yet.</p>')
    + '<div class="row-actions">' + button('made', 'Log cooking') + '</div>'
    + (recipe.history.length ? '<h2 class="minor-head">Cooking history</h2>' + recipe.history.map((log, index) =>
      '<div class="history"><div class="cook-summary"><strong>' + cookDate(log.date) + ' · ' + html(log.version) + '</strong>'
      + (log.rating === undefined ? '' : ratingStars(log.rating))
      + button('edit-cook-log', log.rating === undefined ? 'Add rating' : 'Edit', 'quiet', 'data-log="' + index + '"') + '</div>'
      + (log.note ? '<p>' + html(log.note) + '</p><div class="row-actions">'
        + button('pin-cook-note', 'Pin to recipe notes', 'quiet', 'data-log="' + index + '"') + '</div>' : '') + '</div>').join('') : '')
    + '</section></div>';
}

function updateRecipeServings(servings: number) {
  recipeServings = servings;
  const field = app.querySelector<HTMLInputElement>('#servings');
  if (field) field.value = String(servings);
  const template = document.createElement('template');
  template.innerHTML = renderRecipe();
  for (const selector of ['.recipe-detail', '.print-version']) {
    const replacement = template.content.querySelector(selector);
    if (replacement) app.querySelector(selector)?.replaceWith(replacement);
  }
}

function activeQueue() {
  const cooked = new Set(store!.all('recipe').flatMap(row => row.data.history.map(note => note.queueId)));
  return store!.queuedDishes().filter(dish => !cooked.has(dish.id));
}

function renderPlanner() {
  const tabs = '<div class="tabs" aria-label="Planner views">'
    + button('queue-view', 'Up Next', plannerView === 'queue' ? 'selected' : '', 'aria-pressed="' + (plannerView === 'queue') + '"')
    + button('calendar-view', 'Calendar', plannerView === 'calendar' ? 'selected' : '', 'aria-pressed="' + (plannerView === 'calendar') + '"') + '</div>';
  if (plannerView === 'calendar') return renderCalendar(tabs);
  const queue = activeQueue();
  const count = queue.filter(dish => queueSelection.has(dish.id) && byId('recipe', dish.selection.recipeId)).length;
  const staples = new Map(store!.all('staple').map(row => [foodKey(row.data.name), row.data.status]));
  return header('Up Next', 'Line up dishes you want to cook, then review ingredients for the ones you’ll shop for together.',
    button('queue-add', icon('plus') + ' Add a dish', 'primary', queue.length >= queueLimit ? 'disabled' : '')) + tabs
    + (previousShopping ? shoppingDraftBanner() : '')
    + (queue.length ? '<div class="queue-toolbar"><p>' + queue.length + ' of ' + queueLimit + ' dishes</p>'
      + (previousShopping ? '' :
        button('queue-all', 'Select all', 'quiet') + button('queue-clear', 'Clear selection', 'quiet')
        + button('queue-shop', 'Review selected (' + count + ')', 'primary', count ? '' : 'disabled')) + '</div>'
      + '<ol class="queue-list">' + queue.map((dish, index) => {
        const recipe = byId('recipe', dish.selection.recipeId);
        const version = recipe ? findVersion(recipe.data, dish.selection.versionId) : null;
        const name = recipe?.data.title ?? 'Recipe unavailable';
        const servings = dish.selection.servings ?? version?.servings;
        const needs = shoppingNeeds([dish.selection]);
        const unchecked = needs.filter(need => !['Medium', 'Plenty'].includes(staples.get(foodKey(need.name)) ?? ''));
        const checkNames = [...new Set(unchecked.map(need => need.name))];
        const meta = [version?.name, servings ? servings + ' portions' : '', dish.date ? dateLabel(dish.date, true) : ''].filter(Boolean).join(' · ');
        return '<li class="queue-dish" ' + actions(dish.id) + '><div class="queue-dish-head">'
          + '<label class="queue-check"><input type="checkbox" data-change="queue-check" aria-label="Select ' + html(name) + ' for shopping"'
          + ((previousShopping ? selection.has(dish.id) : queueSelection.has(dish.id)) && recipe ? ' checked' : '')
          + (recipe && !previousShopping ? '' : ' disabled') + '></label><div class="queue-info">'
          + (recipe ? button('queue-open', html(name), 'recipe-name queue-title') : '<strong>' + html(name) + '</strong>')
          + (meta ? '<p>' + html(meta) + '</p>' : '') + (dish.note ? '<p>' + html(dish.note) + '</p>' : '') + '</div>'
          + '<div class="row-actions queue-actions">'
          + button('queue-up', icon('chevron'), 'icon-button queue-up', 'aria-label="Move ' + html(name) + ' up"' + (index ? '' : ' disabled'))
          + button('queue-down', icon('chevron'), 'icon-button queue-down', 'aria-label="Move ' + html(name) + ' down"' + (index === queue.length - 1 ? ' disabled' : ''))
          + button('queue-edit', 'Edit', 'quiet', 'aria-label="Edit ' + html(name) + ' in Up Next"') + '</div></div>'
          + (version ? queuedPrep(version, dish.date) : '')
          + '<div class="queue-ingredients">' + (checkNames.length ? '<p><strong>' + checkNames.length + ' to check</strong> · ' + html(checkNames.join(', ')) + '</p>'
          : '<p>' + (needs.length ? 'All required ingredients are tracked in stock. Check amounts before shopping.' : 'No required ingredients recorded.') + '</p>')
          + (needs.length ? '<details><summary>Ingredients and amounts</summary><ul>' + needs.map(need => {
            const level = staples.get(foodKey(need.name));
            return '<li><span>' + html(need.name) + (need.measure ? ' · ' + html(showAmount(need.measure.amount, need.measure.unit, need.measure.approximate)) : '')
              + '</span><small>' + html(level ? level + ' in Staples' : 'Untracked') + '</small></li>';
          }).join('') + '</ul></details>' : '') + '</div></li>';
      }).join('') + '</ol>' : empty('What do you want to cook next?', 'Add a recipe, then select dishes to check their ingredients together.', button('queue-add', 'Add your first dish', 'primary')));
}

function queuedPrep(version: Version, cookDate: string) {
  const reminders = prepCheck(version);
  if (!reminders.length) return '';
  const today = dateKey();
  const makeAhead = reminders.filter(item => item.timing === 'Make ahead');
  const later = reminders.filter(item => item.timing !== 'Make ahead');
  const ahead = makeAhead.map(item => {
    const due = prepDay(item.text, cookDate);
    const label = !due ? 'Make ahead' : due === today ? (/\bovernight\b/i.test(item.text) ? 'Tonight' : 'Today')
      : due < today ? 'Prep date passed · ' + dateLabel(due, true) : 'Prep on ' + dateLabel(due, true);
    return '<li><strong>' + html(label) + '</strong><p>' + html(item.text) + '</p></li>';
  }).join('');
  const other = later.length ? '<details><summary>' + (ahead ? 'Other prep reminders' : 'Prep reminders') + '</summary><ul class="prep-list">'
    + later.map(item => '<li><small>' + html(item.timing) + '</small><p>' + html(item.text) + '</p></li>').join('') + '</ul></details>' : '';
  return '<div class="queue-prep">' + (ahead ? '<ul class="prep-list" aria-label="Make-ahead prep">' + ahead + '</ul>' : '') + other + '</div>';
}

function renderCalendar(tabs: string) {
  const end = shiftDate(mealWeek, 6);
  const week = store!.scheduledPlans().filter(row => row.data.date >= mealWeek && row.data.date <= end)
    .sort((a, b) => a.data.date.localeCompare(b.data.date));
  const pick = week.find(row => row.data.weeklyTry);
  const name = (plan: ScheduledPlan) => byId('recipe', plan.selection.recipeId)?.data.title ?? 'Saved recipe unavailable';
  const days = Array.from({ length: 7 }, (_, index) => shiftDate(mealWeek, index));
  return header('Meal planner', 'Pick when to cook your recipes and choose one new dish for the week.',
    button('plan-recipe', icon('plus') + ' Plan a dish', 'primary')) + tabs
    + '<div class="week-tools"><div class="row-actions">'
    + button('previous-week', icon('back'), 'icon-button', 'aria-label="Previous week"')
    + '<strong>' + html(dateLabel(mealWeek) + ' – ' + dateLabel(end)) + '</strong>'
    + button('next-week', icon('chevron'), 'icon-button', 'aria-label="Next week"') + button('this-week', 'This week')
    + '</div>' + button('shop-week', 'Shop this week', '', week.length ? '' : 'disabled') + '</div>'
    + (pick ? '<div class="weekly-pick">' + icon('star', true) + '<div><strong>New dish this week</strong><p>' + html(name(pick.data))
      + ' · ' + html(dateLabel(pick.data.date, true)) + '</p></div></div>' : '')
    + '<div class="planner-days">' + days.map(date => '<section class="planner-day"><div class="day-head"><h2>'
      + html(dateLabel(date, true)) + (date === dateKey() ? ' <small>Today</small>' : '') + '</h2>'
      + button('plan-recipe', icon('plus'), 'icon-button', 'data-date="' + date + '" aria-label="Plan a dish for ' + html(dateLabel(date, true)) + '"') + '</div>'
      + week.filter(row => row.data.date === date).map(row => {
        const item = row.data;
        const recipe = byId('recipe', item.selection.recipeId);
        const version = recipe ? findVersion(recipe.data, item.selection.versionId).name : '';
        return '<div class="planned" ' + actions(row.id) + '><div><strong>' + html(name(item)) + '</strong><p>'
          + html([version, item.selection.servings ? item.selection.servings + ' portions' : '', item.note].filter(Boolean).join(' · '))
          + '</p></div>' + button('edit-plan', 'Edit', 'quiet') + '</div>';
      }).join('') + '</section>').join('') + '</div>';
}

function shoppingNeeds(selections = [...selection.values()]) {
  return combineNeeds(selections.flatMap(selected => {
    const recipe = byId('recipe', selected.recipeId);
    if (!recipe) return [];
    const v = findVersion(recipe.data, selected.versionId);
    return [{ version: v, scale: servingScale(v, selected.servings), source: recipe.data.title + (v.name === 'Original' ? '' : ' · ' + v.name) }];
  }));
}

function refreshCupboardChecks(previous: Need[]) {
  const old = new Map(previous.map(need => [need.key, need]));
  for (const need of shoppingNeeds()) {
    const before = old.get(need.key);
    const check = cupboards.get(need.key);
    if (!check) continue;
    if (!before) cupboards.delete(need.key);
    else if ((need.measure?.amount ?? 0) > (before.measure?.amount ?? 0) + 1e-9
      || (!need.measure && need.uses.length > before.uses.length)) check.enough = false;
    old.delete(need.key);
  }
  for (const key of old.keys()) cupboards.delete(key);
}

function renderShopping() {
  const trips = store!.all('trip').sort((a, b) => (b.data.created ?? b.data.date).localeCompare(a.data.created ?? a.data.date));
  const active = trips.filter(trip => !trip.data.finished);
  const finished = trips.filter(trip => trip.data.finished);
  const available = showFinishedShops ? finished : active;
  const selected = available.find(trip => trip.id === shopId) ?? available[0];
  shopId = selected?.id ?? '';
  if (review && (selection.size || shoppingSave)) {
    if (shoppingSave) return header('Finish saving shopping list', 'Retry to finish saving the same items. Items already saved will be kept.',
      button('confirm-shop', 'Finish saving', 'primary')) + button('cancel-review', previousShopping ? 'Back to Up Next' : 'Back to shopping');
    const cards = [...selection].map(([key, selected]) => {
      const recipe = byId('recipe', selected.recipeId);
      if (!recipe) return '';
      const version = findVersion(recipe.data, selected.versionId);
      return '<div class="shop-selection" ' + actions(key) + '><strong>' + html(recipe.data.title) + '</strong>'
        + '<label>Version<select data-change="selection-version">' + versionOptions(recipe.data, version.id) + '</select></label>'
        + '<label>Portions<input data-change="selection-servings" type="number" min="0.1" max="1000" step="any" value="'
        + html(selected.servings ?? version.servings) + '"' + (version.servings ? '' : ' disabled') + '></label>'
        + button('remove-selection', icon('x'), 'icon-button', 'aria-label="Remove selected recipe"') + '</div>';
    }).join('');
    const ingredients = shoppingNeeds();
    const destination = shoppingDestination();
    return header('Review ingredients', 'Choose portions and check what you already have.', button('choose-recipes', 'Change recipes'))
      + '<div class="review-destination"><label>Add to<select id="shop-destination">'
      + active.map(trip => option(trip.id, trip.data.title + ' · ' + dateLabel(trip.data.date), destination?.id)).join('')
      + option('', 'New shopping list', destination?.id ?? '') + '</select></label></div>'
      + '<div class="shop-selections">' + cards + '</div>'
      + '<section class="review"><h2>Check the cupboard</h2>'
      + (ingredients.length ? ingredients.map(renderNeed).join('') : '<p>These recipes have no ingredients to add yet.</p>')
      + '</section><div class="selection-bar shop-review-actions"><strong id="buy-count">' + buyCount() + '</strong>'
      + button('discard-review', 'Discard draft', 'quiet') + button('cancel-review', previousShopping ? 'Back to Up Next' : 'Back to shopping')
      + button('confirm-shop', destination ? 'Add to list' : 'Create shopping list', 'primary') + '</div>';
  }
  const items = selected ? store!.all('item').filter(row => row.data.shopId === selected.id) : [];
  items.sort((a, b) => a.data.name.localeCompare(b.data.name));
  const pending = items.filter(row => !row.data.checked);
  const bought = items.filter(row => row.data.checked);
  const locked = !!selected?.data.finished;
  const displayItems = (rows: Entry<'item'>[]) => '<ul class="shopping-items">' + rows.map(row => '<li class="' + (row.data.checked ? 'checked' : '')
    + '" ' + actions(row.id) + '><label><input type="checkbox" data-change="grocery-checked" ' + (row.data.checked ? 'checked ' : '')
    + (locked ? 'disabled' : '') + '><span><strong>' + html(row.data.name) + '</strong>'
    + (row.data.sources.length ? '<small>' + html(row.data.sources.join(' · ')) + '</small>' : '') + '</span></label>'
    + '<span class="grocery-qty">' + html(row.data.quantity) + '</span>'
    + (locked ? '' : button('edit-item', icon('edit'), 'icon-button', 'aria-label="Edit ' + html(row.data.name) + '"')) + '</li>').join('') + '</ul>';
  const aisles = shoppingAisles(pending);
  return '<div class="shopping-screen">' + header('Shopping list', '', button('new-trip', 'New list'))
    + '<div class="tabs" aria-label="Shopping list status">' + button('active-shops', 'Active' + (active.length ? ' (' + active.length + ')' : ''), showFinishedShops ? '' : 'selected', 'aria-pressed="' + !showFinishedShops + '"')
    + button('finished-shops', 'Finished' + (finished.length ? ' (' + finished.length + ')' : ''), showFinishedShops ? 'selected' : '', 'aria-pressed="' + showFinishedShops + '"') + '</div>'
    + shoppingDraftBanner()
    + (!showFinishedShops ? '<div class="shop-add"><form id="quick-grocery">' + catalogueField('grocery-name', 'Grocery item', 'grocery', '', 'Search or add a grocery')
      + '<button type="submit" class="button primary">Add item</button></form>'
      + button('choose-recipes', icon('book') + ' Add recipes', 'shop-recipe-button') + '</div>' : '')
    + (selected ? '<section class="trip-summary"><div><label>List<select id="trip-picker">'
      + available.map(trip => option(trip.id, trip.data.title + ' · ' + dateLabel(trip.data.date), selected.id)).join('')
      + '</select></label></div><div><strong>' + (locked ? 'Finished ' + dateLabel(selected.data.finished!) : pending.length + ' left to buy')
      + '</strong><p>' + bought.length + ' of ' + items.length + ' picked up</p></div></section>'
      + (pending.length ? '<div class="shop-list-heading"><h2 class="shop-section-title">' + (locked ? 'Left on the list' : 'To buy')
        + '</h2>' + button('copy-shopping', 'Copy list', 'quiet') + '</div>'
        + aisles.map(([aisle, rows]) => '<section class="shop-aisle"><h3>' + html(aisle) + '</h3>' + displayItems(rows) + '</section>').join('')
        : !locked ? '<p class="shop-clear">' + (items.length ? 'Everything is checked off.' : 'This list is empty. Add groceries or recipes above.') + '</p>' : '')
      + (bought.length ? '<details class="bought-list"' + (boughtOpen || locked ? ' open' : '') + '><summary>Picked up (' + bought.length + ')</summary>' + displayItems(bought) + '</details>' : '')
      + '<div class="shop-finish">' + (locked ? button('reopen-shop', 'Reopen list', 'primary')
        : button('finish-shop', 'Finish shopping', pending.length ? '' : 'primary')) + '</div>'
      : empty(showFinishedShops ? 'No finished lists yet' : 'Start a shopping list',
        showFinishedShops ? 'Finished lists are saved here so you can look back or reopen them.' : 'Add your first grocery above, or choose recipes to make a combined list.')) + '</div>';
}

function renderNeed(need: Need) {
  const staple = store!.all('staple').find(row => foodKey(row.data.name) === foodKey(need.name));
  const have = cupboards.get(need.key) ?? { enough: false, amount: '' };
  return '<div class="need" data-key="' + html(need.key) + '"><div><strong>' + html(need.name)
    + (need.measure ? ' <span>' + html(showAmount(need.measure.amount, need.measure.unit, need.measure.approximate)) + '</span>' : '')
    + '</strong><small>' + html(need.sources.join(' · ')) + '</small><small class="to-buy" data-buy>' + html(buyLabel(need)) + '</small>'
    + (staple ? '<span class="stock ' + staple.data.status.toLowerCase() + '">' + staple.data.status + ' in staples</span>' : '')
    + '</div><label class="checkline"><input data-change="enough" type="checkbox" ' + (have.enough ? 'checked' : '') + '> Have enough</label>'
    + (need.measure ? '<label>On hand ' + html(need.measure.unit ? '(' + need.measure.unit + ')' : '') + '<input data-change="onhand" type="number" min="0" step="any" value="'
      + html(have.amount) + '"' + (have.enough ? ' disabled' : '') + '></label>' : '') + '</div>';
}

function remainingAmount(need: Need) {
  const have = cupboards.get(need.key);
  if (have?.enough) return 0;
  return need.measure ? Math.max(0, need.measure.amount - (parseAmount(have?.amount ?? '') ?? 0)) : null;
}

function buyCount() {
  const count = shoppingNeeds().filter(need => remainingAmount(need) !== 0).length;
  return count + (count === 1 ? ' ingredient to buy' : ' ingredients to buy');
}

function buyLabel(need: Need) {
  const amount = remainingAmount(need);
  if (amount === 0) return 'Covered';
  return need.measure && amount !== null ? 'Buy ' + showAmount(amount, need.measure.unit, need.measure.approximate) : 'Add to list';
}

function shoppingDestination() {
  if (shopDestination === '') return undefined;
  if (shopDestination === null) return activeShoppingList(shopId);
  const chosen = byId('trip', shopDestination);
  return chosen && !chosen.data.finished ? chosen : undefined;
}

function activeShoppingList(id: string) {
  const chosen = byId('trip', id);
  if (chosen && !chosen.data.finished) return chosen;
  return store!.all('trip').filter(trip => !trip.data.finished)
    .sort((a, b) => (b.data.created ?? b.data.date).localeCompare(a.data.created ?? a.data.date))[0];
}

function shoppingDraftBanner() {
  return selection.size || shoppingSave ? '<div class="selection-bar"><strong>' + selection.size + ' recipes selected</strong>'
    + button('goto-review', shoppingSave ? 'Finish saving list' : 'Resume shopping review') + '</div>' : '';
}

function saveShoppingDraft() {
  if (!shoppingStorageKey) return;
  if (incomingProgress.has('shopping')) return;
  const snapshot = selection.size || shoppingSave ? JSON.stringify({
    selection: [...selection], cupboards: [...cupboards], destination: shopDestination, pending: shoppingSave,
    previous: previousShopping && { selection: [...previousShopping.selection], cupboards: [...previousShopping.cupboards], destination: previousShopping.destination },
  }) : null;
  if (snapshot === lastShoppingSnapshot) return;
  writeShoppingCache(snapshot);
  queueProgress('shopping', snapshot);
}

function writeShoppingCache(snapshot: ProgressValue) {
  lastShoppingSnapshot = snapshot;
  try {
    if (snapshot === null) localStorage.removeItem(shoppingStorageKey);
    else localStorage.setItem(shoppingStorageKey, snapshot);
  } catch { /* Keep the open review usable when browser storage is unavailable. */ }
}

function loadShoppingDraft(snapshot?: ProgressValue) {
  try {
    if (snapshot === undefined) snapshot = localStorage.getItem(shoppingStorageKey);
    const saved = JSON.parse(snapshot ?? 'null');
    const loaded = new Map<string, Selection>(saved?.selection);
    const stock = new Map<string, { enough: boolean; amount: string }>(saved?.cupboards);
    const previous = saved?.previous && { selection: new Map<string, Selection>(saved.previous.selection),
      cupboards: new Map<string, { enough: boolean; amount: string }>(saved.previous.cupboards), destination: saved.previous.destination };
    selection = loaded;
    cupboards = stock;
    shopDestination = saved?.destination ?? null;
    shoppingSave = saved?.pending ?? null;
    previousShopping = previous ?? null;
    if (!selection.size && !shoppingSave) review = false;
    writeShoppingCache(snapshot);
  } catch { /* An unreadable local draft can be replaced by a new review. */ }
}

function queueProgress(key: string, value: ProgressValue) {
  if (!progressSync || incomingProgress.has(key)) return;
  progressSync.set(key, value);
  window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => void refreshProgress(), 250);
}

async function refreshProgress(starting = false) {
  const sync = progressSync;
  if (!sync) return;
  await sync.sync();
  if (progressSync !== sync || (!starting && (busy || dialog.open)) || applyingProgress || !incomingProgress.size) return;
  applyingProgress = true;
  try {
    const current = store;
    // Recipe or list references may have been created on the other device as well.
    await current?.load();
    if (progressSync !== sync || (!starting && (busy || dialog.open))) return;
    let changed = false;
    let conflict = false;
    for (const [key, update] of incomingProgress) {
      incomingProgress.delete(key);
      conflict ||= update.conflict;
      if (key === 'shopping') {
        if (update.value === lastShoppingSnapshot && !update.conflict) continue;
        loadShoppingDraft(update.value);
        changed = true;
      } else if (key.startsWith('cook:')) {
        const id = key.slice(5);
        const previous = savedCooks[id] ? JSON.stringify(savedCooks[id]) : null;
        if (update.value === previous && !update.conflict) continue;
        const progress: CookProgress | undefined = update.value ? JSON.parse(update.value) : undefined;
        cacheCook(id, progress);
        if (cooking?.entry.id === id) {
          const entry = byId('recipe', id);
          const version = entry && cookingVersion(entry, progress);
          if (entry && version && progress) {
            setCookingState(entry, version, progress);
            keepCookingScreenOn();
            cacheCook(id, progress);
          } else stopCooking();
        }
        changed = true;
      }
    }
    if (changed) render();
    if (conflict) message('Progress changed on another device. FoodBank loaded the saved version from your account.', true);
  } catch { /* Retry the account refresh without replacing the visible draft. */ }
  finally { applyingProgress = false; }
}

function newShoppingTrip(title: string, picks: Selection[] = []) {
  return draft('trip', { title, date: dateKey(), created: new Date().toISOString(), selections: picks });
}

function renderStaples() {
  const staples = store!.all('staple').sort((a, b) => a.data.name.localeCompare(b.data.name));
  return header('Staples', 'Keep a rough count of spices, oils, and other things you usually have.',
    button('add-staple', icon('plus') + ' Add staple', 'primary'))
    + (staples.length ? '<ul class="shopping-items">' + staples.map(row => '<li ' + actions(row.id) + '><strong>'
      + html(row.data.name) + '</strong><div class="row-actions"><select data-change="stock" aria-label="Stock for ' + html(row.data.name) + '">'
      + ['Low', 'Medium', 'Plenty'].map(status => option(status, status, row.data.status)).join('') + '</select>'
      + button('remove-staple', icon('x'), 'icon-button', 'aria-label="Remove ' + html(row.data.name) + '"') + '</div></li>').join('') + '</ul>'
      : empty('What’s usually in your cupboard?', 'Add things like olive oil, rice, or cumin. Pick Low, Medium, or Plenty.'));
}

function renderSteps(version: Version, servings?: number | null) {
  const suggestions = servings === undefined ? [] : suggestedStepUses(version);
  return '<ol class="steps">' + version.steps.map((step, index) => '<li>'
    + (step.section && step.section !== version.steps[index - 1]?.section ? '<strong class="step-section">' + html(step.section) + '</strong>' : '')
    + html(step.text) + (servings === undefined ? '' : renderStepAmounts(version, step, suggestions[index], servings)) + '</li>').join('') + '</ol>';
}

function renderStepAmounts(version: Version, step: Step, suggested: NonNullable<Step['uses']>, servings: number | null) {
  const amounts = stepAmounts(version, step.uses ?? suggested, servings, metricMode);
  if (!amounts.length) return '';
  return '<div class="step-amounts"><small>' + (step.uses === undefined ? 'Suggested amounts' : 'For this step')
    + '</small><ul class="ingredients">' + amounts.map(item => '<li><strong>' + html(item.quantity || 'As listed')
      + '</strong><span>' + html(item.name) + (item.note ? ' <small>' + html(item.note) + '</small>' : '')
      + (item.optional ? ' <small>Optional</small>' : '') + '</span></li>').join('') + '</ul></div>';
}

function prepReminders(version: Version, preview = false) {
  const reminders = prepCheck(version);
  if (!reminders.length) return '';
  const list = '<ul class="prep-list">' + reminders.map(({ timing, text, reference }) => '<li><small>'
    + html(timing + ' · ' + reference) + '</small><p>' + html(text) + '</p></li>').join('') + '</ul>';
  return preview ? list : '<section class="recipe-prep"><h2>Before you start</h2>' + list + '</section>';
}

function renderCooking() {
  const state = cooking!;
  const { step: index, servings, ready, timers } = state.progress;
  const step = state.version.steps[index];
  const currentId = stepId(step, index);
  const next = state.version.steps[index + 1];
  const scale = servingScale(state.version, servings);
  const notes = state.entry.data.notes;
  const notesOpen = app.querySelector<HTMLDetailsElement>('.cook-notes')?.open ?? true;
  const ingredientsOpen = app.querySelector<HTMLDetailsElement>('.cook-ingredients')?.open ?? false;
  const prepOpen = app.querySelector<HTMLDetailsElement>('.cook-prep')?.open ?? false;
  const reminders = prepReminders(state.version, true);
  return '<div class="back-row row-actions">' + button('stop-cook', icon('back') + ' Back to recipe', 'quiet')
    + (cookingSessions().length > 1 ? button('switch-cook', 'Switch dish', 'quiet') : '') + '</div>'
    + header(state.entry.data.title, state.version.name + (servings ? ' · ' + servings + ' portions' : ''))
    + (notes ? '<details class="cook-notes"' + (notesOpen ? ' open' : '') + '><summary>Recipe notes</summary><p>'
      + html(notes) + '</p></details>' : '')
    + (reminders ? '<details class="cook-prep"' + (prepOpen ? ' open' : '') + '><summary>Prep reminders</summary>'
      + reminders + '</details>' : '')
    + '<section class="cooking"><div class="cook-progress"><strong id="current-step" tabindex="-1">Step ' + (index + 1) + ' of ' + state.version.steps.length + '</strong>'
    + '<label><span class="sr-only">Go to step</span><select id="cook-step">' + state.version.steps.map((_, i) => option(String(i), 'Step ' + (i + 1), String(index))).join('') + '</select></label></div>'
    + (step.section ? '<h2 class="step-section">' + html(step.section) + '</h2>' : '')
    + '<p class="cook-instruction">' + html(step.text) + '</p>'
    + renderStepAmounts(state.version, step, step.uses === undefined ? suggestedStepUses(state.version)[index] : [], servings)
    + (step.minutes ? button('start-timer', icon('clock') + (timers[currentId] ? ' Restart ' : ' Start ') + step.minutes + ' min timer') : '')
    + '<div class="cook-controls">' + button('previous-step', 'Previous', '', index === 0 ? 'disabled' : '')
    + (next ? button('next-step', 'Next step ' + icon('chevron'), 'primary') : button('made', 'Log cooking', 'primary')) + '</div>'
    + (next ? '<p class="cook-preview"><strong>Coming up</strong> ' + html(next.text) + '</p>' : '')
    + '</section><div id="timers" class="timers">' + Object.entries(timers).map(([step, end]) =>
      '<div ' + actions(step) + '><span>' + cookTimerLabel(state.version, step) + '</span><strong data-timer-end="' + end + '"></strong>'
      + button('stop-timer', end <= Date.now() ? 'Dismiss' : 'Stop', 'quiet') + '</div>').join('') + '</div>'
    + (state.version.ingredients.length ? '<details class="cook-ingredients"' + (ingredientsOpen ? ' open' : '')
      + '><summary>Ingredient checklist <span id="cook-ready-count">' + cookReadyCount() + '</span></summary>'
      + '<ul class="ingredients cook-checklist">'
      + state.version.ingredients.map((item, index) => '<li><label class="checkline"><input type="checkbox" data-change="cook-ingredient" value="'
        + index + '"' + (ready[index] !== undefined ? ' checked' : '') + '><span><strong>' + html(scaledIngredient(item, scale, metricMode).quantity)
        + '</strong> ' + html(item.name) + (item.optional ? ' <small>Optional</small>' : '') + '</span></label></li>').join('')
      + '</ul></details>' : '');
}

function cookReadyCount() {
  return Object.keys(cooking!.progress.ready).length + ' of ' + cooking!.version.ingredients.length + ' ready';
}

function cookTimerLabel(version: Version | undefined, key: string) {
  const index = timerStep(version?.steps ?? [], key);
  return index >= 0 && version?.steps[index] ? 'Step ' + (index + 1) + ' timer' : 'Timer from an earlier step';
}

function updateTimers() {
  const now = Date.now();
  for (const [recipe, progress] of Object.entries(savedCooks)) {
    for (const [step, end] of Object.entries(progress.timers)) {
      if (end > lastTimerCheck && end <= now) {
        const entry = byId('recipe', recipe);
        if (entry) message(entry.data.title + ' · ' + cookTimerLabel(cookingVersion(entry, progress), step) + ' is done.');
      }
    }
  }
  lastTimerCheck = now;
  for (const clock of app.querySelectorAll<HTMLElement>('[data-timer-end]')) {
    const seconds = Math.max(0, Math.ceil((Number(clock.dataset.timerEnd) - now) / 1000));
    if (seconds) clock.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    else if (clock.textContent !== 'Done') {
      clock.textContent = 'Done';
      clock.nextElementSibling!.textContent = 'Dismiss';
    }
  }
}

type EditorSubmit = (data: FormData, form: HTMLFormElement) => unknown | Promise<unknown>;
let editorSubmit: EditorSubmit | null = null;
function editor(title: string, body: string, submit: string, onSubmit: EditorSubmit, showCancel = true) {
  const alreadyOpen = dialog.open;
  editorSubmit = onSubmit;
  dialog.setAttribute('aria-labelledby', 'editor-title');
  dialog.innerHTML = '<form><header><h2 id="editor-title">' + html(title) + '</h2>'
    + button('close-dialog', icon('x'), 'icon-button', 'aria-label="Close"') + '</header><div class="dialog-body">'
    + body + '<p class="form-error" role="alert"></p></div><footer>'
    + (showCancel ? button('close-dialog', 'Cancel') : '') + '<button type="submit" class="button primary">' + html(submit) + '</button></footer></form>';
  if (!alreadyOpen) dialog.showModal();
  else dialog.querySelector<HTMLElement>('input, select, textarea, button')?.focus();
}

function recipeFilterEditor(kind: 'source' | 'tags') {
  const recipes = store!.all('recipe');
  const bySource = kind === 'source';
  const available = tagsFrom(bySource ? recipes.map(row => recipePublisher(row.data.source) || ownRecipes)
    : recipes.flatMap(row => recipeTags(row.data, findVersion(row.data))), Infinity).sort((a, b) => a.localeCompare(b));
  const current = new Set((bySource ? selectedSources : selectedTags).map(labelKey));
  const choices = available.map(name => '<label class="checkline" data-tag-option><input type="checkbox" name="choices" value="' + html(name) + '"'
      + (current.has(labelKey(name)) ? ' checked' : '') + '> ' + html(name) + '</label>').join('');
  editor(bySource ? 'Filter by source' : 'Filter by tags',
    '<label>' + (bySource ? 'Find a source' : 'Find a tag') + '<input type="search" data-tag-search autocomplete="off"></label>'
    + (bySource ? '<p>Choose any publishers you want to see. My recipes includes recipes without a source link.</p>'
      : '<label>Match recipes with<select name="match">' + option('all', 'All selected tags', tagMatch)
        + option('any', 'Any selected tag', tagMatch) + '</select></label>')
    + '<div class="tag-options">' + choices + '</div>'
    + '<p data-tag-empty' + (available.length ? ' hidden' : '') + '>' + (bySource ? 'No matching sources.' : 'No matching tags.') + '</p>',
    'Done', () => undefined, false);
  dialog.querySelector('form')!.dataset.recipeFilter = kind;
  dialog.querySelector<HTMLInputElement>('[data-tag-search]')?.focus();
}

function notesField(notes?: string) {
  return '<label>Recipe notes <small>Shared across all versions.</small><textarea name="notes" rows="5" maxlength="10000">'
    + html(notes) + '</textarea></label>';
}

function instructionsField(version: Version) {
  return '<label>Instructions <small>One step per line. Move lines to reorder steps.</small><textarea name="steps" rows="8">'
    + html(version.steps.map(step => step.text).join('\n')) + '</textarea></label>';
}

function editedSteps(previous: Version, input: string, newIndexes?: (number | undefined)[]): Step[] {
  const lines = input.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const retained = new Set<number>();
  const matches = lines.map((line, index) => {
    if (previous.steps[index]?.text !== line) return -1;
    retained.add(index);
    return index;
  });
  lines.forEach((line, index) => {
    if (matches[index] >= 0) return;
    const match = previous.steps.findIndex((step, position) => step.text === line && !retained.has(position));
    if (match >= 0) { matches[index] = match; retained.add(match); }
  });
  return lines.flatMap((line, index): Step[] => {
    const match = matches[index] >= 0 ? matches[index] : previous.steps.length === lines.length && !retained.has(index) ? index : -1;
    if (match === -1) {
      return stepLines(line).map(step => ({ ...step, id: crypto.randomUUID() }));
    }
    const original = previous.steps[match];
    const step = { ...original, id: stepId(original, match) };
    if (original.text !== line) {
      const parsed = stepLines(line)[0];
      if (!parsed) return [];
      step.text = parsed.text;
      step.minutes = parsed.minutes ?? (stepLines(original.text)[0]?.minutes ? undefined : original.minutes);
    }
    if (!newIndexes || !step.uses) return [step];
    const uses = step.uses.flatMap(use => {
      const ingredient = newIndexes[use.ingredient];
      return ingredient === undefined ? [] : [{ ...use, ingredient }];
    });
    return [{ ...step, uses }];
  }).slice(0, 130);
}

function recipeForm(entry?: Entry<'recipe'>, copyVersion = false, initial?: Recipe) {
  const recipe = entry?.data ?? initial;
  const base = recipe ? findVersion(recipe, versionId || undefined) : blankVersion();
  const v = copyVersion ? { ...base, id: crypto.randomUUID(), name: '' } : base;
  const general = !copyVersion
    ? '<label>Recipe name<input required name="title" maxlength="180" value="' + html(recipe?.title) + '"></label>'
      + '<label>Source link<input type="url" name="source" value="' + html(recipe?.source) + '"></label>'
      + '<label>YouTube video link <small>Optional</small><input type="url" name="video" value="' + html(recipe?.video) + '"></label>'
      + '<label>Photo URL <small>Optional HTTPS link to the recipe image.</small><input type="url" name="image" value="' + html(recipe?.image) + '"></label>'
      + '<label>Tags <small>Add your own, separated by commas. FoodBank also generates tags from the recipe.</small><input name="tags" value="' + html(recipe?.tags.join(', ')) + '" placeholder="Pasta, one pot, serve hot"></label>'
      + notesField(recipe?.notes)
    : '';
  const versionInput = copyVersion || (entry && base.id !== recipe?.versions[0].id)
    ? '<label>Version name<input required name="version" maxlength="60" value="' + html(v.name) + '" placeholder="Extra garlic"></label>' : '';
  editor(copyVersion ? 'New recipe version' : entry ? 'Edit recipe' : 'Write a recipe',
    general + versionInput
    + '<div class="form-grid">' + [['servings', 'Servings', v.servings], ['prep', 'Prep minutes', v.prep], ['cook', 'Cook minutes', v.cook], ['total', 'Total minutes', v.total]].map(([key, label, value]) =>
      '<label>' + label + '<input type="number" min="' + (key === 'servings' ? '0.1' : '0') + '" step="any" name="' + key + '" value="' + html(value) + '"></label>').join('') + '</div>'
    + '<label>Ingredients <small>One per line, for example 200 g flour.</small><textarea name="ingredients" rows="6">' + html(ingredientsEditor(v.ingredients)) + '</textarea></label>'
    + instructionsField(v),
    'Save recipe', async data => {
      const lines = text(data, 'ingredients').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const items = lines.map((line, i) => line === ingredientsEditor([v.ingredients[i] ?? { name: '', amount: null, unit: '' }])
        && v.ingredients[i] ? v.ingredients[i] : parseIngredient(line));
      const oldLines = v.ingredients.map(item => ingredientsEditor([item]));
      const newIndexes = oldLines.map((line, index) => {
        if (line === lines[index]) return index;
        const exact = lines.indexOf(line);
        if (exact >= 0 && exact === lines.lastIndexOf(line) && oldLines.indexOf(line) === oldLines.lastIndexOf(line)) return exact;
        const key = foodKey(v.ingredients[index].name);
        const matches = items.flatMap((item, next) => foodKey(item.name) === key ? [next] : []);
        return matches.length === 1 && v.ingredients.filter(item => foodKey(item.name) === key).length === 1 ? matches[0] : undefined;
      });
      const steps = editedSteps(v, text(data, 'steps'), newIndexes);
      const updated: Version = { ...v, name: text(data, 'version') || v.name,
        servings: number(data, 'servings'), prep: number(data, 'prep'), cook: number(data, 'cook'), total: number(data, 'total'),
        ingredients: items, steps };
      if (!updated.name.trim()) throw new Error('Give this version a name.');
      if (recipe?.versions.some(item => item.id !== updated.id && labelKey(item.name) === labelKey(updated.name))) {
        throw new Error('A version with that name already exists.');
      }
      const source = copyVersion ? recipe!.source : safeLink(text(data, 'source'));
      if (!copyVersion && text(data, 'source') && !source) throw new Error('Enter a valid web address.');
      const image = copyVersion ? recipe!.image : safeLink(text(data, 'image'));
      const video = copyVersion ? recipe!.video : youtubeLink(text(data, 'video'));
      if (!copyVersion && text(data, 'video') && !video) throw new Error('Enter a link to a YouTube video.');
      if (!copyVersion && text(data, 'image') && !image?.startsWith('https://')) throw new Error('Use an HTTPS address for the photo.');
      const key = sourceKey(source);
      if (key && store!.all('recipe').some(item => item.id !== entry?.id && item.data.sourceKey === key)) {
        throw new Error('This link already belongs to a saved recipe.');
      }
      const next: Recipe = { title: copyVersion ? recipe!.title : text(data, 'title'), source, sourceKey: key, image: image || undefined, video: video || undefined,
        notes: copyVersion ? recipe!.notes : text(data, 'notes') || undefined,
        tags: copyVersion ? recipe!.tags : tagsFrom(text(data, 'tags').split(',')), preferred: recipe?.preferred ?? updated.id,
        favorite: recipe?.favorite ?? false, shortlist: recipe?.shortlist ?? false, history: recipe?.history ?? [],
        versions: recipe ? (copyVersion ? [...recipe.versions, updated] : recipe.versions.map(item => item.id === v.id ? updated : item)) : [updated] };
      if (!next.title) throw new Error('Give this recipe a title.');
      const result = entry ? { ...entry, data: next } : draft('recipe', next);
      await (entry ? store!.update(result) : store!.insert([result]));
      if (entry && !copyVersion) migrateCookSteps(entry.id, v);
      openRecipe(result.id, updated.id);
      message(copyVersion ? 'Version saved.' : 'Recipe saved.');
    });
}

function importEditor() {
  editor('Add recipe', '<label>Codex import <small>Paste a JSON recipe or batch with tags.</small><textarea name="batch" rows="5" spellcheck="false"></textarea></label>'
    + '<label>Or upload a Codex JSON file<input type="file" name="file" accept=".json,application/json"></label>'
    + '<label>Recipe link<input name="link" type="url" placeholder="https://…"></label>'
    + '<div class="row-actions">' + button('write-recipe', 'Write a recipe') + button('save-link', 'Save link manually', 'quiet') + '</div>',
  'Review import', async data => {
    const pasted = text(data, 'batch');
    const file = data.get('file') as File | null;
    if (pasted && file?.size) throw new Error('Choose either pasted JSON or a JSON file.');
    if (file && file.size > 800_000) throw new Error('Split this import into smaller batches.');
    const batch = pasted || (file?.size ? await file.text() : '');
    const link = text(data, 'link');
    if (batch && link) throw new Error('Paste either a recipe link or a Codex batch.');
    if (!batch && !link) throw new Error('Paste a link or a Codex batch, or write a recipe.');
    if (batch) {
      try { importPreview(parseBatch(batch)); } catch (error) {
        throw error instanceof SyntaxError ? new Error('That JSON could not be read. Paste the complete Codex batch.') : error;
      }
      return false;
    }
    if (!client) throw new Error('Link extraction uses the hosted importer. Here you can paste a Codex batch or save the link manually.');
    const safe = safeLink(link);
    if (!safe || !safe.startsWith('https://')) throw new Error('Use a public HTTPS recipe link.');
    const existing = store!.all('recipe').find(item => item.data.sourceKey === sourceKey(safe));
    if (existing) {
      openRecipe(existing.id);
      message('You’ve already saved this recipe.');
      return;
    }
    const { data: result, error } = await client.functions.invoke('import-recipe', { body: { url: safe } });
    if (error) {
      const response = 'context' in error ? error.context : null;
      const detail = response instanceof Response ? await response.json().catch(() => null) : null;
      throw new Error(detail?.message ?? 'The recipe site could not be imported. Save the link manually or paste a Codex batch.');
    }
    importPreview([makeRecipe(result.recipe, result.source)]);
    return false;
  });
}

function importPreview(incoming: Recipe[]) {
  const saved = new Set(store!.all('recipe').map(row => row.data.sourceKey).filter(Boolean));
  const seen = new Set<string>();
  const rows = incoming.map((recipe, index) => {
    const duplicate = saved.has(recipe.sourceKey) ? 'Link already saved' : seen.has(recipe.sourceKey) ? 'Repeated link in this batch' : '';
    if (recipe.sourceKey) seen.add(recipe.sourceKey);
    return { index, recipe, duplicate };
  });
  editor('Review recipe import', (rows.length > 1 ? '<div class="row-actions">'
    + button('import-select-all', 'Select all') + button('import-clear', 'Clear selection') + '</div>' : '') + rows.map(({ recipe, index, duplicate }) => {
    const v = findVersion(recipe);
    const unmeasured = v.ingredients.filter(item => !item.optional && item.amount === null).length;
    const missingLinks = v.steps.filter(step => step.uses === undefined).length;
    const issues = [!v.servings ? 'Missing portions' : '', !v.ingredients.length ? 'No ingredient list' : '',
      unmeasured ? unmeasured + (unmeasured === 1 ? ' ingredient without a measured amount' : ' ingredients without measured amounts') : '',
      !v.steps.length ? 'No instructions' : '',
      missingLinks ? missingLinks + (missingLinks === 1 ? ' step without confirmed ingredient links' : ' steps without confirmed ingredient links') : ''].filter(Boolean);
    return '<section class="import-preview"><label class="checkline"><input type="checkbox" name="include" value="' + index + '" '
      + (duplicate ? 'disabled' : 'checked') + '><strong>' + html(recipe.title) + '</strong>' + (duplicate ? ' · ' + duplicate : '') + '</label>'
      + '<p>' + html([v.servings ? v.servings + ' servings' : 'Servings need review', v.ingredients.length + ' ingredients', v.steps.length + ' steps'].join(' · ')) + '</p>'
      + '<p>' + html([recipePublisher(recipe.source), ...recipeTags(recipe, v)].filter(Boolean).join(' · ')) + '</p>'
      + (!v.servings && !duplicate ? '<label>Portions for ' + html(recipe.title) + '<input type="number" name="portions-' + index
        + '" min="0.1" max="1000" step="any" placeholder="Add if known"></label>' : '')
      + (issues.length && !duplicate ? '<ul class="import-issues" aria-label="Items to review">'
        + issues.map(issue => '<li>' + html(issue) + '</li>').join('') + '</ul>' : '')
      + (recipe.video ? '<p>' + videoAnchor(recipe.video) + '</p>' : '')
      + (safeLink(recipe.image ?? '').startsWith('https://') ? '<a class="preview-photo" href="' + html(recipe.image)
        + '" target="_blank" rel="noopener noreferrer">View photo ↗</a>' : '')
      + '<details><summary>Review ingredients and steps</summary><ul>' + v.ingredients.map(item => {
        const original = scaledIngredient(item, 1, false).quantity;
        const converted = scaledIngredient(item, 1, true).quantity;
        const note = item.amount === null ? ' · Check amount' : original === converted ? '' : ' → ' + html(converted);
        return '<li>' + html(item.raw || [original, item.name].filter(Boolean).join(' ')) + note + '</li>';
      }).join('') + '</ul>' + renderSteps(v) + '</details></section>';
  }).join(''), 'Save selected', async data => {
    const entries = rows.filter(row => !row.duplicate && data.getAll('include').includes(String(row.index))).map(({ recipe, index }) => {
      const version = findVersion(recipe);
      version.servings ??= number(data, 'portions-' + index);
      return draft('recipe', recipe);
    });
    if (!entries.length) throw new Error('Choose at least one new recipe.');
    await store!.insert(entries);
    if (entries.length === 1) openRecipe(entries[0].id);
    else { filter = 'Not cooked yet'; navigate('Recipes'); }
    message(entries.length === 1 ? 'Recipe imported.' : entries.length + ' recipes imported.');
  });
}

function restoreBackup() {
  const current = store!;
  editor('Restore kitchen backup', '<label>FoodBank JSON backup<input type="file" name="backup" accept=".json,application/json" required></label>'
    + '<p>Preview which entries will be added. Existing entries keep their current data.</p>', 'Preview restore', async data => {
    const file = data.get('backup');
    if (!(file instanceof File) || !file.size || file.size > 10_000_000) throw new Error('Choose a FoodBank backup under 10 MB.');
    const incoming = readBackup(await file.text());
    await current.load();
    const plan = await planRestore(incoming, current.entries, current.queueKey);
    const counts = [
      ['Recipes', plan.entries.filter(row => row.kind === 'recipe').length],
      ['Staples', plan.entries.filter(row => row.kind === 'staple').length],
      ['Planner entries', plan.entries.filter(row => row.kind === 'plan').length],
      ['Shopping lists', plan.entries.filter(row => row.kind === 'trip').length],
      ['Groceries', plan.entries.filter(row => row.kind === 'item').length],
    ] as const;
    const summary = '<p>' + plan.entries.length + ' to add · ' + plan.skipped + ' skipped</p>' + (plan.entries.length
      ? '<ul>' + counts.filter(([, count]) => count).map(([label, count]) => '<li>' + label + ' ' + count + '</li>').join('') + '</ul>' : '')
      + (plan.skippedLinks ? '<p>' + plan.skippedLinks + ' planner or shopping links could not be matched to a recipe version.</p>' : '')
      + '<p>Entries already in this kitchen and entries with missing references are skipped. An existing Up Next queue is kept.</p>';
    editor('Review kitchen restore', summary, plan.entries.length ? 'Restore entries' : 'Done', async () => {
      if (!plan.entries.length) return;
      await current.load();
      const latest = await planRestore(incoming, current.entries, current.queueKey);
      const inspected = new Set(plan.entries.map(row => row.id));
      if (latest.entries.some(row => !inspected.has(row.id))) throw new Error('Your kitchen changed. Open Restore backup again to review the updated preview.');
      if (latest.entries.length) await current.insert(latest.entries);
      navigate('Recipes');
      message(latest.entries.length ? latest.entries.length + ' kitchen entries restored.' : 'These entries are already in your kitchen.');
    });
    return false;
  });
}

function openRecipe(id: string, version = '') {
  const entry = byId('recipe', id);
  if (!entry) return;
  if (recipeId !== id) cookingQueueId = '';
  page = 'Recipes';
  recipeId = id;
  const current = findVersion(entry.data, version || undefined);
  versionId = current.id;
  recipeServings = current.servings;
  if (linkedRecipe(window.location.href)) window.history.replaceState(null, '', recipeLink(window.location.href, id, versionId));
  render();
  window.scrollTo(0, 0);
}

function chooseRecipes() {
  const recipes = store!.all('recipe').slice().sort((a, b) => a.data.title.localeCompare(b.data.title));
  if (!recipes.length) { importEditor(); return; }
  editor('Choose recipes for this shop', '<div class="choice-list">' + recipes.map(recipe =>
    '<label class="checkline"><input type="checkbox" name="recipe" value="' + html(recipe.id) + '"'
    + ([...selection.values()].some(item => item.recipeId === recipe.id) ? ' checked' : '') + '>' + html(recipe.data.title) + '</label>').join('') + '</div>',
    'Review ingredients', data => {
      const picked = new Set(data.getAll('recipe'));
      if (!picked.size) throw new Error('Select at least one recipe.');
      const before = shoppingNeeds();
      for (const [id, value] of selection) if (!picked.has(value.recipeId)) selection.delete(id);
      for (const recipe of recipes) if (picked.has(recipe.id) && ![...selection.values()].some(item => item.recipeId === recipe.id)) {
        const v = findVersion(recipe.data);
        selection.set(recipe.id, { recipeId: recipe.id, versionId: v.id, servings: v.servings });
      }
      refreshCupboardChecks(before);
      openShoppingReview();
    });
}

function selectFields(form: HTMLFormElement, selected?: Selection) {
  const choice = form.elements.namedItem('recipe') as HTMLSelectElement;
  const versions = form.elements.namedItem('version') as HTMLSelectElement;
  const servings = form.elements.namedItem('servings') as HTMLInputElement;
  const recipe = byId('recipe', choice.value);
  if (!recipe) return;
  const version = findVersion(recipe.data, selected?.versionId);
  versions.innerHTML = versionOptions(recipe.data, version.id);
  servings.value = String(selected?.servings ?? version.servings ?? '');
  servings.disabled = !version.servings;
}

function queueEditor(dish?: QueuedDish, fromRecipe = '') {
  const queue = activeQueue();
  if (!dish && queue.length >= queueLimit) { message('Up Next holds up to ' + queueLimit + ' dishes.', true); return; }
  const recipes = store!.all('recipe').sort((a, b) => a.data.title.localeCompare(b.data.title));
  if (!recipes.length) { importEditor(); return; }
  const picked = dish?.selection ?? (fromRecipe ? { recipeId: fromRecipe, versionId: fromRecipe === recipeId ? versionId : '', servings: fromRecipe === recipeId ? recipeServings : null }
    : { recipeId: recipes[0].id, versionId: recipes[0].data.preferred, servings: null });
  editor(dish ? 'Edit Up Next dish' : 'Add to Up Next',
    '<label>Recipe<select name="recipe" data-change="plan-recipe-choice">' + recipes.map(row => option(row.id, row.data.title, picked.recipeId)).join('') + '</select></label>'
    + '<div class="form-grid"><label>Version<select name="version" data-change="plan-version"></select></label>'
    + '<label>Portions<input type="number" min="0.1" max="1000" step="any" name="servings"></label></div>'
    + '<label>Cook date (optional)<input type="date" name="date" value="' + html(dish?.date) + '"></label>'
    + '<label>Prep note<input name="note" maxlength="200" placeholder="Marinate the evening before" value="' + html(dish?.note) + '"></label>'
    + (dish ? button('queue-remove', 'Remove from Up Next', 'quiet', actions(dish.id)) : ''), 'Save to Up Next', async data => {
      const latest = activeQueue();
      if (!dish && latest.length >= queueLimit) throw new Error('Up Next holds up to ' + queueLimit + ' dishes.');
      const recipe = byId('recipe', text(data, 'recipe'));
      if (!recipe) throw new Error('Choose a saved recipe.');
      const version = findVersion(recipe.data, text(data, 'version'));
      const next = { id: dish?.id ?? crypto.randomUUID(), date: text(data, 'date'), note: text(data, 'note'),
        selection: { recipeId: recipe.id, versionId: version.id, servings: number(data, 'servings') ?? version.servings } };
      await store!.saveQueue(dish ? latest.map(row => row.id === dish.id ? next : row) : [...latest, next]);
      plannerView = 'queue';
      navigate('Planner');
      message('Saved to Up Next.');
    });
  if (byId('recipe', picked.recipeId)) selectFields(dialog.querySelector('form')!, picked);
  else selectFields(dialog.querySelector('form')!);
}

async function moveQueuedDish(id: string, offset: number) {
  const queue = activeQueue();
  const index = queue.findIndex(dish => dish.id === id);
  const next = index + offset;
  if (index < 0 || next < 0 || next >= queue.length) return;
  [queue[index], queue[next]] = [queue[next], queue[index]];
  await store!.saveQueue(queue);
  render();
  app.querySelector<HTMLElement>('.queue-dish[data-id="' + id + '"] .queue-title')?.focus();
}

function restoreShoppingDraft() {
  if (!previousShopping) return;
  selection = previousShopping.selection;
  cupboards = previousShopping.cupboards;
  shopDestination = previousShopping.destination;
  previousShopping = null;
}

function openShoppingReview() {
  if (shopDestination === null) shopDestination = shoppingDestination()?.id ?? '';
  review = true;
  navigate('Shopping');
}

function planEditor(entry?: Entry<'plan'> & { data: ScheduledPlan }, date?: string) {
  const recipes = store!.all('recipe').slice().sort((a, b) => a.data.title.localeCompare(b.data.title));
  if (!recipes.length) { importEditor(); return; }
  const base = entry?.data;
  const picked = base?.selection ?? (recipeId
    ? { recipeId, versionId, servings: recipeServings }
    : { recipeId: recipes[0].id, versionId: recipes[0].data.preferred, servings: null });
  const defaultDate = base?.date || date || dateKey();
  editor(entry ? 'Edit planned dish' : 'Plan a dish', dateField(defaultDate)
    + '<label>Recipe<select name="recipe" data-change="plan-recipe-choice">' + recipes.map(row => option(row.id, row.data.title, picked.recipeId)).join('') + '</select></label>'
    + '<div class="form-grid"><label>Version<select name="version" data-change="plan-version"></select></label>'
    + '<label>Portions<input type="number" min="0.1" max="1000" step="any" name="servings"></label></div>'
    + '<label>Prep note<input name="note" maxlength="200" placeholder="Marinate the evening before" value="' + html(base?.note) + '"></label>'
    + '<label class="checkline"><input type="checkbox" name="weeklyTry"' + (base?.weeklyTry ? ' checked' : '') + '> New dish to try this week</label>'
    + (entry ? button('delete-plan', 'Remove from planner', 'quiet', actions(entry.id)) : ''), 'Save to planner', async data => {
      const value: ScheduledPlan = { date: text(data, 'date'), selection: { recipeId: text(data, 'recipe'), versionId: text(data, 'version'), servings: number(data, 'servings') },
        weeklyTry: data.has('weeklyTry'), note: text(data, 'note') };
      const week = weekOf(value.date);
      if (value.weeklyTry && store!.scheduledPlans().some(row => row.id !== entry?.id && row.data.weeklyTry && weekOf(row.data.date) === week)) {
        throw new Error('This week already has a new dish. Edit the current pick to clear it first.');
      }
      if (entry) await store!.update({ ...entry, data: value });
      else await store!.insert([draft('plan', value)]);
      mealWeek = week;
      plannerView = 'calendar';
      navigate('Planner');
      message('Saved to your planner.');
    });
  selectFields(dialog.querySelector('form')!, picked);
}

function signInScreen(reason = '') {
  progressSync?.close();
  progressSync = undefined;
  incomingProgress.clear();
  progressStatus = '';
  store = null;
  app.innerHTML = '<main class="auth-screen"><header class="auth-heading"><a class="brand" href="./"><span>' + icon('leaf') + '</span>FoodBank</a>'
    + themePicker() + '</header>'
    + '<section class="auth-panel"><div class="empty-icon">' + icon('shield') + '</div><h1>Sign in to your kitchen</h1>'
    + (setupError ? '<p>The hosted kitchen needs its Supabase connection before sign-in is available.</p>'
      : '<p>Use your FoodBank account to open your recipes and shopping lists.</p><form id="signin"><label>Email<input name="email" type="email" autocomplete="username" required></label>'
        + '<label>Password<input name="password" type="password" autocomplete="current-password" required></label>'
        + '<button type="submit" class="button primary">Sign in</button></form>')
    + '<p class="form-error" id="auth-error" role="alert">' + html(reason) + '</p></section></main>';
}

async function start() {
  if (setupError) { signInScreen(); return; }
  let cookingOwner = 'preview';
  if (localPreview) {
    store = new Store(null, null);
  } else if (client) {
    const { data: { session }, error } = await client.auth.getSession();
    if (error || !session) { signInScreen(error?.message); return; }
    const { data: { user }, error: userError } = await client.auth.getUser();
    if (userError || !user) { signInScreen('Your session expired. Sign in again.'); return; }
    account = user.email ?? 'Private account';
    cookingOwner = user.id;
    store = new Store(client, user.id);
  }
  try {
    await store?.load();
    cookingStorageKey = 'foodbank.cooking.v1.' + cookingOwner;
    savedCooks = readSavedCooks();
    shoppingStorageKey = 'foodbank.shopping.v1.' + cookingOwner;
    loadShoppingDraft();
    const remote = store?.progressRemote();
    if (remote) {
      const legacy = new Map<string, ProgressValue>(Object.entries(savedCooks).map(([id, progress]) => ['cook:' + id, JSON.stringify(progress)]));
      if (lastShoppingSnapshot) legacy.set('shopping', lastShoppingSnapshot);
      progressStatus = 'Checking saved progress…';
      progressSync = new ProgressSync(remote, 'foodbank.progress-sync.v1.' + cookingOwner, localStorage, legacy,
        (key, value, conflict) => incomingProgress.set(key, { value, conflict }),
        status => {
          progressStatus = status;
          const label = app.querySelector('.progress-status');
          if (label && label.textContent !== status) label.textContent = status;
        });
      // Apply before rendering the account to avoid an old local resume button.
      await refreshProgress(true);
    }
    const link = linkedRecipe(window.location.href);
    if (link && byId('recipe', link.id)) openRecipe(link.id, link.version);
    else {
      render();
      if (link) message('This recipe is unavailable in your kitchen.', true);
    }
  } catch (error) { signInScreen(errorText(error)); }
}

const ratingValues = Array.from({ length: 10 }, (_, index) => (10 - index) / 2);

function saveFoodLog(row: Entry<'recipe'>, version: Pick<Version, 'name'> & Partial<Pick<Version, 'id'>>, servings: number | null, previous?: CookNote) {
  const queued = previous ? [] : activeQueue().filter(dish => dish.selection.recipeId === row.id && dish.selection.versionId === version.id);
  const queuedId = queued.find(dish => dish.id === cookingQueueId)?.id ?? queued[0]?.id;
  const rating = String(previous?.rating ?? '');
  editor(previous ? 'Edit cooking entry' : 'Log cooking', '<p>' + html(row.data.title + ' · ' + version.name) + '</p>' + dateField(previous?.date)
    + '<label>Rating<select name="rating">' + option('', 'Unrated', rating)
    + ratingValues.map(value => option(String(value), value + ' out of 5 stars', rating)).join('') + '</select></label>'
    + (queuedId ? '<label class="checkline"><input type="checkbox" name="completeQueue" checked>Mark this dish done in Up Next</label>' : '')
    + '<label>Notes for next time<textarea rows="4" name="note" maxlength="2500" placeholder="How did it turn out?">'
    + html(previous?.note) + '</textarea></label>', previous ? 'Save changes' : 'Save cooking entry', async data => {
      const latest = byId('recipe', row.id);
      if (!latest) throw new Error('This recipe is no longer in your recipe book.');
      const value = Number(data.get('rating'));
      const entry: CookNote = {
        id: previous?.id ?? crypto.randomUUID(), date: text(data, 'date'), version: version.name, servings, note: text(data, 'note'),
        queueId: previous?.queueId ?? (data.has('completeQueue') ? queuedId : undefined),
        rating: ratingValues.includes(value) ? value : undefined,
      };
      const history = latest.data.history.slice();
      if (previous) {
        const index = history.findIndex(log => previous.id ? log.id === previous.id
          : !log.id && log.date === previous.date && log.version === previous.version && log.servings === previous.servings
            && log.note === previous.note && log.queueId === previous.queueId && log.rating === previous.rating);
        if (index === -1) throw new Error('This entry changed. Close and reopen it to edit the latest version.');
        history[index] = entry;
      } else history.unshift(entry);
      history.sort((a, b) => b.date.localeCompare(a.date));
      await store!.update({ ...latest, data: { ...latest.data, history } });
      if (!previous && cooking?.entry.id === row.id) {
        saveCook(row.id);
        stopCooking();
      }
      render();
      message(previous ? 'Cooking entry updated.' : 'Cooking entry saved.');
    });
}

function readSavedCooks(fallback: Record<string, CookProgress> = {}): Record<string, CookProgress> {
  try {
    const saved = JSON.parse(localStorage.getItem(cookingStorageKey) ?? '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch { return fallback; }
}

function cacheCook(id: string, progress?: CookProgress) {
  savedCooks = readSavedCooks(savedCooks);
  delete savedCooks[id];
  if (progress) savedCooks[id] = progress;
  try { localStorage.setItem(cookingStorageKey, JSON.stringify(savedCooks)); }
  catch { message('Cooking progress could not be saved on this device.', true); }
}

function saveCook(id: string, progress?: CookProgress) {
  const before = readSavedCooks()[id];
  const changed = (before ? JSON.stringify(before) : null) !== (progress ? JSON.stringify(progress) : null);
  if (changed && progress) progress.updatedAt = Date.now();
  cacheCook(id, progress);
  if (changed) queueProgress('cook:' + id, progress ? JSON.stringify(progress) : null);
}

function cookingVersion(entry: Entry<'recipe'>, progress?: CookProgress) {
  return entry.data.versions.find(version => version.id === progress?.versionId && version.steps.length);
}

function cookingSessions() {
  return Object.entries(savedCooks).reverse().sort(([, a], [, b]) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).flatMap(([id, progress]) => {
    const entry = byId('recipe', id);
    const version = entry && cookingVersion(entry, progress);
    return entry && version ? [{ entry, version, progress }] : [];
  });
}

async function copyToClipboard(label: string, value: string, messageText: string) {
  try {
    await navigator.clipboard.writeText(value);
    message(messageText);
  } catch {
    editor(label, '<label>' + html(label) + '<textarea rows="7" readonly>' + html(value) + '</textarea></label>', 'Done', () => {});
    dialog.querySelector('textarea')?.select();
  }
}

function ingredientSignature(version: Version, index: number) {
  const item = version.ingredients[index];
  return item ? JSON.stringify([item.name, item.amount, item.unit, item.note, item.optional]) : undefined;
}

function identifyCookSteps(version: Version, progress: CookProgress) {
  const step = version.steps[progress.step];
  if (!progress.stepId && step) progress.stepId = stepId(step, progress.step);
  progress.timers = Object.fromEntries(Object.entries(progress.timers).map(([key, end]) => {
    const index = Number(key);
    return [/^\d+$/.test(key) && version.steps[index] ? stepId(version.steps[index], index) : key, end];
  }));
}

function migrateCookSteps(id: string, previous: Version) {
  const progress = savedCooks[id];
  if (progress?.versionId !== previous.id) return;
  identifyCookSteps(previous, progress);
  saveCook(id, progress);
}

function setCookingState(entry: Entry<'recipe'>, version: Version, progress: CookProgress) {
  recipeId = entry.id;
  page = 'Recipes';
  versionId = version.id;
  recipeServings = progress.servings;
  cookingQueueId = progress.queueId;
  metricMode = progress.metric;
  if (linkedRecipe(window.location.href)) {
    window.history.replaceState(null, '', recipeLink(window.location.href, entry.id, version.id));
  }
  identifyCookSteps(version, progress);
  progress.step = resumeStep(version.steps, progress.step, progress.stepId);
  progress.stepId = stepId(version.steps[progress.step], progress.step);
  const signatures = version.ingredients.map((_, index) => ingredientSignature(version, index));
  progress.ready = Object.fromEntries(Object.entries(progress.ready).flatMap(([index, signature]) => {
    const first = signatures.indexOf(signature);
    const match = signatures[Number(index)] === signature ? Number(index) : first === signatures.lastIndexOf(signature) ? first : -1;
    return match < 0 ? [] : [[match, signature]];
  }));
  cooking = { entry, version, progress };
}

function beginCooking(entry: Entry<'recipe'>, version: Version, progress: CookProgress) {
  setCookingState(entry, version, progress);
  saveCook(entry.id, progress);
  render();
  window.scrollTo(0, 0);
  keepCookingScreenOn();
}

function keepCookingScreenOn() {
  const current = cooking;
  if (!current || document.hidden || !navigator.wakeLock || (wake && !wake.released) || wakeRequest === current) return;
  wakeRequest = current;
  void navigator.wakeLock.request('screen').then(lock => {
    if (cooking === current) wake = lock;
    else return lock.release();
  }).catch(() => { /* Screen wake locks are optional. */ }).finally(() => {
    if (wakeRequest === current) wakeRequest = null;
  });
}

function moveCookStep(step: number) {
  if (!cooking || !cooking.version.steps[step]) return;
  cooking.progress.step = step;
  cooking.progress.stepId = stepId(cooking.version.steps[step], step);
  saveCook(cooking.entry.id, cooking.progress);
  render();
  app.querySelector<HTMLElement>('#current-step')?.focus();
}

function stopCooking() {
  cooking = null;
  if (wake) void wake.release().catch(() => {});
  wake = undefined;
}

function fitRecipe(version: Version) {
  const needs = combineNeeds([{ source: '', version, scale: 1 }]).filter(row => row.measure && row.measure.amount > 0);
  if (!version.servings || !needs.length) { message('Add the recipe’s usual portions and measured ingredients first.', true); return; }
  const inputs = needs.map((need, i) => '<label>' + html(need.name) + '<small>Original recipe uses '
    + html(showAmount(need.measure!.amount, need.measure!.unit)) + '</small><input type="number" min="0" step="any" name="have-'
    + i + '" placeholder="Amount on hand' + (need.measure!.unit ? ' in ' + html(need.measure!.unit) : '') + '"></label>').join('');
  editor('Fit to what I have', '<p>Enter amounts only for the ingredients you’re checking.</p><div class="form-grid">' + inputs + '</div>',
    'Scale recipe', data => {
      const available: Record<string, number> = {};
      needs.forEach((row, i) => {
        const amount = number(data, 'have-' + i);
        if (amount !== null) available[row.key] = amount;
      });
      const limit = limitingScale(needs, available);
      if (!limit) throw new Error('Enter at least one amount.');
      if (!limit.scale) throw new Error(limit.ingredient + ' is needed. Add the shortage to shopping or use a version with a substitution.');
      recipeServings = version.servings! * limit.scale;
      render();
      message('Scaled to ' + showAmount(recipeServings) + ' portions · limited by ' + limit.ingredient + '.');
    });
}

async function confirmShopping() {
  await store!.load();
  if (!shoppingSave) {
    const destination = shoppingDestination();
    if (shopDestination && destination?.id !== shopDestination) {
      shopDestination = '';
      render();
      throw new Error('That shopping list is no longer active. Choose a destination and try again.');
    }
    const trip = destination ?? newShoppingTrip('Recipe shop', [...selection.values()]);
    const rows = shoppingNeeds().flatMap(need => {
      const amount = remainingAmount(need);
      if (amount !== null && amount <= 1e-9) return [];
      const measure = amount !== null && need.measure ? { ...need.measure, amount } : null;
      const id = crypto.randomUUID();
      return [draft('item', { name: need.name, measure, quantity: measure ? showAmount(measure.amount, measure.unit, measure.approximate) : '',
        sources: need.sources, checked: false, shopId: trip.id, shoppingBatches: [id] }, id)];
    });
    shoppingSave = { trip, rows, existing: !!destination };
    saveShoppingDraft();
  }
  const { trip, rows, existing } = shoppingSave;
  try {
    if (progressSync) {
      await progressSync.sync();
      if (incomingProgress.has('shopping') || progressSync.hasPending('shopping')) {
        throw new Error('Wait for the shopping draft to sync before saving this list.');
      }
    }
    if (rows.length && !existing && !byId('trip', trip.id)) await store!.insert([trip, ...rows]);
    if (rows.length && existing) {
      if (byId('trip', trip.id)?.data.finished !== undefined || !byId('trip', trip.id)) {
        throw new Error('The destination is no longer active. Reopen that list before adding the remaining groceries.');
      }
      for (const row of rows) {
        const items = store!.all('item').filter(item => item.data.shopId === trip.id);
        if (items.some(item => item.id === row.id || item.data.shoppingBatches?.includes(row.id))) continue;
        const match = items.map(item => ({ item, data: mergeGrocery(item.data, row.data) })).find(candidate => candidate.data);
        if (match?.data) await store!.update({ ...match.item, data: match.data });
        else await store!.insert([row]);
      }
    }
  } catch (error) {
    render();
    throw error;
  }
  shoppingSave = null;
  shopDestination = null;
  selection.clear();
  cupboards.clear();
  if (previousShopping) queueSelection.clear();
  restoreShoppingDraft();
  review = false;
  showFinishedShops = false;
  if (rows.length || existing) shopId = trip.id;
  navigate('Shopping');
  message(rows.length ? (existing ? 'Ingredients added to ' + trip.data.title + '.' : 'Shopping list created.') : 'You already have everything for these recipes.');
}

function refreshNeeds() {
  const host = app.querySelector('.review');
  if (host) host.innerHTML = '<h2>Check the cupboard</h2>' + shoppingNeeds().map(renderNeed).join('');
  const count = document.querySelector('#buy-count');
  if (count) count.textContent = buyCount();
}

const clickHandlers: Record<string, (target: HTMLElement, id: string) => unknown | Promise<unknown>> = {
  home: () => { if (cooking) stopCooking(); navigate('Recipes'); },
  nav: target => { if (cooking) stopCooking(); navigate(target.dataset.page as Page); },
  back: () => navigate('Recipes'),
  open: (_, id) => openRecipe(id),
  filter: target => { filter = target.dataset.filter as Filter; render(); },
  'reset-filters': () => { filter = 'All recipes'; query = ''; selectedTags = []; selectedSources = []; tagMatch = 'all'; quick = ''; recipeIngredients = []; recipeSort = ''; render(); },
  'cook-finder': target => {
    cookFinder = !cookFinder;
    target.setAttribute('aria-pressed', String(cookFinder));
    target.classList.toggle('selected', cookFinder);
    app.querySelector('#cook-finder')!.innerHTML = cookFinderPanel();
    refreshRecipeResults();
  },
  'cook-up-to-two': () => {
    cookMissing = 'up-to-2';
    const field = app.querySelector<HTMLSelectElement>('#cook-missing');
    if (field) { field.value = cookMissing; field.focus(); }
    refreshRecipeResults();
  },
  'have-ingredient': target => {
    changeOnHand(target.dataset.ingredient ?? '');
    app.querySelector<HTMLInputElement>('#cook-extra')?.focus();
  },
  'remove-on-hand': target => {
    changeOnHand(target.dataset.ingredient ?? '', true);
    app.querySelector<HTMLInputElement>('#cook-extra')?.focus();
  },
  'remove-ingredient-filter': target => {
    recipeIngredients = recipeIngredients.filter(name => name !== target.dataset.ingredient);
    refreshRecipeResults();
    app.querySelector<HTMLInputElement>('#recipe-ingredient')?.focus();
  },
  'filter-tags': () => recipeFilterEditor('tags'),
  'filter-source': () => recipeFilterEditor('source'),
  'clear-sources': () => {
    const form = app.querySelector<HTMLFormElement>('#search');
    if (form) readRecipeFilters(new FormData(form));
    selectedSources = [];
    refreshRecipeResults();
    app.querySelector<HTMLButtonElement>('[data-action="filter-source"]')?.focus();
  },
  'clear-tags': () => {
    const form = app.querySelector<HTMLFormElement>('#search');
    if (form) readRecipeFilters(new FormData(form));
    selectedTags = [];
    tagMatch = 'all';
    refreshRecipeResults();
    app.querySelector<HTMLButtonElement>('[data-action="filter-tags"]')?.focus();
  },
  import: importEditor,
  'write-recipe': () => recipeForm(),
  'import-select-all': () => { dialog.querySelectorAll<HTMLInputElement>('input[name="include"]:enabled').forEach(input => { input.checked = true; }); },
  'import-clear': () => { dialog.querySelectorAll<HTMLInputElement>('input[name="include"]:enabled').forEach(input => { input.checked = false; }); },
  'save-link': () => {
    const current = dialog.querySelector<HTMLInputElement>('input[name="link"]')?.value ?? '';
    const initial = makeRecipe({ title: 'Recipe to try', source: current });
    initial.title = '';
    recipeForm(undefined, false, initial);
  },
  examples: () => importPreview(examples.map((example, index) => makeRecipe({ ...example, source: 'https://example.com/foodbank-sample-' + index }))),
  'close-dialog': () => { dialog.close(); },
  'edit-recipe': () => { const row = byId('recipe', recipeId); if (row) recipeForm(row); },
  'edit-recipe-notes': () => {
    const row = byId('recipe', recipeId);
    if (!row) return;
    editor('Recipe notes', notesField(row.data.notes), 'Save notes', async data => {
      await store!.update({ ...row, data: { ...row.data, notes: text(data, 'notes') || undefined } });
      render();
      dialog.close();
      app.querySelector<HTMLButtonElement>('[data-action="edit-recipe-notes"]')?.focus();
      message('Recipe notes saved.');
    });
  },
  'edit-instructions': () => {
    const row = byId('recipe', recipeId);
    if (!row) return;
    const version = findVersion(row.data, versionId);
    const steps = stepEditor(version);
    editor('Edit instructions', '<p>' + html(version.name) + '</p>' + steps.body, 'Save instructions', async (_, form) => {
      const updated = { ...version, steps: steps.read(form) };
      const versions = row.data.versions.map(item => item.id === version.id ? updated : item);
      await store!.update({ ...row, data: { ...row.data, versions } });
      migrateCookSteps(row.id, version);
      render();
      dialog.close();
      app.querySelector<HTMLButtonElement>('[data-action="edit-instructions"]')?.focus();
      message('Instructions saved.');
    });
    steps.bind(dialog.querySelector('form')!);
  },
  'print-recipe': () => window.print(),
  'copy-recipe-link': () => {
    const entry = byId('recipe', recipeId);
    if (entry) return copyToClipboard('Recipe link', recipeLink(window.location.href, entry.id, versionId), 'Private recipe link copied.');
  },
  'new-version': () => { const row = byId('recipe', recipeId); if (row) recipeForm(row, true); },
  compare: () => {
    const row = byId('recipe', recipeId);
    if (!row) return;
    const [original] = row.data.versions;
    const current = findVersion(row.data, versionId);
    const comparison = current.id === original.id ? row.data.versions.find(version => version.id !== original.id)! : current;
    editor('Compare versions', '<div class="form-grid comparison">' + [original, comparison].map(version =>
      '<section><h3>' + html(version.name) + '</h3>' + times(version) + '<ul>'
      + version.ingredients.map(item => '<li>' + html([scaledIngredient(item, 1, false).quantity, item.name].filter(Boolean).join(' ')) + '</li>').join('')
      + '</ul></section>').join('') + '</div>', 'Done', () => {});
  },
  'star-version': async () => {
    const row = byId('recipe', recipeId);
    if (!row || row.data.preferred === versionId) return;
    await store!.update({ ...row, data: { ...row.data, preferred: versionId } });
    render();
    message('Preferred version saved.');
  },
  favorite: async (_, id) => { await toggleRecipe(id || recipeId, 'favorite'); },
  shortlist: async (_, id) => { await toggleRecipe(id || recipeId, 'shortlist'); },
  units: () => { metricMode = !metricMode; render(); },
  'reset-servings': () => {
    const row = byId('recipe', recipeId);
    if (!row) return;
    const { servings } = findVersion(row.data, versionId);
    if (servings) updateRecipeServings(servings);
  },
  fit: () => { const row = byId('recipe', recipeId); if (row) fitRecipe(findVersion(row.data, versionId)); },
  made: (_, id) => {
    const row = cooking?.entry ?? byId('recipe', id || recipeId);
    if (!row) return;
    const version = cooking?.version ?? findVersion(row.data, id ? undefined : versionId);
    const servings = cooking ? cooking.progress.servings : id ? version.servings : recipeServings ?? version.servings;
    saveFoodLog(row, version, servings);
  },
  'edit-cook-log': target => {
    const row = byId('recipe', recipeId);
    const log = row?.data.history[Number(target.dataset.log)];
    if (row && log) saveFoodLog(row, { name: log.version }, log.servings, log);
  },
  'pin-cook-note': async target => {
    const row = byId('recipe', recipeId);
    const note = row?.data.history[Number(target.dataset.log)]?.note.trim();
    if (!row || !note) return;
    const existing = row.data.notes?.trim() ?? '';
    if (('\n\n' + existing + '\n\n').includes('\n\n' + note + '\n\n')) {
      message('This note is already in your recipe notes.');
      return;
    }
    const notes = [existing, note].filter(Boolean).join('\n\n');
    if (notes.length > 10000) throw new Error('Shorten your recipe notes before pinning another entry.');
    await store!.update({ ...row, data: { ...row.data, notes } });
    render();
    app.querySelector<HTMLButtonElement>('[data-action="edit-recipe-notes"]')?.focus();
    message('Pinned to recipe notes.');
  },
  addshop: (_, id) => {
    if (shoppingSave || previousShopping) { navigate('Shopping'); return; }
    const row = byId('recipe', id || recipeId);
    if (!row) return;
    const isOpen = row.id === recipeId;
    const version = findVersion(row.data, isOpen ? versionId : undefined);
    const before = shoppingNeeds();
    selection.set(row.id, { recipeId: row.id, versionId: version.id, servings: isOpen ? recipeServings ?? version.servings : version.servings });
    refreshCupboardChecks(before);
    render();
    message(row.data.title + ' selected for shopping.');
  },
  'choose-recipes': chooseRecipes,
  'goto-review': openShoppingReview,
  'cancel-review': () => {
    review = false;
    if (previousShopping) { plannerView = 'queue'; navigate('Planner'); }
    else render();
  },
  'discard-review': () => editor('Discard shopping review?', '<p>This clears the selected recipes and cupboard checks for this draft.</p>', 'Discard draft', () => {
    selection.clear();
    cupboards.clear();
    shopDestination = null;
    restoreShoppingDraft();
    review = false;
    render();
  }),
  'remove-selection': (_, id) => {
    const before = shoppingNeeds();
    selection.delete(id);
    refreshCupboardChecks(before);
    if (previousShopping) {
      queueSelection.delete(id);
      if (!selection.size) {
        shopDestination = null;
        restoreShoppingDraft();
        review = false;
        plannerView = 'queue';
        navigate('Planner');
        return;
      }
    }
    if (!selection.size) { cupboards.clear(); shopDestination = null; review = false; }
    render();
  },
  'confirm-shop': confirmShopping,
  'copy-shopping': () => {
    const trip = byId('trip', shopId);
    const pending = store!.all('item').filter(row => row.data.shopId === shopId && !row.data.checked)
      .sort((a, b) => a.data.name.localeCompare(b.data.name));
    if (trip && pending.length) return copyToClipboard('Shopping list', shoppingText(trip.data.title, pending), 'Shopping list copied.');
  },
  'undo-grocery': async () => {
    const previous = undoGrocery;
    if (!previous) return;
    const row = byId('item', previous.id);
    if (!row || row.revision !== previous.revision || byId('trip', row.data.shopId)?.data.finished) {
      message('This item has changed. Check the current shopping list.', true);
      return;
    }
    await store!.update({ ...row, data: { ...row.data, checked: false } });
    render();
    app.querySelector<HTMLInputElement>('.shop-aisle [data-id="' + row.id + '"] input')?.focus({ preventScroll: true });
    message(row.data.name + ' returned to the list.');
  },
  'active-shops': () => { showFinishedShops = false; boughtOpen = false; render(); },
  'finished-shops': () => { showFinishedShops = true; boughtOpen = false; render(); },
  'finish-shop': async () => {
    const trip = byId('trip', shopId);
    if (!trip || trip.data.finished) return;
    if (shoppingSave?.trip.id === trip.id) throw new Error('Finish saving the groceries before closing this list.');
    const left = store!.all('item').filter(row => row.data.shopId === trip.id && !row.data.checked).length;
    const finish = async () => {
      await store!.update({ ...trip, data: { ...trip.data, finished: dateKey() } });
      showFinishedShops = true;
      render();
      message('List moved to Finished.');
    };
    if (left) editor('Finish this list?', '<p>' + left + (left === 1 ? ' item is' : ' items are')
      + ' still unchecked. You can reopen the list from Finished.</p>', 'Finish list', finish);
    else await finish();
  },
  'reopen-shop': async () => {
    const trip = byId('trip', shopId);
    if (!trip?.data.finished) return;
    const { finished, ...data } = trip.data;
    await store!.update({ ...trip, data });
    showFinishedShops = false;
    render();
    message('List reopened.');
  },
  'new-trip': () => editor('New shopping list', '<label>List name<input name="title" value="Groceries" required maxlength="120"></label>', 'Create list', async data => {
    const title = text(data, 'title');
    if (!title) throw new Error('Enter a name for the list.');
    const trip = newShoppingTrip(title);
    await store!.insert([trip]);
    showFinishedShops = false;
    boughtOpen = false;
    shopId = trip.id;
    render();
  }),
  'edit-item': (_, id) => {
    const row = byId('item', id);
    if (!row) return;
    editor('Edit grocery item', catalogueField('edit-grocery-name', 'Item', 'name', row.data.name)
    + '<label>Amount<input name="quantity" maxlength="80" value="' + html(row.data.quantity) + '"></label>'
    + button('remove-item', 'Remove item', 'quiet', actions(id)), 'Save item', async data => {
    const name = canonicalIngredient(text(data, 'name'));
    if (!name) throw new Error('Enter an item name.');
    const quantity = text(data, 'quantity');
    const measure = name === row.data.name && quantity === row.data.quantity ? row.data.measure : undefined;
    await store!.update({ ...row, data: { ...row.data, name, quantity, measure } });
    render();
    });
  },
  'remove-item': async (_, id) => { const row = byId('item', id); if (row) await store!.remove(row); dialog.close(); render(); },
  'add-staple': () => editor('Add a staple', catalogueField('staple-name', 'Ingredient', 'name', '', 'Search or enter an ingredient')
    + '<label>How much is left?<select name="status"><option>Low</option><option selected>Medium</option><option>Plenty</option></select></label>',
    'Save staple', async data => {
      const name = canonicalIngredient(text(data, 'name'));
      if (!name) throw new Error('Enter an ingredient name.');
      if (store!.all('staple').some(row => foodKey(row.data.name) === foodKey(name))) throw new Error('This staple is already saved.');
      await store!.insert([draft('staple', { name, status: text(data, 'status') as 'Low' | 'Medium' | 'Plenty' })]);
      render();
    }),
  'remove-staple': async (_, id) => { const row = byId('staple', id); if (row) await store!.remove(row); render(); },
  'plan-recipe': target => planEditor(undefined, target.dataset.date),
  'edit-plan': (_, id) => planEditor(store!.scheduledPlans().find(row => row.id === id)),
  'queue-view': () => { plannerView = 'queue'; render(); },
  'return-queue': () => { plannerView = 'queue'; navigate('Planner'); },
  'calendar-view': () => { plannerView = 'calendar'; render(); },
  'queue-add': () => queueEditor(),
  'queue-recipe': (_, id) => queueEditor(undefined, id || recipeId),
  'queue-edit': (_, id) => { const dish = activeQueue().find(row => row.id === id); if (dish) queueEditor(dish); },
  'queue-remove': async (_, id) => {
    await store!.saveQueue(activeQueue().filter(dish => dish.id !== id));
    queueSelection.delete(id);
    dialog.close(); render();
  },
  'queue-open': (_, id) => {
    const dish = activeQueue().find(row => row.id === id);
    if (!dish) return;
    openRecipe(dish.selection.recipeId, dish.selection.versionId);
    cookingQueueId = id;
    recipeServings = dish.selection.servings;
    render();
  },
  'queue-up': (_, id) => moveQueuedDish(id, -1),
  'queue-down': (_, id) => moveQueuedDish(id, 1),
  'queue-all': () => { for (const dish of activeQueue()) if (byId('recipe', dish.selection.recipeId)) queueSelection.add(dish.id); render(); },
  'queue-clear': () => { queueSelection.clear(); render(); },
  'queue-shop': () => {
    if (shoppingSave || previousShopping) { review = true; navigate('Shopping'); return; }
    const picked = activeQueue().filter(dish => queueSelection.has(dish.id) && byId('recipe', dish.selection.recipeId));
    if (!picked.length) return;
    previousShopping = { selection, cupboards, destination: shopDestination };
    selection = new Map(picked.map(dish => [dish.id, { ...dish.selection }]));
    cupboards = new Map();
    shopDestination = '';
    review = true;
    navigate('Shopping');
  },
  'delete-plan': async (_, id) => { const row = byId('plan', id); if (row) await store!.remove(row); dialog.close(); render(); },
  'previous-week': () => { mealWeek = shiftDate(mealWeek, -7); render(); },
  'next-week': () => { mealWeek = shiftDate(mealWeek, 7); render(); },
  'this-week': () => { mealWeek = weekOf(dateKey()); render(); },
  'shop-week': () => {
    if (shoppingSave || previousShopping) { review = true; navigate('Shopping'); return; }
    shopDestination = null;
    const before = shoppingNeeds();
    const rows = store!.scheduledPlans().filter(row => row.data.date >= mealWeek && row.data.date <= shiftDate(mealWeek, 6));
    for (const row of rows) selection.set(row.id, { ...row.data.selection });
    refreshCupboardChecks(before);
    openShoppingReview();
  },
  'start-cook': () => {
    const entry = byId('recipe', recipeId);
    if (!entry) return;
    const version = findVersion(entry.data, versionId);
    if (!version.steps.length) return;
    const progress = { versionId: version.id, servings: recipeServings ?? version.servings,
      step: 0, ready: {}, timers: {}, queueId: cookingQueueId, metric: metricMode };
    const reminders = prepReminders(version, true);
    if (!reminders) return beginCooking(entry, version, progress);
    editor('Before you start', reminders, 'Start cooking now', () => {
      dialog.close();
      return beginCooking(entry, version, progress);
    });
  },
  'resume-cook': (_, id) => {
    const entry = byId('recipe', id || recipeId);
    if (!entry) return;
    const progress = savedCooks[entry.id];
    const version = cookingVersion(entry, progress);
    if (version) {
      if (dialog.open) dialog.close();
      if (cooking) stopCooking();
      return beginCooking(entry, version, progress);
    }
  },
  'switch-cook': () => {
    const sessions = cookingSessions().filter(({ entry }) => cooking?.entry.id !== entry.id);
    if (!sessions.length) return;
    editor('Cooks in progress', '<div class="choice-list">' + sessions.map(({ entry, version, progress }) =>
      '<div class="cook-choice" ' + actions(entry.id) + '><div><strong>' + html(entry.data.title) + '</strong><p>'
      + html(version.name) + ' · Step ' + (resumeStep(version.steps, progress.step, progress.stepId) + 1)
      + ' of ' + version.steps.length + '</p></div>' + button('resume-cook', 'Resume', '', 'aria-label="Resume '
        + html(entry.data.title) + '"') + '</div>').join('') + '</div>', 'Done', () => {}, false);
  },
  'discard-cook': () => {
    const id = recipeId;
    editor('Discard cooking progress?', '<p>This clears the saved step, ingredient checks, and timers for this cook.</p>', 'Discard progress', () => {
      saveCook(id);
      render();
    });
  },
  'stop-cook': () => { stopCooking(); render(); window.scrollTo(0, 0); },
  'next-step': () => { if (cooking) moveCookStep(cooking.progress.step + 1); },
  'previous-step': () => { if (cooking) moveCookStep(cooking.progress.step - 1); },
  'start-timer': () => {
    if (!cooking) return;
    const { entry, progress, version } = cooking;
    const minutes = cooking.version.steps[progress.step].minutes;
    if (!minutes) return;
    progress.timers[stepId(version.steps[progress.step], progress.step)] = Date.now() + minutes * 60_000;
    saveCook(entry.id, progress);
    render();
    app.querySelector<HTMLButtonElement>('[data-action="start-timer"]')?.focus();
  },
  'stop-timer': (_, id) => {
    if (!cooking) return;
    delete cooking.progress.timers[id];
    saveCook(cooking.entry.id, cooking.progress);
    render();
  },
  backup: () => editor('Export kitchen', '<p>Download a JSON backup of your recipes and versions, cooking notes, staples, plans, and shopping lists.</p>'
    + '<p>The file contains your private kitchen data. Keep it somewhere you trust.</p>', 'Download JSON', () => {
    const file = new Blob([JSON.stringify({ format: 'foodbank-backup-v1', entries: store!.entries }, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = 'foodbank-' + dateKey() + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }),
  'restore-backup': restoreBackup,
  signout: async () => {
    await progressSync?.sync();
    const { error } = await client!.auth.signOut();
    if (error) throw error;
    stopCooking();
    selection.clear();
    cupboards.clear();
    previousShopping = null;
    shoppingSave = null;
    shoppingStorageKey = '';
    lastShoppingSnapshot = null;
    shopDestination = null;
    review = false;
    queueSelection.clear();
    savedCooks = {};
    cookingStorageKey = '';
    recipeId = '';
    shopId = '';
    cookFinder = false;
    cookMissing = 'up-to-2';
    extraIngredients = [];
    signInScreen();
  },
};

async function toggleRecipe(id: string, field: 'favorite' | 'shortlist') {
  const entry = byId('recipe', id);
  if (!entry) return;
  await store!.update({ ...entry, data: { ...entry.data, [field]: !entry.data[field] } });
  render();
}

document.addEventListener('click', async event => {
  const target = (event.target as HTMLElement).closest<HTMLElement>('[data-action]');
  if (!target) return;
  const action = target.dataset.action!;
  const handler = clickHandlers[action];
  if (!handler) return;
  event.preventDefault();
  if (busy || !store) return;
  busy = true;
  try { await handler(target, target.closest<HTMLElement>('[data-id]')?.dataset.id ?? ''); }
  catch (error) {
    const line = dialog.open ? dialog.querySelector('.form-error') : null;
    if (line) line.textContent = errorText(error);
    else message(errorText(error), true);
  } finally {
    busy = false;
    if (incomingProgress.size) void refreshProgress();
  }
});

document.addEventListener('submit', async event => {
  const form = event.target as HTMLFormElement;
  event.preventDefault();
  if (busy) return;
  const data = new FormData(form);
  if (form.id === 'search') {
    const field = form.querySelector<HTMLInputElement>('#recipe-ingredient')!;
    const added = document.activeElement === field && addIngredientFilter(field);
    if (readRecipeFilters(data) || added) refreshRecipeResults();
    return;
  }
  if (form.id === 'cook-on-hand') {
    changeOnHand(text(data, 'ingredient'));
    form.reset();
    form.querySelector('input')?.focus();
    return;
  }
  busy = true;
  const submit = form.querySelector<HTMLButtonElement>('button[type=submit]');
  if (submit) submit.disabled = true;
  try {
    if (form.id === 'signin' && client) {
      const { error } = await client.auth.signInWithPassword({ email: text(data, 'email'), password: String(data.get('password') ?? '') });
      if (error) throw error;
      await start();
    } else if (form.id === 'quick-grocery' && store) {
      const name = text(data, 'name');
      if (!name) throw new Error('Enter an item name.');
      const ingredient = parseIngredient(name);
      const trip = activeShoppingList(shopId) ?? newShoppingTrip('Groceries');
      const item = draft('item', { name: canonicalIngredient(ingredient.amount === null ? name : ingredient.name),
        quantity: ingredient.amount === null ? '' : showAmount(ingredient.amount, ingredient.unit), sources: [], checked: false, shopId: trip.id });
      await store.insert(trip.revision ? [item] : [trip, item]);
      shopId = trip.id;
      showFinishedShops = false;
      render();
      message('Added ' + item.data.name + '.');
      document.querySelector<HTMLInputElement>('#grocery-name')?.focus();
    } else if (dialog.contains(form) && editorSubmit) {
      const result = await editorSubmit(data, form);
      if (result !== false && dialog.open && dialog.contains(form)) dialog.close();
    }
  } catch (error) {
    const errorLine = form.querySelector('.form-error') ?? app.querySelector('#auth-error');
    if (errorLine) errorLine.textContent = errorText(error);
    else message(errorText(error), true);
  } finally {
    busy = false;
    if (submit) submit.disabled = false;
    if (incomingProgress.size) void refreshProgress();
  }
});

document.addEventListener('toggle', event => {
  const target = event.target;
  if (target instanceof HTMLDetailsElement && target.matches('.bought-list') && !showFinishedShops) boughtOpen = target.open;
}, true);

function updateBuyRow(field: HTMLInputElement) {
  const row = field.closest<HTMLElement>('[data-key]');
  if (!row) return;
  const key = row.dataset.key!;
  const current = cupboards.get(key) ?? { enough: false, amount: '' };
  if (field.dataset.change === 'enough') {
    current.enough = field.checked;
    const amount = row.querySelector<HTMLInputElement>('[data-change=onhand]');
    if (amount) amount.disabled = current.enough;
  } else current.amount = field.value;
  cupboards.set(key, current);
  saveShoppingDraft();
  const need = shoppingNeeds().find(entry => entry.key === key);
  const result = row.querySelector('[data-buy]');
  if (need && result) result.textContent = buyLabel(need);
  const total = document.querySelector('#buy-count');
  if (total) total.textContent = buyCount();
}

document.addEventListener('input', event => {
  const field = event.target;
  if (field instanceof HTMLInputElement && field.form?.id === 'search'
    && field.name === 'query'
    && !(event as InputEvent).isComposing) {
    if (readRecipeFilters(new FormData(field.form))) refreshRecipeResults();
  }
  if (field instanceof HTMLInputElement && field.dataset.change === 'onhand') updateBuyRow(field);
  if (field instanceof HTMLInputElement && field.hasAttribute('data-tag-search')) {
    const query = labelKey(field.value);
    const choices = Array.from(dialog.querySelectorAll<HTMLElement>('[data-tag-option]'));
    for (const choice of choices) choice.hidden = !labelKey(choice.textContent ?? '').includes(query);
    dialog.querySelector<HTMLElement>('[data-tag-empty]')!.hidden = choices.some(choice => !choice.hidden);
  }
});

document.addEventListener('change', async event => {
  const field = event.target as HTMLInputElement | HTMLSelectElement;
  if (field.id === 'theme') {
    syncTheme(field.value);
    try { localStorage.setItem('foodbank-theme', field.value); } catch { /* Keep the choice for this page. */ }
    return;
  }
  if (!store || busy) return;
  if (field.id === 'cook-missing') { cookMissing = field.value; refreshRecipeResults(); return; }
  if (field.form?.id === 'search') {
    const added = field instanceof HTMLInputElement && field.name === 'ingredient' && addIngredientFilter(field);
    if (readRecipeFilters(new FormData(field.form)) || added) refreshRecipeResults();
    return;
  }
  const recipeFilter = field.form?.dataset.recipeFilter;
  if (recipeFilter && (field.name === 'choices' || field.name === 'match')) {
    const data = new FormData(field.form!);
    const picked = data.getAll('choices').map(String);
    if (recipeFilter === 'source') selectedSources = picked;
    else {
      selectedTags = picked;
      tagMatch = data.get('match') === 'any' ? 'any' : 'all';
    }
    refreshRecipeResults();
    return;
  }
  const action = field.dataset.change ?? field.id;
  const id = field.closest<HTMLElement>('[data-id]')?.dataset.id ?? '';
  try {
    if (action === 'version') { openRecipe(recipeId, field.value); return; }
    if (action === 'queue-check') {
      if ((field as HTMLInputElement).checked) queueSelection.add(id);
      else queueSelection.delete(id);
      const count = activeQueue().filter(dish => queueSelection.has(dish.id) && byId('recipe', dish.selection.recipeId)).length;
      const reviewButton = app.querySelector<HTMLButtonElement>('[data-action="queue-shop"]');
      if (reviewButton) { reviewButton.disabled = !count; reviewButton.textContent = 'Review selected (' + count + ')'; }
      return;
    }
    if (action === 'servings') {
      const value = parseAmount(field.value);
      if (value && value > 0 && value <= 1000) updateRecipeServings(value);
      else field.value = String(recipeServings ?? '');
      return;
    }
    if (action === 'trip-picker') { shopId = field.value; boughtOpen = false; render(); return; }
    if (action === 'shop-destination') { shopDestination = field.value; render(); return; }
    if (action === 'cook-step') { moveCookStep(Number(field.value)); return; }
    if (action === 'cook-ingredient' && cooking && field instanceof HTMLInputElement) {
      const index = Number(field.value);
      const signature = ingredientSignature(cooking.version, index);
      if (field.checked && signature !== undefined) cooking.progress.ready[index] = signature;
      else delete cooking.progress.ready[index];
      saveCook(cooking.entry.id, cooking.progress);
      app.querySelector('#cook-ready-count')!.textContent = cookReadyCount();
      return;
    }
    if (action === 'enough' || action === 'onhand') {
      updateBuyRow(field as HTMLInputElement); return;
    }
    if (action === 'selection-version' || action === 'selection-servings') {
      const value = selection.get(id);
      if (!value) return;
      const before = shoppingNeeds();
      if (action === 'selection-version') {
        value.versionId = field.value;
        value.servings = findVersion(byId('recipe', value.recipeId)!.data, field.value).servings;
        const input = field.closest('.shop-selection')?.querySelector<HTMLInputElement>('input');
        if (input) { input.disabled = !value.servings; input.value = String(value.servings ?? ''); }
      } else {
        const servings = parseAmount(field.value);
        if (servings && servings > 0 && servings <= 1000) value.servings = servings;
        field.value = String(value.servings ?? '');
      }
      refreshCupboardChecks(before);
      saveShoppingDraft();
      refreshNeeds(); return;
    }
    if (action === 'plan-recipe-choice') { selectFields(field.form!); return; }
    if (action === 'plan-version') {
      const form = field.form!;
      const recipe = byId('recipe', (form.elements.namedItem('recipe') as HTMLSelectElement).value);
      if (recipe) selectFields(form, { recipeId: recipe.id, versionId: field.value, servings: null });
      return;
    }
    if (action === 'grocery-checked' || action === 'stock') {
      busy = true;
      if (action === 'grocery-checked') {
        const row = byId('item', id);
        if (!row) return;
        const inputs = [...app.querySelectorAll<HTMLInputElement>('.shop-aisle input[data-change="grocery-checked"]')];
        const index = inputs.indexOf(field as HTMLInputElement);
        const checked = (field as HTMLInputElement).checked;
        if (row?.data.checked) boughtOpen = true;
        await store.update({ ...row, data: { ...row.data, checked } });
        render();
        const remaining = app.querySelectorAll<HTMLInputElement>('.shop-aisle input[data-change="grocery-checked"]');
        const next = checked ? remaining[Math.min(index, remaining.length - 1)] :
          app.querySelector<HTMLInputElement>('.shop-aisle [data-id="' + row.id + '"] input');
        (next ?? app.querySelector<HTMLElement>('[data-action="finish-shop"]'))?.focus({ preventScroll: true });
        if (checked) message(row.data.name + ' picked up.', false, byId('item', row.id));
        return;
      } else {
        const row = byId('staple', id);
        if (row) await store.update({ ...row, data: { ...row.data, status: field.value as 'Low' | 'Medium' | 'Plenty' } });
      }
      render();
    }
  } catch (error) { message(errorText(error), true); render(); }
  finally { busy = false; }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    keepCookingScreenOn();
    void refreshProgress();
  }
  if (!store || document.hidden || dialog.open || cooking || review || busy || selection.size) return;
  const current = store;
  void current.load().then(() => { if (store === current && !dialog.open && !busy) render(); })
    .catch(error => message(errorText(error), true));
});
window.addEventListener('online', () => void refreshProgress());
window.addEventListener('focus', () => void refreshProgress());
window.setInterval(() => { if (!document.hidden) void refreshProgress(); }, 5000);
window.setInterval(updateTimers, 1000);
void start().catch(error => signInScreen(errorText(error)));
