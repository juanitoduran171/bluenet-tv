/** Ficha de una pelicula antes de reproducir (como en Android). */
import * as X from '../../vega/src/lib/xtream';
import {playerScreen} from './player';
import {Session} from './store';
import {Buttons, Screen, button, h, img, pop, push} from './ui';

export function movieScreen(movie: X.Stream): Screen {
  const el = h('div', 'screen detail');
  const backdrop = img('backdrop', '');
  el.appendChild(backdrop);
  const poster = img('poster', movie.icon);
  el.appendChild(poster);
  const info = h('div', 'info');
  el.appendChild(info);
  const title = h('h1', '', movie.name);
  const meta = h('div', 'meta', 'Cargando…');
  const plot = h('div', 'plot', '');
  const credits = h('div', 'credits', '');
  info.appendChild(title);
  info.appendChild(meta);
  info.appendChild(plot);
  info.appendChild(credits);
  const play = button('▶  Reproducir', true, () => push(playerScreen([movie], 0, '')));
  const back = button('Volver', false, () => pop());
  info.appendChild(play);
  info.appendChild(back);
  const nav = new Buttons([play, back]);

  // la informacion es opcional: si no llega, igual se puede reproducir
  X.vodInfo(Session.base || '', Session.user, Session.pass, movie.id)
    .then(m => {
      if (m.name) {
        title.textContent = m.name;
      }
      if (m.cover && m.cover !== movie.icon) {
        poster.style.visibility = '';
        poster.src = m.cover;
      }
      if (m.backdrop) {
        backdrop.src = m.backdrop;
      }
      if (m.ext) {
        movie.ext = m.ext;
      }
      const parts: string[] = [];
      [m.year, m.genre, m.duration].forEach(v => v && parts.push(v));
      const rating = m.rating || movie.rating;
      if (rating && rating !== '0') {
        parts.push('★ ' + rating);
      }
      meta.textContent = parts.join('   ·   ');
      plot.textContent = m.plot;
      credits.innerHTML = '';
      if (m.director) {
        credits.appendChild(h('div', '', 'Dirección: ' + m.director));
      }
      if (m.cast) {
        credits.appendChild(h('div', '', 'Reparto: ' + m.cast));
      }
    })
    .catch(() => (meta.textContent = ''));

  return {
    el,
    onKey(k) {
      if (k === 'ok') {
        nav.click();
        return true;
      }
      if (k === 'play' || k === 'playpause') {
        play.click();
        return true;
      }
      nav.move(k);
      return k !== 'back';
    },
  };
}
