/**
 * Menu principal: pestanas arriba (TV en vivo / Peliculas / Series / Buscar / Cuenta), categorias a la
 * izquierda y canales o caratulas a la derecha. Mismas reglas que Android TV y Vega:
 * DERECHA desde una categoria entra al contenido; desde el contenido ARRIBA no sube a la barra
 * (se llega desde la primera categoria o con ATRAS); ATRAS en la barra sale de la app.
 */
import * as X from '../../vega/src/lib/xtream';
import {accountDialog, requestAccess} from './dialogs';
import {movieScreen} from './movie';
import {playerScreen} from './player';
import {describeNetwork, exitApp} from './platform';
import {seriesScreen} from './series';
import {Parental, Session, isAdult, logout} from './store';
import {Screen, VList, button, dialog, h, img, push} from './ui';
import * as Epg from './epg';

/** Nombre del canal y, debajo, el programa actual (EPG) si el canal tiene guia. */
export function chanTexts(s: X.Stream): HTMLElement {
  const t = h('div', 'texts');
  t.appendChild(h('div', 'name', s.name));
  const g = s.type === X.Kind.LIVE ? Epg.nowLine(s.id) : null;
  if (g) {
    t.appendChild(h('div', 'guide', g));
  }
  return t;
}

type Area = 'top' | 'cats' | 'content';
const ALL: X.Category = {id: '*', name: 'Todos'};
const TABS = ['TV en vivo', 'Películas', 'Series', 'Buscar', 'Cuenta'];
const KINDS = [X.Kind.LIVE, X.Kind.VOD, X.Kind.SERIES];

export function homeScreen(onLogout: () => void): Screen & {resumeLastChannel(): void} {
  const el = h('div', 'screen');
  const top = h('div', 'top');
  el.appendChild(top);
  top.appendChild(img('logo', 'img/logo.png'));
  const tabEls = TABS.map(t => {
    const e = h('div', 'tab', t);
    top.appendChild(e);
    return e;
  });
  top.appendChild(h('div', 'spacer'));
  const search = document.createElement('input');
  search.className = 'field search hidden';
  search.placeholder = 'Buscar por nombre…';
  top.appendChild(search);

  const catsBox = h('div', 'cats');
  el.appendChild(catsBox);
  const content = h('div', 'content');
  el.appendChild(content);
  const center = h('div', 'center-msg hidden');
  content.appendChild(center);
  const foot = h('div', 'foot-net', '');
  el.appendChild(foot);

  let kind = X.Kind.LIVE;
  let tab = 0;
  let area: Area = 'cats';
  let loadedCat = -1; // categoria cuyo contenido se ve
  let token = 0;
  let shown: X.Stream[] = [];
  let loadedAll: X.Stream[] = [];
  const catCache: {[k: string]: X.Category[]} = {};
  const streamCache: {[k: string]: X.Stream[]} = {};
  let lockSeen = Parental.unlocked;
  let loadTimer = 0;

  const catLabel = (c: X.Category) => (isAdult(c.name) ? (Parental.unlocked ? '🔓 ' : '🔒 ') + c.name : c.name);
  const cats = new VList<X.Category>(76, 870, c => h('div', 'cat', catLabel(c)));
  catsBox.appendChild(cats.el);

  const rows = new VList<X.Stream>(100, 870, (s, i) => {
    const r = h('div', 'chan');
    r.appendChild(h('div', 'num', String(i + 1)));
    r.appendChild(img('clogo', s.icon));
    r.appendChild(chanTexts(s));
    return r;
  });
  const grid = new VList<X.Stream>(440, 870, s => {
    const c = h('div', 'card');
    c.appendChild(img('', s.icon));
    c.appendChild(h('div', 'name', s.name));
    return c;
  }, 5, 270);
  content.appendChild(rows.el);
  content.appendChild(grid.el);

  const list = () => (kind === X.Kind.LIVE ? rows : grid);
  const kindKey = () => (kind === X.Kind.LIVE ? 'L' : kind === X.Kind.SERIES ? 'S' : 'V');

  function paint(): void {
    tabEls.forEach((t, i) => {
      t.classList.toggle('focus', area === 'top' && i === tab);
      t.classList.toggle('on', i < 3 && KINDS[i] === kind && !(area === 'top' && i === tab));
    });
    cats.setFocused(area === 'cats');
    list().setFocused(area === 'content');
  }

  function showCenter(text: string, btnText?: string, run?: () => void): void {
    rows.el.classList.add('hidden');
    grid.el.classList.add('hidden');
    center.innerHTML = '';
    center.appendChild(h('div', '', text));
    if (btnText && run) {
      const b = button(btnText, true, run);
      center.appendChild(b);
    }
    center.classList.remove('hidden');
  }

  function centerButton(): HTMLElement | null {
    return center.classList.contains('hidden') ? null : (center.querySelector('.btn') as HTMLElement);
  }

  // ---------------------------------------------------------------- carga

  async function selectKind(k: X.Kind): Promise<void> {
    kind = k;
    loadedCat = -1;
    search.value = '';
    const my = ++token;
    const key = kindKey();
    rows.setItems([]);
    grid.setItems([]);
    cats.setItems([]);
    paint();
    let list0 = catCache[key];
    if (!list0) {
      showCenter('Cargando…');
      try {
        list0 = await X.categories(Session.base || '', Session.user, Session.pass, k);
      } catch (e) {
        if (my === token) {
          showCenter('No se pudo cargar el contenido.\n' + describeNetwork(), 'Reintentar', () => selectKind(k));
        }
        return;
      }
      if (my !== token) {
        return;
      }
      catCache[key] = list0;
    }
    cats.setItems([ALL].concat(list0), 0);
    paint();
    await loadStreams(0);
  }

  function isLocked(i: number): boolean {
    const c = cats.items[i];
    return !!c && !Parental.unlocked && isAdult(c.name);
  }

  async function loadStreams(i: number): Promise<void> {
    const c = cats.items[i];
    if (!c) {
      return;
    }
    loadedCat = i;
    lockSeen = Parental.unlocked;
    const my = ++token;
    if (isLocked(i)) {
      shown = [];
      showCenter('Categoría protegida con control parental.', 'Ingresar contraseña', () =>
        requestAccess(() => {
          onParentalChanged();
        }),
      );
      return;
    }
    const key = kindKey() + c.id;
    let cached = streamCache[key];
    const all = streamCache[kindKey() + ALL.id];
    if (!cached && all && c.id !== ALL.id) {
      // "Todos" ya trae el catalogo completo: cada categoria sale de ahi al instante
      const sub = all.filter(s => s.categoryId === c.id);
      if (sub.length > 0) {
        streamCache[key] = sub;
        cached = sub;
      }
    }
    if (!cached) {
      showCenter('Cargando…');
      try {
        cached = await X.streams(Session.base || '', Session.user, Session.pass, kind, c.id === ALL.id ? null : c.id);
      } catch (e) {
        if (my === token) {
          showCenter('No se pudo cargar el contenido.\n' + describeNetwork(), 'Reintentar', () => loadStreams(i));
        }
        return;
      }
      if (my !== token) {
        return;
      }
      streamCache[key] = cached;
    }
    loadedAll = cached;
    applyFilter();
  }

  function applyFilter(): void {
    const q = search.value.trim().toLowerCase();
    const hidden: {[id: string]: boolean} = {};
    if (!Parental.unlocked) {
      for (const c of cats.items) {
        if (isAdult(c.name)) {
          hidden[c.id] = true;
        }
      }
    }
    shown = loadedAll.filter(s => !hidden[s.categoryId] && (!q || s.name.toLowerCase().indexOf(q) >= 0));
    if (shown.length === 0) {
      showCenter(q ? 'Sin resultados para "' + q + '".' : 'No hay contenido en esta categoría.');
      return;
    }
    center.classList.add('hidden');
    rows.el.classList.toggle('hidden', kind !== X.Kind.LIVE);
    grid.el.classList.toggle('hidden', kind === X.Kind.LIVE);
    list().setItems(shown, 0);
    paint();
  }

  /** Buscar: filtra todo el catalogo de la seccion actual. */
  async function startSearch(): Promise<void> {
    search.classList.remove('hidden');
    if (loadedCat !== 0) {
      cats.select(0);
      await loadStreams(0);
    }
    search.focus();
  }

  search.addEventListener('input', () => {
    if (loadedCat === 0) {
      applyFilter();
    }
  });
  search.addEventListener('keydown', e => {
    if (e.keyCode === 65376 || e.keyCode === 13 || e.keyCode === 65385) {
      e.preventDefault();
      e.stopPropagation();
      search.blur();
      if (shown.length > 0) {
        area = 'content';
        paint();
      }
    }
  });

  function onParentalChanged(): void {
    lockSeen = Parental.unlocked;
    cats.refresh();
    if (loadedCat >= 0) {
      loadStreams(loadedCat);
    }
  }

  // ---------------------------------------------------------------- abrir

  function open(i: number): void {
    const s = shown[i];
    if (!s) {
      return;
    }
    if (s.type === X.Kind.SERIES) {
      push(seriesScreen(s));
    } else if (s.type === X.Kind.VOD) {
      push(movieScreen(s));
    } else {
      const cat = cats.items[loadedCat];
      push(playerScreen(shown.slice(), i, cat ? cat.id : '*'));
    }
  }

  /** Al abrir la app: vuelve al ultimo canal (salvo que sea de una categoria protegida). */
  async function resumeLastChannel(): Promise<void> {
    const id = Session.lastChanId;
    const cat = Session.lastChanCat || '*';
    if (!id) {
      return;
    }
    try {
      const lc = await X.categories(Session.base || '', Session.user, Session.pass, X.Kind.LIVE);
      const adult: {[id: string]: boolean} = {};
      lc.forEach(c => {
        if (isAdult(c.name)) {
          adult[c.id] = true;
        }
      });
      if (adult[cat]) {
        return;
      }
      const all = await X.streams(Session.base || '', Session.user, Session.pass, X.Kind.LIVE, cat === '*' ? null : cat);
      const q = all.filter(s => Parental.unlocked || !adult[s.categoryId]);
      const idx = q.findIndex(s => s.id === id);
      if (idx >= 0) {
        push(playerScreen(q, idx, cat));
      }
    } catch (e) {
      // sin red: se queda en el menu
    }
  }

  // ---------------------------------------------------------------- teclas

  function onTopOk(): void {
    if (tab < 3) {
      if (KINDS[tab] !== kind || cats.items.length === 0) {
        selectKind(KINDS[tab]);
      }
      area = 'cats';
    } else if (tab === 3) {
      startSearch();
    } else {
      accountDialog(onParentalChanged, () => {
        logout();
        onLogout();
      });
    }
  }

  const netTimer = window.setInterval(() => (foot.textContent = describeNetwork()), 5000);
  // guia: al llegar la de canales a la vista y cada minuto (cambia el programa en curso)
  const repaintGuide = () => {
    if (kind === X.Kind.LIVE && rows.items.length > 0) {
      rows.refresh();
    }
  };
  const stopEpg = Epg.listen(repaintGuide);
  const epgTimer = window.setInterval(repaintGuide, 60000);
  foot.textContent = describeNetwork();
  selectKind(X.Kind.LIVE);

  return {
    el,
    resumeLastChannel,
    onShow() {
      if (lockSeen !== Parental.unlocked) {
        onParentalChanged(); // se bloqueo al pasar a segundo plano
      }
      paint();
    },
    destroy() {
      clearInterval(netTimer);
      clearInterval(epgTimer);
      stopEpg();
      clearTimeout(loadTimer);
    },
    onKey(k) {
      if (document.activeElement === search) {
        if (k === 'back' || k === 'down') {
          search.blur();
          area = k === 'down' && shown.length > 0 ? 'content' : 'top';
          paint();
        }
        return true;
      }
      if (area === 'top') {
        if (k === 'left' && tab > 0) {
          tab--;
        } else if (k === 'right' && tab < TABS.length - 1) {
          tab++;
        } else if (k === 'down') {
          area = 'cats';
        } else if (k === 'ok') {
          onTopOk();
        } else if (k === 'back') {
          dialog('Salir', ['¿Salir de BLUEnet TV?'], [{text: 'Salir', primary: true, run: exitApp}, {text: 'Cancelar'}]);
        }
        paint();
        return true;
      }
      if (area === 'cats') {
        if (k === 'up' && cats.index === 0) {
          area = 'top';
          tab = KINDS.indexOf(kind);
        } else if (k === 'up' || k === 'down' || k === 'chup' || k === 'chdown') {
          cats.move(k);
          // carga el contenido de la categoria al detenerse en ella
          clearTimeout(loadTimer);
          loadTimer = window.setTimeout(() => {
            if (cats.index !== loadedCat) {
              loadStreams(cats.index);
            }
          }, 350);
        } else if (k === 'right' || k === 'ok') {
          if (cats.index !== loadedCat) {
            clearTimeout(loadTimer);
            loadStreams(cats.index);
          }
          const b = centerButton();
          if (k === 'ok' && b) {
            b.click();
          } else if (shown.length > 0) {
            area = 'content';
          }
        } else if (k === 'back') {
          area = 'top';
          tab = KINDS.indexOf(kind);
        }
        paint();
        return true;
      }
      // contenido
      if (k === 'left' && !list().move('left')) {
        area = 'cats';
        cats.select(loadedCat >= 0 ? loadedCat : cats.index);
      } else if (k === 'back') {
        area = 'cats';
        cats.select(loadedCat >= 0 ? loadedCat : cats.index);
      } else if (k === 'ok') {
        open(list().index);
      } else if (k !== 'left') {
        list().move(k);
      }
      paint();
      return true;
    },
  };
}
