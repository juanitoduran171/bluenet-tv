/**
 * Reproductor con AVPlay (el del televisor Samsung: decodifica por hardware MPEG-2, H.264, HEVC, AC3...).
 * Misma logica que Android/Vega: reintento con el otro formato, ↑↓ y CH+/CH- cambian de canal, OK abre la
 * lista de canales, en peliculas ←→ adelanta/retrocede 10 s, "¿Sigues viendo?" tras 4 h sin tocar el control.
 */
import * as X from '../../vega/src/lib/xtream';
import {Key, describeNetwork} from './platform';
import {APP_VERSION, Session, saveLastChannel} from './store';
import {Screen, VList, button, dialog, h, img, isTop, pop} from './ui';
import * as Epg from './epg';
import {chanTexts} from './home';

declare const webapis: any;

const LIVE_TIMEOUT_MS = 15000;
const VOD_TIMEOUT_MS = 30000;
const MAX_FAILS_LIVE = 3;
const MAX_FAILS_VOD = 2;
const STILL_WATCHING_MS = 4 * 60 * 60 * 1000;
const STILL_WATCHING_EXIT_MS = 60 * 1000;

// ------------------------------------------------------------------ AVPlay (o <video> en la PC)

interface Listener {
  onBuffering(on: boolean): void;
  onTime(ms: number): void;
  onEnded(): void;
  onError(why: string): void;
}

const hasAvplay = () => typeof webapis !== 'undefined' && !!webapis.avplay;

class Av {
  private video: HTMLVideoElement | null = null;

  open(url: string, l: Listener, onReady: () => void): void {
    this.close();
    if (!hasAvplay()) {
      // navegador de la PC: solo para revisar pantallas
      const v = document.createElement('video');
      v.style.cssText = 'position:absolute;left:0;top:0;width:1920px;height:1080px;background:#000';
      v.autoplay = true;
      v.src = url;
      v.onplaying = () => {
        l.onBuffering(false);
        onReady();
      };
      v.onwaiting = () => l.onBuffering(true);
      v.ontimeupdate = () => l.onTime(v.currentTime * 1000);
      v.onended = () => l.onEnded();
      v.onerror = () => l.onError('video ' + (v.error ? v.error.code : ''));
      document.body.insertBefore(v, document.body.firstChild);
      this.video = v;
      return;
    }
    const av = webapis.avplay;
    try {
      av.open(url);
      av.setDisplayRect(0, 0, 1920, 1080);
      av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
      av.setListener({
        onbufferingstart: () => l.onBuffering(true),
        onbufferingprogress: () => {},
        onbufferingcomplete: () => l.onBuffering(false),
        oncurrentplaytime: (ms: number) => l.onTime(ms),
        onstreamcompleted: () => l.onEnded(),
        onerror: (e: any) => l.onError(String(e)),
        onevent: () => {},
        onsubtitlechange: () => {},
        ondrmevent: () => {},
      });
      av.prepareAsync(
        () => {
          try {
            av.play();
            onReady();
          } catch (e) {
            l.onError('play: ' + e);
          }
        },
        (e: any) => l.onError('prepare: ' + (e && e.name ? e.name : e)),
      );
    } catch (e: any) {
      l.onError('open: ' + (e && e.name ? e.name : e));
    }
  }

  close(): void {
    if (this.video) {
      this.video.pause();
      this.video.removeAttribute('src');
      if (this.video.parentNode) {
        this.video.parentNode.removeChild(this.video);
      }
      this.video = null;
    }
    if (hasAvplay()) {
      try {
        const st = webapis.avplay.getState();
        if (st !== 'NONE' && st !== 'IDLE') {
          webapis.avplay.stop();
        }
        webapis.avplay.close();
      } catch (e) {
        // ya estaba cerrado
      }
    }
  }

  playing(): boolean {
    if (this.video) {
      return !this.video.paused;
    }
    try {
      return webapis.avplay.getState() === 'PLAYING';
    } catch (e) {
      return false;
    }
  }

  togglePause(): void {
    if (this.video) {
      this.video.paused ? this.video.play() : this.video.pause();
      return;
    }
    try {
      this.playing() ? webapis.avplay.pause() : webapis.avplay.play();
    } catch (e) {
      // estado invalido: se ignora
    }
  }

  time(): number {
    if (this.video) {
      return this.video.currentTime * 1000;
    }
    try {
      return webapis.avplay.getCurrentTime();
    } catch (e) {
      return 0;
    }
  }

  duration(): number {
    if (this.video) {
      return isFinite(this.video.duration) ? this.video.duration * 1000 : 0;
    }
    try {
      return webapis.avplay.getDuration();
    } catch (e) {
      return 0;
    }
  }

  seek(ms: number, done: () => void): void {
    if (this.video) {
      this.video.currentTime = ms / 1000;
      done();
      return;
    }
    try {
      webapis.avplay.seekTo(Math.max(0, Math.floor(ms)), done, done);
    } catch (e) {
      done();
    }
  }

  suspend(): void {
    if (hasAvplay()) {
      try {
        webapis.avplay.suspend();
      } catch (e) {
        // nada
      }
    }
  }

  restore(): void {
    if (hasAvplay()) {
      try {
        webapis.avplay.restore();
      } catch (e) {
        // nada
      }
    }
  }
}

// ------------------------------------------------------------------ pantalla

function urlFor(s: X.Stream, attempt: number): string {
  const b = Session.base || '';
  if (s.type === X.Kind.LIVE) {
    const pref = Session.liveExt || 'm3u8';
    const other = pref === 'm3u8' ? 'ts' : 'm3u8';
    return X.liveUrl(b, Session.user, Session.pass, s.id, attempt % 2 === 0 ? pref : other);
  }
  const ext = s.ext || 'mp4';
  return s.type === X.Kind.EPISODE
    ? X.seriesUrl(b, Session.user, Session.pass, s.id, ext)
    : X.vodUrl(b, Session.user, Session.pass, s.id, ext);
}

function fmt(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const p = (n: number) => (n < 10 ? '0' : '') + n;
  return hh > 0 ? hh + ':' + p(mm) + ':' + p(ss) : mm + ':' + p(ss);
}

export function playerScreen(queue: X.Stream[], startIndex: number, queueCategory: string): Screen {
  const av = new Av();
  let index = startIndex;
  let attempt = 0;
  let resumeMs = 0;
  let failed = false;
  let started = false;
  let generation = 0;
  let lastKey = Date.now();
  let seekTarget = -1;
  let seekTimer = 0;
  let zapTimer = 0;
  let timeoutTimer = 0;
  let osdTimer = 0;
  let stillTimer = 0;
  let stillDialogOpen = false;

  const el = h('div', 'screen clear player');
  const status = h('div', 'status');
  const spinner = h('div', 'spinner');
  const statusText = h('div', '', 'Cargando…');
  status.appendChild(spinner);
  status.appendChild(statusText);
  el.appendChild(status);

  const osd = h('div', 'osd');
  const title = h('div', 'title');
  const sub = h('div', 'sub');
  const bar = h('div', 'bar');
  const barFill = h('div');
  bar.appendChild(barFill);
  const time = h('div', 'time');
  const tNow = h('span');
  const tDur = h('span');
  time.appendChild(tNow);
  time.appendChild(tDur);
  // guia del canal en vivo: actual (titulo cortado si es largo, horario siempre completo) y siguiente
  const epgNowRow = h('div', 'epgnow hidden');
  const epgNowT = h('div', 't');
  const epgHours = h('div', 'hrs');
  epgNowRow.appendChild(epgNowT);
  epgNowRow.appendChild(epgHours);
  const epgDesc = h('div', 'epgdesc hidden');
  const epgNext = h('div', 'epgnext hidden');
  osd.appendChild(title);
  osd.appendChild(epgNowRow);
  osd.appendChild(epgDesc);
  osd.appendChild(bar);
  osd.appendChild(epgNext);
  osd.appendChild(sub);
  osd.appendChild(time);
  el.appendChild(osd);

  const errbox = h('div', 'errbox hidden');
  el.appendChild(errbox);

  // lista de canales (OK en vivo)
  const chlist = h('div', 'chlist hidden');
  chlist.appendChild(h('div', 'hdr', 'Canales'));
  const rowsBox = h('div', 'rows');
  chlist.appendChild(rowsBox);
  const rows = new VList<X.Stream>(100, 960, (s, i) => {
    const r = h('div', 'chan');
    r.appendChild(h('div', 'num', String(i + 1)));
    r.appendChild(img('clogo', s.icon));
    r.appendChild(chanTexts(s));
    return r;
  });
  rowsBox.appendChild(rows.el);
  el.appendChild(chlist);

  const cur = () => queue[index];
  const isLive = () => cur().type === X.Kind.LIVE;

  function showOsd(ms = 4000): void {
    const s = cur();
    title.textContent = (isLive() ? index + 1 + '   ' : '') + s.name;
    sub.textContent = isLive()
      ? 'EN VIVO' + (queue.length > 1 ? '   ·   ↑↓ cambiar canal   ·   OK lista de canales' : '')
      : s.type === X.Kind.EPISODE
        ? 'Episodio ' + (index + 1) + ' de ' + queue.length + '   ·   ←→ retroceder / adelantar'
        : '←→ retroceder / adelantar   ·   OK pausa';
    bar.classList.toggle('hidden', isLive());
    time.classList.toggle('hidden', isLive());
    showEpg();
    updateTime();
    osd.classList.remove('hidden');
    clearTimeout(osdTimer);
    if (ms > 0) {
      osdTimer = window.setTimeout(() => {
        if (av.playing() && !failed) {
          osd.classList.add('hidden');
        }
      }, ms);
    }
  }

  function showEpg(): void {
    const s = cur();
    const now = isLive() ? Epg.now(s.id) : null;
    const nxt = isLive() ? Epg.next(s.id) : null;
    epgNowRow.classList.toggle('hidden', !now);
    epgDesc.classList.toggle('hidden', !now || !now.description);
    epgNext.classList.toggle('hidden', !nxt);
    if (now) {
      epgNowT.textContent = 'Ahora: ' + now.title;
      epgHours.textContent = Epg.hours(now);
      epgDesc.textContent = now.description;
      bar.classList.remove('hidden'); // en vivo la barra muestra el avance del programa
      barFill.style.width = Math.round(Epg.progress(now) * 100) + '%';
    }
    if (nxt) {
      epgNext.textContent = 'Después: ' + Epg.startTime(nxt) + '   ' + nxt.title;
    }
  }

  // llega la guia: repinta la barra (si esta a la vista) y la lista de canales
  const stopEpg = Epg.listen(() => {
    if (!osd.classList.contains('hidden')) {
      showEpg();
    }
    if (listOpen) {
      rows.refresh();
    }
  });

  function updateTime(): void {
    if (isLive()) {
      return;
    }
    const d = av.duration();
    const t = seekTarget >= 0 ? seekTarget : av.time();
    tNow.textContent = fmt(t);
    tDur.textContent = d > 0 ? fmt(d) : '';
    barFill.style.width = d > 0 ? Math.min(100, (t / d) * 100) + '%' : '0';
  }

  function setStatus(text: string | null): void {
    if (text === null) {
      status.classList.add('hidden');
    } else {
      statusText.textContent = text;
      status.classList.remove('hidden');
    }
  }

  function supportLine(): string {
    const d = new Date();
    const p = (n: number) => (n < 10 ? '0' : '') + n;
    return describeNetwork() + '<br>' + cur().name + '   ·   Cuenta: ' + Session.user + '   ·   ' + p(d.getDate()) + '/' +
      p(d.getMonth() + 1) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + '   ·   ' + APP_VERSION;
  }

  function play(): void {
    const my = ++generation;
    clearTimeout(timeoutTimer);
    failed = false;
    started = false;
    errbox.classList.add('hidden');
    setStatus(attempt > 0 ? 'Reconectando…' : 'Cargando…');
    showOsd(0);
    av.open(
      urlFor(cur(), attempt),
      {
        onBuffering(on) {
          if (my === generation && started) {
            setStatus(on ? 'Cargando…' : null);
          }
        },
        onTime() {
          if (my === generation && !osd.classList.contains('hidden')) {
            updateTime();
          }
        },
        onEnded() {
          if (my !== generation) {
            return;
          }
          if (isLive()) {
            window.setTimeout(() => my === generation && play(), 1000); // un canal no deberia terminar
          } else if (cur().type === X.Kind.EPISODE && index + 1 < queue.length) {
            select(index + 1); // serie: sigue el proximo episodio
          } else {
            pop();
          }
        },
        onError(why) {
          if (my === generation) {
            onPlaybackError(why);
          }
        },
      },
      () => {
        if (my !== generation) {
          return;
        }
        clearTimeout(timeoutTimer);
        started = true;
        setStatus(null);
        if (isLive()) {
          saveLastChannel(cur().id, queueCategory);
          attempt = 0;
        } else if (resumeMs > 0) {
          const r = resumeMs;
          resumeMs = 0;
          av.seek(r, () => {});
          attempt = 0;
        }
        showOsd();
      },
    );
    timeoutTimer = window.setTimeout(() => my === generation && onPlaybackError('tiempo de espera agotado'),
      isLive() ? LIVE_TIMEOUT_MS : VOD_TIMEOUT_MS);
  }

  function onPlaybackError(why: string): void {
    clearTimeout(timeoutTimer);
    if (!isLive() && started) {
      const t = av.time();
      if (t > 0) {
        resumeMs = t;
      }
    }
    av.close();
    attempt++;
    if (attempt < (isLive() ? MAX_FAILS_LIVE : MAX_FAILS_VOD)) {
      setStatus('Reconectando…');
      const my = ++generation;
      window.setTimeout(() => my === generation && play(), 800);
      return;
    }
    failed = true;
    setStatus(null);
    osd.classList.add('hidden');
    errbox.innerHTML = '';
    errbox.appendChild(h('div', '', isLive() ? 'No pudimos reproducir este canal en este momento.'
      : 'No pudimos reproducir este contenido en este momento.'));
    if (Session.devMode) {
      errbox.appendChild(h('div', 'muted', 'Detalle: ' + why));
    }
    const sup = h('div', 'support');
    sup.innerHTML = supportLine();
    errbox.appendChild(sup);
    const retry = button('Reintentar', true, () => {
      attempt = 0;
      play();
    });
    retry.classList.add('focus');
    errbox.appendChild(retry);
    errbox.classList.remove('hidden');
  }

  /** Cambia de canal/episodio con una pequena espera (libera la conexion anterior en el panel). */
  function select(i: number): void {
    if (i < 0 || i >= queue.length) {
      return;
    }
    index = i;
    attempt = 0;
    resumeMs = 0;
    const my = ++generation;
    clearTimeout(timeoutTimer);
    clearTimeout(zapTimer);
    av.close();
    errbox.classList.add('hidden');
    setStatus(isLive() ? 'Cambiando de canal…' : 'Cargando…');
    showOsd(0);
    zapTimer = window.setTimeout(() => my === generation && play(), 450);
  }

  function seekBy(delta: number): void {
    const d = av.duration();
    if (d <= 0) {
      return;
    }
    const base = seekTarget >= 0 ? seekTarget : av.time();
    seekTarget = Math.max(0, Math.min(d - 1000, base + delta));
    showOsd(0);
    clearTimeout(seekTimer);
    // se juntan varias pulsaciones y se salta una sola vez
    seekTimer = window.setTimeout(() => {
      const t = seekTarget;
      av.seek(t, () => {
        seekTarget = -1;
        showOsd();
      });
    }, 600);
  }

  function stillWatching(): void {
    if (!isLive() || stillDialogOpen || !isTop(screen)) {
      return;
    }
    if (Date.now() - lastKey < STILL_WATCHING_MS) {
      return;
    }
    stillDialogOpen = true;
    const auto = window.setTimeout(() => {
      // nadie respondio: vuelve al menu (TV apagada)
      pop(); // ventana
      pop(); // reproductor
    }, STILL_WATCHING_EXIT_MS);
    dialog('¿Sigues viendo?', ['Para ahorrar datos, el canal se detendrá en un minuto.'], [
      {
        text: 'Sí, seguir viendo',
        primary: true,
        run: () => {
          clearTimeout(auto);
          stillDialogOpen = false;
          lastKey = Date.now();
        },
      },
    ]);
  }

  function onVisibility(): void {
    if (document.hidden) {
      if (isLive()) {
        // en vivo no sigue en segundo plano: al volver, el menu
        av.close();
        generation++;
        if (isTop(screen)) {
          pop();
        }
      } else {
        av.suspend();
      }
    } else if (!isLive()) {
      av.restore();
    }
  }

  let listOpen = false;
  function openList(): void {
    listOpen = true;
    rows.setItems(queue, index);
    rows.setFocused(true);
    chlist.classList.remove('hidden');
    osd.classList.add('hidden');
  }
  function closeList(): void {
    listOpen = false;
    chlist.classList.add('hidden');
  }

  const screen: Screen = {
    el,
    onShow() {
      document.body.classList.add('playing');
    },
    onHide() {
      document.body.classList.remove('playing');
    },
    destroy() {
      generation++;
      clearTimeout(timeoutTimer);
      clearTimeout(zapTimer);
      clearTimeout(osdTimer);
      clearTimeout(seekTimer);
      clearInterval(stillTimer);
      stopEpg();
      document.removeEventListener('visibilitychange', onVisibility);
      av.close();
      document.body.classList.remove('playing');
    },
    onKey(k: Key) {
      lastKey = Date.now();
      if (listOpen) {
        if (k === 'back' || k === 'left') {
          closeList();
        } else if (k === 'ok') {
          closeList();
          if (rows.index !== index) {
            select(rows.index);
          }
        } else {
          rows.move(k);
        }
        return true;
      }
      if (failed) {
        if (k === 'ok') {
          attempt = 0;
          play();
          return true;
        }
        if (isLive() && (k === 'up' || k === 'down' || k === 'chup' || k === 'chdown')) {
          select((index + (k === 'up' || k === 'chup' ? -1 : 1) + queue.length) % queue.length);
          return true;
        }
        return k !== 'back';
      }
      if (k === 'back' || k === 'stop') {
        pop();
        return true;
      }
      if (isLive()) {
        if (k === 'up' || k === 'chup') {
          select((index - 1 + queue.length) % queue.length);
        } else if (k === 'down' || k === 'chdown') {
          select((index + 1) % queue.length);
        } else if (k === 'ok') {
          openList();
        } else {
          showOsd();
        }
        return true;
      }
      // pelicula / episodio
      if (k === 'ok' || k === 'playpause' || k === 'play' || k === 'pause') {
        av.togglePause();
        showOsd(av.playing() ? 0 : 4000);
        window.setTimeout(() => showOsd(av.playing() ? 4000 : 0), 300);
      } else if (k === 'left' || k === 'rew') {
        seekBy(k === 'rew' ? -60000 : -10000);
      } else if (k === 'right' || k === 'ff') {
        seekBy(k === 'ff' ? 60000 : 10000);
      } else if (cur().type === X.Kind.EPISODE && (k === 'chup' || k === 'chdown')) {
        select(index + (k === 'chdown' ? 1 : -1));
      } else {
        showOsd();
      }
      return true;
    },
  };

  document.addEventListener('visibilitychange', onVisibility);
  stillTimer = window.setInterval(stillWatching, 60000);
  window.setTimeout(play, 0);
  return screen;
}
