/** Serie: temporadas a la izquierda y episodios a la derecha. */
import * as X from '../../vega/src/lib/xtream';
import {playerScreen} from './player';
import {Session} from './store';
import {Screen, VList, h, img, push} from './ui';

function episodeLabel(e: X.Episode): string {
  return 'E' + e.number + (e.title ? '  ·  ' + e.title : '');
}

export function seriesScreen(series: X.Stream): Screen {
  const el = h('div', 'screen detail series');
  const backdrop = img('backdrop', series.icon);
  el.appendChild(backdrop);
  const head = h('div', 'head');
  const title = h('h1', '', series.name);
  const meta = h('div', 'meta accent', '');
  const plot = h('div', 'plot', '');
  head.appendChild(title);
  head.appendChild(meta);
  head.appendChild(plot);
  el.appendChild(head);
  const seasonsBox = h('div', 'seasons');
  el.appendChild(seasonsBox);
  const epsBox = h('div', 'eps');
  el.appendChild(epsBox);
  const msg = h('div', 'center-msg', 'Cargando…');
  el.appendChild(msg);

  const seasons = new VList<X.Season>(76, 860, s => h('div', 'cat', s.name));
  seasonsBox.appendChild(seasons.el);
  const eps = new VList<X.Episode>(130, 720, e => {
    const r = h('div', 'ep');
    r.appendChild(img('', e.image || series.icon));
    const t = h('div');
    t.style.flex = '1';
    t.style.overflow = 'hidden';
    t.appendChild(h('div', 't', episodeLabel(e)));
    t.appendChild(h('div', 'd', e.duration));
    r.appendChild(t);
    return r;
  });
  epsBox.appendChild(eps.el);

  let info: X.SeriesInfo | null = null;
  let inEps = false;
  let shownSeason = -1;

  function showSeason(i: number): void {
    if (!info || i === shownSeason) {
      return;
    }
    shownSeason = i;
    eps.setItems(info.seasons[i].episodes, 0);
    paint();
  }

  function paint(): void {
    seasons.setFocused(!inEps);
    eps.setFocused(inEps);
  }

  function play(i: number): void {
    if (!info) {
      return;
    }
    const s = info.seasons[shownSeason];
    const queue: X.Stream[] = s.episodes.map(e => ({
      id: e.id,
      name: 'T' + e.season + ' · ' + episodeLabel(e),
      icon: e.image,
      ext: e.ext,
      rating: '',
      categoryId: '',
      type: X.Kind.EPISODE,
    }));
    push(playerScreen(queue, i, ''));
  }

  X.seriesInfo(Session.base || '', Session.user, Session.pass, series.id)
    .then(s => {
      if (s.seasons.length === 0) {
        msg.textContent = 'Esta serie todavía no tiene episodios.';
        return;
      }
      msg.classList.add('hidden');
      info = s;
      if (s.name) {
        title.textContent = s.name;
      }
      if (s.cover) {
        backdrop.src = s.cover;
      }
      meta.textContent = [s.year, s.genre].filter(v => !!v).join('   ·   ');
      plot.textContent = s.plot;
      seasons.setItems(s.seasons, 0);
      showSeason(0);
    })
    .catch(() => (msg.textContent = 'No se pudo cargar la serie.'));

  return {
    el,
    onKey(k) {
      if (!info) {
        return k !== 'back';
      }
      if (inEps) {
        if (k === 'left' || k === 'back') {
          inEps = false;
        } else if (k === 'ok') {
          play(eps.index);
        } else {
          eps.move(k);
        }
      } else {
        if (k === 'back') {
          return false;
        }
        if (k === 'right' || k === 'ok') {
          inEps = true;
        } else if (seasons.move(k)) {
          showSeason(seasons.index);
        }
      }
      paint();
      return true;
    },
  };
}
