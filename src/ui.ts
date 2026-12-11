import { dateKey, findVersion, safeLink, totalTime, youtubeLink, type Recipe, type Version } from './model.ts';

export function html(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

const paths = {
  book: '<path d="M4 19V5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0 0 4h14M8 7h8m-8 4h6"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4m8-4v4M3 10h18m-13 5h2m4 0h2"/>',
  basket: '<path d="M2 10h20l-3 10H5L2 10Zm5 0 4-6m6 6-4-6m-3 9v4m4-4v4"/>',
  jar: '<path d="M6 4h12v3H6zm1 3v3l-2 3v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6l-2-3V7M8 14h8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  star: '<path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z"/>',
  heart: '<path d="M20.8 5.8a5 5 0 0 0-7 0L12 7.5l-1.8-1.7a5 5 0 0 0-7.1 7.1L12 22l8.8-9.1a5 5 0 0 0 0-7.1Z"/>',
  bookmark: '<path d="M6 4h12v16l-6-4-6 4z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  back: '<path d="m14 6-6 6 6 6"/>',
  search: '<circle cx="10" cy="10" r="5.5"/><path d="m14 14 5 5"/>',
  shield: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  edit: '<path d="m4 16-1 5 5-1L20 8l-4-4L4 16Zm9-9 4 4"/>',
  leaf: '<path d="M4 19c4-6 9-9 15-13M5 14c0-6 5-10 15-10 0 9-3 14-10 14H5v-4Z"/>',
};
export function icon(name: keyof typeof paths, active = false) {
  return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="' + (active ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' + paths[name] + '</svg>';
}

export function ratingStars(rating: number) {
  const stars = Array.from({ length: 5 }, (_, index) => {
    const fill = rating - index;
    if (fill >= 1) return '<span>' + icon('star', true) + '</span>';
    return '<span>' + icon('star') + (fill === 0.5 ? '<span class="half-star">' + icon('star', true) + '</span>' : '') + '</span>';
  }).join('');
  return '<span class="rating" role="img" aria-label="' + rating + ' out of 5 stars"><span class="rating-stars" aria-hidden="true">'
    + stars + '</span><span aria-hidden="true">' + rating + '/5</span></span>';
}

export function button(action: string, label: string, style = '', attributes = '') {
  return '<button type="button" class="button ' + style + '" data-action="' + html(action) + '" ' + attributes + '>' + label + '</button>';
}

export function toggle(action: string, symbol: 'star' | 'heart' | 'bookmark', label: string, active: boolean) {
  return button(action, icon(symbol, active), 'icon-button', 'title="' + html(label) + '" aria-label="' + html(label) + '" aria-pressed="' + active + '"');
}

export function option(value: string, text: string, selected?: string) {
  return '<option value="' + html(value) + '"' + (value === selected ? ' selected' : '') + '>' + html(text) + '</option>';
}

export function versionOptions(recipe: Recipe, selected?: string) {
  return recipe.versions.map(version => option(version.id, version.name + (version.id === recipe.preferred ? ' (preferred)' : ''), selected ?? findVersion(recipe).id)).join('');
}

export function dateLabel(key: string, full = false) {
  return new Intl.DateTimeFormat(undefined, full ? { weekday: 'short', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short' }).format(new Date(key + 'T12:00:00'));
}

export function actions(id: string) {
  return 'data-id="' + html(id) + '"';
}

export function times(version: Version) {
  const values = [['Prep', version.prep], ['Cook', version.cook], ['Total', totalTime(version)]] as const;
  return '<dl class="times">' + values.map(([label, time]) => '<div><dt>' + label + '</dt><dd>' + (time === null ? '—' : html(time) + ' min') + '</dd></div>').join('') + '</dl>';
}

export function sourceAnchor(source: string) {
  const safe = safeLink(source);
  return safe ? '<a href="' + html(safe) + '" target="_blank" rel="noopener noreferrer">Original recipe ↗</a>' : '';
}

export function videoAnchor(video?: string) {
  const url = youtubeLink(video ?? '');
  return url ? '<a href="' + html(url) + '" target="_blank" rel="noopener noreferrer">Watch on YouTube ↗</a>' : '';
}

export function dateField(value = dateKey()) {
  return '<label>Date<input name="date" type="date" required value="' + html(value) + '"></label>';
}

export const examples = [
  { title: 'Tomato and garlic pasta', servings: 2, prep: 10, cook: 20, tags: ['Pasta', 'Vegetarian', 'Weeknight'],
    ingredients: ['200 g pasta', '2 cloves garlic', '1 onion', '400 g crushed tomatoes', '1 tbsp olive oil'],
    steps: [
      { text: 'Cook the pasta following the package directions.', uses: [{ ingredient: 0 }] },
      { text: 'Gently cook the chopped onion and garlic in olive oil until softened.', uses: [{ ingredient: 1 }, { ingredient: 2 }, { ingredient: 4 }] },
      { text: 'Stir in the tomatoes. Simmer for 15 minutes, then toss with the pasta.', minutes: 15, uses: [{ ingredient: 3 }] }
    ] },
  { title: 'Lemon chickpea salad', servings: 2, prep: 15, cook: 0, tags: ['Chickpeas', 'Serve cold', 'No cook'],
    ingredients: ['1 can chickpeas', '1 onion', '1 lemon', '2 tbsp olive oil', '1 handful parsley'],
    steps: ['Drain the chickpeas and finely chop the onion and parsley.', 'Toss with lemon juice and olive oil.'] },
];
