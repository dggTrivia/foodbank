import { suggestIngredients } from './catalogue.ts';
import { parseIngredient } from './quantities.ts';
import { html } from './ui.ts';

export function catalogueField(id: string, label: string, mode: 'grocery' | 'name' | 'filter', value = '', placeholder = '') {
  return '<div class="catalogue-field"><label for="' + id + '"' + (mode === 'grocery' ? ' class="sr-only"' : '') + '>' + label + '</label>'
    + '<input id="' + id + '" name="' + (mode === 'filter' ? 'ingredient' : 'name') + '" maxlength="120" autocomplete="off"'
    + ' role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="' + id + '-suggestions"'
    + ' data-catalogue="' + mode + '" placeholder="' + html(placeholder) + '" value="' + html(value) + '"' + (mode === 'filter' ? '' : ' required') + '>'
    + '<div id="' + id + '-suggestions" class="catalogue-suggestions" role="listbox" aria-label="Ingredient suggestions" hidden></div></div>';
}

export function initCatalogueFields(savedNames: () => string[]) {
  const activeInput = (target: EventTarget | null) => target instanceof HTMLInputElement && target.dataset.catalogue ? target : null;
  const popup = (input: HTMLInputElement) => input.nextElementSibling as HTMLElement;
  const options = (input: HTMLInputElement) => Array.from(popup(input).querySelectorAll<HTMLElement>('[role=option]'));
  let dialogPointerInput: HTMLInputElement | null = null;

  function highlight(input: HTMLInputElement, index: number) {
    options(input).forEach((row, i) => {
      row.setAttribute('aria-selected', String(i === index));
      if (i === index) {
        input.setAttribute('aria-activedescendant', row.id);
        row.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function close(input: HTMLInputElement) {
    popup(input).hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function refresh(input: HTMLInputElement) {
    const phrase = input.dataset.catalogue === 'grocery' ? parseIngredient(input.value).name : input.value;
    const matches = suggestIngredients(phrase, savedNames());
    const target = popup(input);
    target.innerHTML = matches.map((match, index) => '<div role="option" aria-selected="false" id="' + target.id + '-' + index
      + '" data-name="' + html(match.name) + '"><span>' + html(match.name) + '</span><small>'
      + html([match.correction ? 'Did you mean?' : '', match.category].filter(Boolean).join(' · ')) + '</small></div>').join('');
    target.hidden = !matches.length;
    input.setAttribute('aria-expanded', String(!target.hidden));
    input.removeAttribute('aria-activedescendant');
  }

  function choose(input: HTMLInputElement, row: HTMLElement) {
    const name = row.dataset.name!;
    const mode = input.dataset.catalogue;
    const typed = mode === 'grocery' ? parseIngredient(input.value) : null;
    input.value = typed?.amount != null ? [typed.amount, typed.unit, name].filter(part => part !== '').join(' ') : name;
    close(input);
    if (mode === 'grocery' || mode === 'filter') input.form?.requestSubmit();
  }

  document.addEventListener('input', event => {
    const input = activeInput(event.target);
    if (input && !(event instanceof InputEvent && event.isComposing)) refresh(input);
  });
  document.addEventListener('focusin', event => {
    const input = activeInput(event.target);
    if (input?.value) refresh(input);
  });
  document.addEventListener('focusout', event => {
    const input = activeInput(event.target);
    // In a dialog the in-flow menu can move the clicked button before pointerup.
    if (input && input !== dialogPointerInput) close(input);
  });
  document.addEventListener('pointerdown', event => {
    if ((event.target as HTMLElement).closest('.catalogue-suggestions [role=option]')) event.preventDefault();
    const input = activeInput(document.activeElement);
    if (input?.closest('dialog') && !popup(input).hidden) dialogPointerInput = input;
  });
  const finishDialogPointer = () => {
    const input = dialogPointerInput;
    dialogPointerInput = null;
    if (input) window.setTimeout(() => { if (document.activeElement !== input) close(input); }, 0);
  };
  document.addEventListener('pointerup', finishDialogPointer);
  document.addEventListener('pointercancel', finishDialogPointer);
  document.addEventListener('click', event => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('.catalogue-suggestions [role=option]');
    const input = activeInput(row?.parentElement?.previousElementSibling ?? null);
    if (row && input) choose(input, row);
  });
  document.addEventListener('keydown', event => {
    const input = activeInput(event.target);
    if (!input || event.isComposing) return;
    const open = !popup(input).hidden;
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      close(input);
      return;
    }
    const rows = options(input);
    const active = rows.findIndex(row => row.getAttribute('aria-selected') === 'true');
    if (event.key === 'Enter' && open && active >= 0) {
      event.preventDefault();
      choose(input, rows[active]);
      return;
    }
    if (event.key === 'Enter' && input.dataset.catalogue === 'filter') {
      event.preventDefault();
      close(input);
      input.form?.requestSubmit();
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!open) refresh(input);
      const count = options(input).length;
      if (!count) return;
      event.preventDefault();
      highlight(input, event.key === 'ArrowDown' ? (active + 1) % count : (active < 0 ? count - 1 : (active + count - 1) % count));
    }
  });
}
