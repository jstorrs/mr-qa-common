/** The page's views, one at a time, and the header's buttons for them. The HTML has `#app-views` for the buttons. */
import { h } from './ui/h';

export interface View<Id extends string> {
  readonly id: Id;
  /** The button's words, or null for a view reached another way. */
  readonly label: string | null;
  readonly element: HTMLElement;
  /** Whether it has something to show now. Its button is left out when it has not. */
  readonly available: () => boolean;
  /** Draw it. Called each time it is shown, and by `refresh` while it is shown. */
  readonly draw?: () => void;
}

export interface Views<Id extends string> {
  readonly current: Id;
  show(id: Id): void;
  /** Something the views show has changed. Falls back to the first view when the current one has nothing left. */
  refresh(): void;
}

export const mountViews = <Id extends string>(nav: HTMLElement, views: readonly [View<Id>, ...View<Id>[]]): Views<Id> => {
  const [first] = views;
  let current = first;
  const buttons = new Map(views.flatMap((view) => (view.label === null ? [] : [[view, h('button', {
    attrs: { type: 'button', id: `view-${view.id}` }, on: { click: () => show(view.id) },
  }, view.label)] as const])));
  nav.replaceChildren(...buttons.values());

  const refresh = (): void => {
    if (!current.available()) current = first;
    document.body.dataset['view'] = current.id;
    for (const view of views) view.element.hidden = view !== current;
    for (const [view, button] of buttons) {
      button.hidden = !view.available();
      if (view === current) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    nav.hidden = [...buttons.keys()].filter((view) => view.available()).length < 2;
    current.draw?.();
  };
  const show = (id: Id): void => {
    current = views.find((view) => view.id === id) ?? first;
    refresh();
    window.scrollTo(0, 0);
  };
  refresh();
  return { get current() { return current.id; }, show, refresh };
};
