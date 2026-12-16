/** Pantallas, lista desplazable y ventanas. Toda la navegacion es con el control remoto. */
import {Key, keyOf} from './platform';

export function h(tag: string, cls?: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  if (cls) {
    e.className = cls;
  }
  if (text != null) {
    e.textContent = text;
  }
  return e;
}

/** GIF transparente de 1x1: cuando una imagen no carga queda solo el fondo del recuadro. */
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

export function img(cls: string, src: string): HTMLImageElement {
  const i = document.createElement('img');
  i.className = cls;
  i.src = src || BLANK;
  // si la imagen no carga, queda el fondo
  i.onerror = () => {
    if (i.src !== BLANK) {
      i.src = BLANK;
    }
  };
  return i;
}

// ------------------------------------------------------------------ pila de pantallas

export interface Screen {
  el: HTMLElement;
  /** true = tecla usada. */
  onKey(k: Key, e: KeyboardEvent): boolean;
  onShow?(): void;
  onHide?(): void;
  destroy?(): void;
}

const stack: Screen[] = [];
let root: HTMLElement;
let onEmpty: () => void = () => {};

export function initScreens(rootEl: HTMLElement, whenEmpty: () => void): void {
  root = rootEl;
  onEmpty = whenEmpty;
  document.addEventListener('keydown', e => {
    const top = stack[stack.length - 1];
    if (!top) {
      return;
    }
    // en un campo de texto las flechas izquierda/derecha mueven el cursor
    const k = keyOf(e);
    const t = e.target as HTMLElement;
    if (t && t.tagName === 'INPUT' && (k === 'left' || k === 'right' || k === 'other' || k === 'digit')) {
      return;
    }
    if (top.onKey(k, e)) {
      e.preventDefault();
    } else if (k === 'back') {
      e.preventDefault();
      pop();
    }
  });
}

export function push(s: Screen): void {
  const top = stack[stack.length - 1];
  if (top && top.onHide) {
    top.onHide();
  }
  stack.push(s);
  root.appendChild(s.el);
  if (s.onShow) {
    s.onShow();
  }
}

export function pop(): void {
  const s = stack.pop();
  if (!s) {
    return;
  }
  if (s.onHide) {
    s.onHide();
  }
  if (s.destroy) {
    s.destroy();
  }
  if (s.el.parentNode) {
    s.el.parentNode.removeChild(s.el);
  }
  const top = stack[stack.length - 1];
  if (top) {
    if (top.onShow) {
      top.onShow();
    }
  } else {
    onEmpty();
  }
}

/** Reemplaza toda la pila por una pantalla (p. ej. tras iniciar o cerrar sesion). */
export function resetTo(s: Screen): void {
  while (stack.length > 0) {
    const t = stack.pop()!;
    if (t.onHide) {
      t.onHide();
    }
    if (t.destroy) {
      t.destroy();
    }
    if (t.el.parentNode) {
      t.el.parentNode.removeChild(t.el);
    }
  }
  push(s);
}

export function topScreen(): Screen | undefined {
  return stack[stack.length - 1];
}

export function isTop(s: Screen): boolean {
  return stack[stack.length - 1] === s;
}

// ------------------------------------------------------------------ lista / cuadricula con desplazamiento

/**
 * Dibuja solo las filas visibles (los catalogos tienen miles de elementos).
 * Filas de alto fijo; con cols > 1 es una cuadricula.
 */
export class VList<T> {
  el: HTMLElement;
  items: T[] = [];
  index = 0;
  private first = 0;
  private nodes: {[i: number]: HTMLElement} = {};
  private focused = false;

  constructor(
    private rowH: number,
    private viewH: number,
    private render: (item: T, i: number) => HTMLElement,
    public cols = 1,
    private colW = 0,
  ) {
    this.el = h('div', 'grid');
    this.el.style.height = viewH + 'px';
  }

  setItems(items: T[], index = 0): void {
    this.items = items;
    this.index = Math.max(0, Math.min(index, items.length - 1));
    const rows = Math.ceil(this.items.length / this.cols);
    const visible = Math.floor(this.viewH / this.rowH);
    const row = Math.floor(this.index / this.cols);
    this.first = Math.max(0, Math.min(row - Math.floor(visible / 2), rows - visible));
    this.redraw(true);
  }

  setFocused(f: boolean): void {
    this.focused = f;
    this.paint();
  }

  current(): T | undefined {
    return this.items[this.index];
  }

  /** Mueve el cursor; devuelve false si no se pudo (borde). */
  move(k: Key): boolean {
    const n = this.items.length;
    if (n === 0) {
      return false;
    }
    let i = this.index;
    if (k === 'up') {
      i -= this.cols;
    } else if (k === 'down') {
      i += this.cols;
      if (i >= n && Math.floor(this.index / this.cols) < Math.floor((n - 1) / this.cols)) {
        i = n - 1; // ultima fila incompleta
      }
    } else if (k === 'left') {
      if (this.cols === 1 || this.index % this.cols === 0) {
        return false;
      }
      i -= 1;
    } else if (k === 'right') {
      if (this.cols === 1 || this.index % this.cols === this.cols - 1 || i + 1 >= n) {
        return false;
      }
      i += 1;
    } else if (k === 'chup') {
      i -= this.cols * Math.max(1, Math.floor(this.viewH / this.rowH) - 1);
      i = Math.max(0, i);
    } else if (k === 'chdown') {
      i += this.cols * Math.max(1, Math.floor(this.viewH / this.rowH) - 1);
      i = Math.min(n - 1, i);
    }
    if (i < 0 || i >= n || i === this.index) {
      return false;
    }
    this.select(i);
    return true;
  }

  select(i: number): void {
    this.index = i;
    const visible = Math.floor(this.viewH / this.rowH);
    const row = Math.floor(i / this.cols);
    let changed = false;
    if (row < this.first) {
      this.first = row;
      changed = true;
    } else if (row >= this.first + visible) {
      this.first = row - visible + 1;
      changed = true;
    }
    if (changed) {
      this.redraw(false);
    } else {
      this.paint();
    }
  }

  /** Vuelve a dibujar (p. ej. cambio un candado). */
  refresh(): void {
    this.redraw(true);
  }

  private redraw(all: boolean): void {
    const visible = Math.floor(this.viewH / this.rowH) + 1;
    const from = this.first * this.cols;
    const to = Math.min(this.items.length, (this.first + visible) * this.cols);
    const keep: {[i: number]: HTMLElement} = {};
    for (const key in this.nodes) {
      const i = Number(key);
      if (!all && i >= from && i < to) {
        keep[i] = this.nodes[i];
      } else {
        const node = this.nodes[i];
        if (node.parentNode) {
          node.parentNode.removeChild(node);
        }
      }
    }
    this.nodes = keep;
    for (let i = from; i < to; i++) {
      let node = this.nodes[i];
      if (!node) {
        node = this.render(this.items[i], i);
        node.style.position = 'absolute';
        this.nodes[i] = node;
        this.el.appendChild(node);
      }
      const row = Math.floor(i / this.cols) - this.first;
      node.style.top = row * this.rowH + 'px';
      node.style.left = (i % this.cols) * this.colW + 'px';
      if (this.cols === 1) {
        node.style.left = '0';
        node.style.right = '0';
      }
    }
    this.paint();
  }

  private paint(): void {
    for (const key in this.nodes) {
      const i = Number(key);
      this.nodes[i].classList.toggle('focus', this.focused && i === this.index);
      this.nodes[i].classList.toggle('on', !this.focused && i === this.index);
    }
  }
}

// ------------------------------------------------------------------ fila de botones

/** Botones en una fila o columna, con foco. */
export class Buttons {
  index = 0;
  focused = true;
  constructor(public items: HTMLElement[], private vertical = false) {
    this.paint();
  }

  paint(): void {
    this.items.forEach((b, i) => b.classList.toggle('focus', this.focused && i === this.index));
  }

  setFocused(f: boolean): void {
    this.focused = f;
    this.paint();
  }

  move(k: Key): boolean {
    const back = this.vertical ? 'up' : 'left';
    const fwd = this.vertical ? 'down' : 'right';
    let i = this.index;
    if (k === back) {
      i--;
    } else if (k === fwd) {
      i++;
    } else {
      return false;
    }
    if (i < 0 || i >= this.items.length) {
      return false;
    }
    this.index = i;
    this.paint();
    return true;
  }

  click(): void {
    const b = this.items[this.index];
    if (b) {
      b.click();
    }
  }
}

export function button(text: string, primary: boolean, onClick: () => void): HTMLElement {
  const b = h('div', primary ? 'btn primary' : 'btn', text);
  b.addEventListener('click', onClick);
  return b;
}

// ------------------------------------------------------------------ ventanas

/** Ventana con texto y botones. ATRAS la cierra. */
export function dialog(title: string, body: (HTMLElement | string)[], buttons: {text: string; primary?: boolean; run?: () => void}[]): Screen {
  const el = h('div', 'screen clear dlg');
  el.appendChild(h('div', 'modal-bg'));
  const m = h('div', 'modal');
  el.appendChild(m);
  if (title) {
    m.appendChild(h('h2', '', title));
  }
  for (const b of body) {
    m.appendChild(typeof b === 'string' ? h('p', '', b) : b);
  }
  const row = h('div', 'btns');
  m.appendChild(row);
  let screen: Screen;
  const btns = buttons.map(b =>
    button(b.text, !!b.primary, () => {
      pop();
      if (b.run) {
        b.run();
      }
    }),
  );
  btns.forEach(b => row.appendChild(b));
  const nav = new Buttons(btns);
  screen = {
    el,
    onKey(k) {
      if (k === 'ok') {
        nav.click();
        return true;
      }
      if (k === 'left' || k === 'right') {
        nav.move(k);
        return true;
      }
      return k !== 'back';
    },
  };
  push(screen);
  return screen;
}

export function message(title: string, text: string, then?: () => void): void {
  dialog(title, [text], [{text: 'Aceptar', primary: true, run: then}]);
}

/**
 * Pide un texto (PIN o contrasena). Al mostrarse abre el teclado del televisor.
 * onDone devuelve un mensaje de error para mostrar, o null si se acepto.
 */
export function askText(
  title: string,
  text: string,
  opts: {password?: boolean; numeric?: boolean; placeholder?: string},
  onDone: (value: string) => string | null,
): void {
  const el = h('div', 'screen clear dlg');
  el.appendChild(h('div', 'modal-bg'));
  const m = h('div', 'modal');
  el.appendChild(m);
  m.appendChild(h('h2', '', title));
  if (text) {
    m.appendChild(h('p', '', text));
  }
  const input = document.createElement('input');
  input.className = 'field';
  input.type = opts.password ? 'password' : 'text';
  if (opts.numeric) {
    input.setAttribute('inputmode', 'numeric');
  }
  input.placeholder = opts.placeholder || '';
  m.appendChild(input);
  const err = h('p', 'error', '');
  m.appendChild(err);
  const row = h('div', 'btns');
  m.appendChild(row);
  const accept = () => {
    const res = onDone(input.value);
    if (res) {
      err.textContent = res;
      input.value = '';
    } else {
      input.blur();
      pop();
    }
  };
  const ok = button('Aceptar', true, accept);
  const cancel = button('Cancelar', false, () => {
    input.blur();
    pop();
  });
  row.appendChild(ok);
  row.appendChild(cancel);
  // 0 = campo, 1 = Aceptar, 2 = Cancelar
  let at = 0;
  const paint = () => {
    input.classList.toggle('focus', at === 0);
    ok.classList.toggle('focus', at === 1);
    cancel.classList.toggle('focus', at === 2);
  };
  input.addEventListener('keydown', e => {
    // tecla "Listo" del teclado del TV (65376) o Enter: acepta
    if (e.keyCode === 65376 || e.keyCode === 13) {
      e.preventDefault();
      e.stopPropagation();
      input.blur();
      accept();
    } else if (e.keyCode === 65385) {
      // "Cancelar" del teclado: solo lo cierra
      input.blur();
      at = 1;
      paint();
    }
  });
  const screen: Screen = {
    el,
    onShow() {
      paint();
      setTimeout(() => input.focus(), 50);
    },
    onKey(k) {
      if (k === 'back') {
        input.blur();
        pop();
        return true;
      }
      if (k === 'down' && at === 0) {
        input.blur();
        at = 1;
      } else if (k === 'up' && at > 0) {
        at = 0;
        input.focus();
      } else if (k === 'left' && at === 2) {
        at = 1;
      } else if (k === 'right' && at === 1) {
        at = 2;
      } else if (k === 'ok') {
        if (at === 0) {
          input.focus();
        } else if (at === 1) {
          accept();
        } else {
          input.blur();
          pop();
        }
      }
      paint();
      return true;
    },
  };
  push(screen);
}

let toastTimer = 0;
export function toast(text: string): void {
  let t = document.getElementById('toast');
  if (!t) {
    t = h('div', 'toast');
    t.id = 'toast';
    document.body.appendChild(t);
  }
  t.textContent = text;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t!.classList.add('hidden'), 3000);
}
