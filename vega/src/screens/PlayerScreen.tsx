import * as Epg from '../lib/epg';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, BackHandler, FlatList, Image, Pressable, StyleSheet, Text, View} from 'react-native';
import {useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {KeplerVideoSurfaceView, VideoPlayer} from '@amazon-devices/react-native-w3cmedia';
import {APP_VERSION, C} from '../lib/theme';
import {Kind, Stream, liveUrl, seriesUrl, vodUrl} from '../lib/xtream';
import {Session, saveLastChannel} from '../lib/session';
import {describeNetwork} from '../lib/net';

interface Props {
  queue: Stream[];
  index: number;
  category: string; // categoria desde la que se abrio ("*" = Todos)
  onExit: () => void;
}

const LIVE_TIMEOUT = 20000;
const VOD_TIMEOUT = 40000;
// Reconexion automatica tras un corte (la imagen se congela, queda solo audio o el reproductor da error)
const STALL_LIVE = 7000; // sin avanzar el video este tiempo -> reconectar
const STALL_VOD = 15000;
const RECONNECT_TIMEOUT = 15000; // cada intento de reconexion
const GIVE_UP_MSG = 45000; // tras este tiempo sin exito se muestra el aviso (pero se sigue reintentando)
// Televisor apagado sin que el Fire TV se entere: tras horas sin tocar el control en vivo se pregunta
const IDLE_ASK = 4 * 60 * 60 * 1000;
const IDLE_EXIT_SEC = 60;
const ROW_H = 72;

/** En Vega los canales en vivo se piden como MPEG-TS directo (modo URL, sin MSE). */
function urlFor(st: Stream): string {
  const b = Session.base!;
  if (st.type === Kind.LIVE) {
    return liveUrl(b, Session.user, Session.pass, st.id, 'ts');
  }
  if (st.type === Kind.EPISODE) {
    return seriesUrl(b, Session.user, Session.pass, st.id, st.ext || 'mp4');
  }
  return vodUrl(b, Session.user, Session.pass, st.id, st.ext || 'mp4');
}

const fmt = (sec: number) => {
  if (!isFinite(sec) || sec < 0) {
    sec = 0;
  }
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const p2 = (n: number) => (n < 10 ? '0' : '') + n;
  return h > 0 ? `${h}:${p2(m)}:${p2(s)}` : `${p2(m)}:${p2(s)}`;
};

function PanelRow(p: {st: Stream; n: number; current: boolean; preferred: boolean; onFocus: () => void; onPress: () => void}) {
  const [f, setF] = useState(false);
  Epg.useEpg(p.st.type === Kind.LIVE ? p.st.id : null);
  const guide = p.st.type === Kind.LIVE ? Epg.nowLine(p.st.id) : null;
  return (
    <Pressable
      onFocus={() => {
        setF(true);
        p.onFocus();
      }}
      onBlur={() => setF(false)}
      onPress={p.onPress}
      hasTVPreferredFocus={p.preferred}
      style={[s.prow, f ? s.focused : s.idle]}>
      <Text style={s.pnum}>{p.n}</Text>
      <View style={s.plogo}>{p.st.icon ? <Image source={{uri: p.st.icon}} style={s.fill} resizeMode="contain" /> : null}</View>
      <View style={s.ptexts}>
        <Text numberOfLines={1} style={[s.pname, p.current && !f && s.pcurrent]}>
          {p.st.name}
        </Text>
        {guide ? (
          <Text numberOfLines={1} style={[s.pguide, f && s.pguideOn]}>
            {guide}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

export function PlayerScreen({queue, index, category, onExit}: Props) {
  const [idx, setIdx] = useState(index);
  const [phase, setPhase] = useState<'loading' | 'playing' | 'error'>('loading');
  const [buffering, setBuffering] = useState(false);
  const [paused, setPaused] = useState(false);
  const [overlay, setOverlay] = useState(true);
  const [panel, setPanel] = useState(false);
  const [support, setSupport] = useState('');
  const [errDetail, setErrDetail] = useState('');
  const [pos, setPos] = useState({t: 0, d: 0});
  const [reconnecting, setReconnecting] = useState(false);
  const [stillAsk, setStillAsk] = useState(0); // segundos que faltan para salir ("¿Sigues viendo?"); 0 = no
  const lastKey = useRef(Date.now());

  const player = useRef<VideoPlayer | null>(null);
  const surface = useRef<string | null>(null);
  const idxRef = useRef(index);
  const gen = useRef(0);
  const timers = useRef<{load?: any; overlay?: any; panel?: any; zap?: any}>({});
  const started = useRef(false);
  // vigilancia de cortes
  const everPlayed = useRef(false); // este contenido ya llego a reproducirse (un fallo posterior = corte)
  const pausedRef = useRef(false);
  const resumeAt = useRef(0); // peliculas/series: segundo donde retomar tras reconectar
  const watch = useRef({t: -1, frames: -1, tAt: 0, fAt: 0, framesWork: false});
  const retry = useRef({n: 0, since: 0, timer: undefined as any});

  const current = queue[idx];
  const live = current.type === Kind.LIVE;
  // guia del canal en vivo: se repinta al llegar y cada 30 s (avance del programa)
  Epg.useEpg(live ? current.id : null, 30000);
  const epgNow = live ? Epg.now(current.id) : null;
  const epgNext = live ? Epg.next(current.id) : null;
  // Vega no puede saltar en MKV (el reproductor del sistema rechaza el salto): no se ofrece y se avisa.
  const noSeek = !live && (current.ext || '').toLowerCase() === 'mkv';
  const [seekMsg, setSeekMsg] = useState(false);
  const seekMsgTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    seekMsgTimer.current && clearTimeout(seekMsgTimer.current);
  }, []);

  // ---- overlay inferior
  const showOverlay = useCallback(() => {
    setOverlay(true);
    clearTimeout(timers.current.overlay);
    timers.current.overlay = setTimeout(() => setOverlay(false), 4500);
  }, []);

  // ---- fallo: mensaje + datos de soporte (red, canal, cuenta, hora, version)
  const fail = useCallback(async (why: string) => {
    clearTimeout(timers.current.load);
    if (everPlayed.current) {
      reconnectLater(why); // ya estaba reproduciendo: es un corte, se reintenta solo
      return;
    }
    try {
      player.current && player.current.pause();
    } catch {}
    setPhase('error');
    setErrDetail(why);
    const net = await describeNetwork();
    const st = queue[idxRef.current];
    const d = new Date();
    const p2 = (n: number) => (n < 10 ? '0' : '') + n;
    setSupport(
      `${net}\nCanal: ${st.name}   ·   Cuenta: ${Session.user}   ·   ${p2(d.getDate())}/${p2(d.getMonth() + 1)} ${p2(
        d.getHours(),
      )}:${p2(d.getMinutes())}   ·   ${APP_VERSION}`,
    );
    // reconnectLater solo usa refs y setters: no hace falta en las dependencias
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue]);

  // ---- reproduccion
  const start = useCallback(
    async (i: number, reconnect = false) => {
      const g = ++gen.current;
      if (!reconnect) {
        // contenido nuevo o reintento manual: empieza de cero
        everPlayed.current = false;
        resumeAt.current = 0;
        resetRetry();
      }
      idxRef.current = i;
      setIdx(i);
      if (!reconnect || phaseRef.current !== 'error') {
        setPhase('loading');
      }
      setPaused(false);
      pausedRef.current = false;
      setErrDetail('');
      clearTimeout(timers.current.load);
      if (!reconnect) {
        showOverlay();
      }
      if (reconnect && player.current) {
        // reproductor nuevo: un corte puede dejar la imagen congelada o solo el audio, y no se recupera solo
        const old = player.current;
        player.current = null;
        try {
          old.pause();
        } catch {}
        await old.deinitialize().catch(() => {});
        await new Promise<void>(r => setTimeout(() => r(), 400)); // cuentas de 1 conexion: que se cierre la anterior
        if (g !== gen.current) {
          return;
        }
      }
      let p = player.current;
      if (!p) {
        p = new VideoPlayer();
        await p.initialize();
        if (g !== gen.current) {
          return;
        }
        player.current = p;
        attachListeners(p);
        if (surface.current) {
          p.setSurfaceHandle(surface.current);
        }
      }
      const st = queue[i];
      started.current = false;
      try {
        p.autoplay = true;
        p.src = urlFor(st);
        p.play();
      } catch (e: any) {
        fail('error al iniciar: ' + (e && e.message ? e.message : e));
        return;
      }
      watch.current = {t: -1, frames: -1, tAt: Date.now(), fAt: Date.now(), framesWork: false};
      timers.current.load = setTimeout(
        () => {
          if (g === gen.current && !started.current) {
            fail('tiempo de espera agotado');
          }
        },
        reconnect ? RECONNECT_TIMEOUT : st.type === Kind.LIVE ? LIVE_TIMEOUT : VOD_TIMEOUT,
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queue, fail, showOverlay],
  );

  // ---- reconexion automatica
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  function resetRetry() {
    clearTimeout(retry.current.timer);
    retry.current = {n: 0, since: 0, timer: undefined};
    setReconnecting(false);
  }

  function reconnectLater(why: string) {
    const r = retry.current;
    if (r.timer) {
      return; // ya hay un reintento en camino
    }
    clearTimeout(timers.current.load);
    started.current = false;
    const now = Date.now();
    if (!r.since) {
      r.since = now;
    }
    r.n++;
    setReconnecting(true);
    setBuffering(false);
    setErrDetail(why);
    if (now - r.since > GIVE_UP_MSG && phaseRef.current !== 'error') {
      showReconnectError(); // lleva rato sin volver: aviso con datos de soporte, pero sigue intentando
    }
    // 1 s, 2 s, 4 s y luego cada 5 s mientras dure el corte
    const delay = Math.min(1000 * Math.pow(2, r.n - 1), 5000);
    const g = gen.current;
    r.timer = setTimeout(() => {
      r.timer = undefined;
      if (g === gen.current) {
        start(idxRef.current, true);
      }
    }, delay);
  }

  const showReconnectError = async () => {
    setPhase('error');
    const net = await describeNetwork();
    const st = queue[idxRef.current];
    const d = new Date();
    const p2 = (n: number) => (n < 10 ? '0' : '') + n;
    setSupport(
      `${net}\nCanal: ${st.name}   ·   Cuenta: ${Session.user}   ·   ${p2(d.getDate())}/${p2(d.getMonth() + 1)} ${p2(
        d.getHours(),
      )}:${p2(d.getMinutes())}   ·   ${APP_VERSION}`,
    );
  };

  // Vigilante: si el video deja de avanzar (imagen congelada, solo audio o carga eterna), reconecta.
  useEffect(() => {
    const iv = setInterval(() => {
      const p = player.current;
      if (!p || !started.current || pausedRef.current || retry.current.timer) {
        return;
      }
      const now = Date.now();
      const w = watch.current;
      let t = -1;
      try {
        t = p.currentTime;
      } catch {}
      if (t !== w.t) {
        w.t = t;
        w.tAt = now;
      }
      let frames = -1;
      try {
        const q: any = (p as any).getVideoPlaybackQuality();
        frames = q && typeof q.totalVideoFrames === 'number' ? q.totalVideoFrames : -1;
      } catch {}
      if (frames > 0) {
        w.framesWork = true;
      }
      if (frames !== w.frames) {
        w.frames = frames;
        w.fAt = now;
      }
      const limit = queue[idxRef.current].type === Kind.LIVE ? STALL_LIVE : STALL_VOD;
      if (now - w.tAt > limit) {
        reconnectLater('la imagen dejo de avanzar');
      } else if (w.framesWork && now - w.fAt > limit) {
        reconnectLater('solo audio: el video dejo de avanzar');
      }
    }, 1000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const attachListeners = (p: VideoPlayer) => {
    p.addEventListener('playing', (() => {
      if (player.current !== p) {
        return; // evento de un reproductor ya descartado
      }
      const first = !started.current;
      started.current = true;
      everPlayed.current = true;
      clearTimeout(timers.current.load);
      setPhase('playing');
      setBuffering(false);
      setReconnecting(false);
      resetRetry();
      watch.current = {t: -1, frames: -1, tAt: Date.now(), fAt: Date.now(), framesWork: watch.current.framesWork};
      if (first && resumeAt.current > 0) {
        // pelicula/serie tras reconectar: vuelve al punto donde se corto
        const at = resumeAt.current;
        try {
          p.currentTime = at;
        } catch {}
      }
      const st = queue[idxRef.current];
      if (st.type === Kind.LIVE) {
        saveLastChannel(st.id, category);
      }
    }) as any);
    p.addEventListener('waiting', (() => player.current === p && setBuffering(true)) as any);
    p.addEventListener('timeupdate', (() => {
      if (player.current !== p) {
        return;
      }
      setPos({t: p.currentTime, d: p.duration});
      if (queue[idxRef.current].type !== Kind.LIVE && p.currentTime > 1) {
        resumeAt.current = p.currentTime;
      }
    }) as any);
    p.addEventListener('error', (() => {
      if (player.current !== p) {
        return;
      }
      const code = p.error ? (p.error as any).code : '?';
      fail('error del reproductor ' + code);
    }) as any);
    p.addEventListener('ended', (() => {
      if (player.current !== p) {
        return;
      }
      const st = queue[idxRef.current];
      if (st.type === Kind.LIVE) {
        reconnectLater('el canal se corto'); // un canal en vivo no deberia terminar: reconecta
      } else if (st.type === Kind.EPISODE && idxRef.current + 1 < queue.length) {
        start(idxRef.current + 1); // serie: siguiente episodio
      } else {
        onExit();
      }
    }) as any);
  };

  useEffect(() => {
    start(index);
    const t = timers.current;
    return () => {
      gen.current++;
      clearTimeout(t.load);
      clearTimeout(t.overlay);
      clearTimeout(t.panel);
      clearTimeout(t.zap);
      clearTimeout(retry.current.timer);
      const p = player.current;
      player.current = null;
      if (p) {
        try {
          p.pause();
        } catch {}
        p.deinitialize().catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- cambio de canal: corta ya y abre el nuevo con una pequena espera
  // (libera la conexion anterior en cuentas de 1 conexion; no abre uno por cada canal si se mantiene pulsado)
  const zapTo = (i: number) => {
    if (i < 0 || i >= queue.length) {
      return;
    }
    gen.current++;
    resetRetry();
    everPlayed.current = false;
    started.current = false;
    try {
      player.current && player.current.pause();
    } catch {}
    idxRef.current = i;
    setIdx(i);
    setPhase('loading');
    showOverlay();
    clearTimeout(timers.current.zap);
    timers.current.zap = setTimeout(() => start(i), 450);
  };
  const zap = (d: number) => zapTo((idxRef.current + d + queue.length) % queue.length);

  // ---- lista de canales
  const openPanel = () => {
    if (!live || queue.length < 2) {
      showOverlay();
      return;
    }
    setOverlay(false);
    setPanel(true);
    bumpPanel();
  };
  const bumpPanel = () => {
    clearTimeout(timers.current.panel);
    timers.current.panel = setTimeout(() => setPanel(false), 10000);
  };

  // ---- "¿Sigues viendo?": en vivo, tras horas sin tocar el control (TV apagada), sale al menu
  useEffect(() => {
    if (!live) {
      return;
    }
    const iv = setInterval(() => {
      setStillAsk(n => {
        if (n > 0) {
          if (n <= 1) {
            onExit();
            return 0;
          }
          return n - 1;
        }
        return Date.now() - lastKey.current > IDLE_ASK ? IDLE_EXIT_SEC : 0;
      });
    }, 1000);
    return () => clearInterval(iv);
  }, [live, onExit]);

  // ---- control remoto
  useTVEventHandler(evt => {
    if (!evt || evt.eventKeyAction === 1) {
      return; // solo al presionar (no al soltar)
    }
    lastKey.current = Date.now();
    if (stillAsk > 0) {
      setStillAsk(0); // sigue viendo: cualquier tecla cierra el aviso
      return;
    }
    if (panel) {
      if (evt.eventType === 'left' || evt.eventType === 'right') {
        setPanel(false);
      }
      return; // la lista maneja arriba/abajo/OK
    }
    const t = evt.eventType;
    if (phase === 'error' && (t === 'select' || t === 'enter')) {
      start(idxRef.current); // reintentar
      return;
    }
    if (live) {
      if (t === 'up' || t === 'channel_up') {
        zap(-1);
      } else if (t === 'down' || t === 'channel_down') {
        zap(1);
      } else if (t === 'select' || t === 'enter') {
        openPanel();
      } else {
        showOverlay();
      }
      return;
    }
    const p = player.current;
    if (!p) {
      return;
    }
    if (t === 'select' || t === 'enter' || t === 'playpause') {
      if (p.paused) {
        p.play();
        setPaused(false);
        pausedRef.current = false;
        watch.current.tAt = watch.current.fAt = Date.now();
      } else {
        p.pause();
        setPaused(true);
        pausedRef.current = true;
      }
      showOverlay();
    } else if (t === 'left' || t === 'right' || t === 'skip_backward' || t === 'skip_forward') {
      if ((queue[idxRef.current].ext || '').toLowerCase() === 'mkv') {
        setSeekMsg(true);
        if (seekMsgTimer.current) {
          clearTimeout(seekMsgTimer.current);
        }
        seekMsgTimer.current = setTimeout(() => setSeekMsg(false), 3000);
        showOverlay();
        return;
      }
      // Algunas peliculas no informan duracion: igual se permite saltar.
      const delta = t === 'left' || t === 'skip_backward' ? -10 : 10;
      const d = p.duration;
      let target = Math.max(0, p.currentTime + delta);
      if (isFinite(d) && d > 0) {
        target = Math.min(target, d - 1);
      }
      try {
        p.currentTime = target;
      } catch {}
      showOverlay();
    } else {
      showOverlay();
    }
  });

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      lastKey.current = Date.now();
      if (stillAsk > 0) {
        setStillAsk(0);
        return true;
      }
      if (panel) {
        setPanel(false);
        return true;
      }
      onExit();
      return true;
    });
    return () => sub.remove();
  }, [panel, onExit, stillAsk]);

  const keys = live ? 'OK: reintentar     ↑ ↓: otro canal     ATRÁS: volver' : 'OK: reintentar     ATRÁS: volver';

  return (
    <View style={s.root}>
      <KeplerVideoSurfaceView
        style={s.video}
        onSurfaceViewCreated={(h: string) => {
          surface.current = h;
          player.current && player.current.setSurfaceHandle(h);
        }}
        onSurfaceViewDestroyed={(h: string) => {
          surface.current = null;
          player.current && player.current.clearSurfaceHandle(h);
        }}
      />

      {(phase === 'loading' || buffering || reconnecting) && phase !== 'error' ? (
        <View style={s.centerAbs}>
          <ActivityIndicator color={C.accentLight} size="large" />
          {reconnecting ? (
            <Text style={s.status}>Reconectando…</Text>
          ) : phase === 'loading' ? (
            <Text style={s.status}>Cargando…</Text>
          ) : null}
        </View>
      ) : null}

      {phase === 'error' ? (
        <View style={s.centerAbs}>
          <View style={s.errBox}>
            <Text style={s.errHead}>
              {live ? 'No pudimos reproducir este canal en este momento.' : 'No pudimos reproducir este contenido en este momento.'}
            </Text>
            {reconnecting ? <Text style={s.errSmall}>Seguimos intentando reconectar…</Text> : null}
            {Session.devMode && errDetail ? <Text style={s.errSmall}>Detalle: {errDetail}</Text> : null}
            <Text style={s.errKeys}>{keys}</Text>
            <Text style={s.errSmall}>{support}</Text>
          </View>
        </View>
      ) : null}

      {overlay && !panel ? (
        <View style={s.overlay}>
          <Text style={s.title} numberOfLines={1}>
            {current.name}
          </Text>
          {live && epgNow ? (
            <>
              <View style={s.epgRow}>
                <Text style={[s.epgNow, s.flex1]} numberOfLines={1}>
                  {'Ahora: ' + epgNow.title}
                </Text>
                <Text style={[s.epgNow, s.epgHours]}>{Epg.hours(epgNow)}</Text>
              </View>
              {epgNow.description ? (
                <Text style={s.epgDesc} numberOfLines={2}>
                  {epgNow.description}
                </Text>
              ) : null}
              <View style={s.bar}>
                <View style={[s.barFill, {width: `${Math.round(Epg.progress(epgNow) * 100)}%`}]} />
              </View>
            </>
          ) : null}
          {live && epgNext ? (
            <Text style={s.epgNext} numberOfLines={1}>
              {'Después: ' + Epg.startTime(epgNext) + '   ' + epgNext.title}
            </Text>
          ) : null}
          <Text style={s.info}>
            {live
              ? 'EN VIVO   •   ↑ ↓ cambiar canal   •   OK: lista de canales'
              : `${paused ? 'Pausado' : 'Reproduciendo'}   ${fmt(pos.t)}${isFinite(pos.d) && pos.d > 0 ? ' / ' + fmt(pos.d) : ''}${noSeek ? '' : '   •   ← → adelantar / retroceder'}`}
          </Text>
          {!live && pos.d > 0 ? (
            <View style={s.bar}>
              <View style={[s.barFill, {width: `${Math.min(100, (pos.t / pos.d) * 100)}%`}]} />
            </View>
          ) : null}
        </View>
      ) : null}

      {seekMsg ? (
        <View style={s.toastWrap} pointerEvents="none">
          <Text style={s.toast}>Esta película no permite adelantar en este equipo</Text>
        </View>
      ) : null}

      {stillAsk > 0 ? (
        <View style={s.centerAbs}>
          <View style={s.errBox}>
            <Text style={s.errHead}>¿Sigues viendo?</Text>
            <Text style={s.errKeys}>Presiona cualquier botón para continuar.</Text>
            <Text style={s.errSmall}>Volveremos al menú en {stillAsk} s.</Text>
          </View>
        </View>
      ) : null}

      {panel ? (
        <View style={s.panel}>
          <Text style={s.panelTitle}>Canales</Text>
          <Text style={s.panelHint}>↑ ↓ elegir   •   OK: ver   •   ATRÁS: cerrar</Text>
          <FlatList
            data={queue}
            keyExtractor={(st, i) => st.id + ':' + i}
            initialScrollIndex={Math.max(0, idx - 3)}
            getItemLayout={(_, i) => ({length: ROW_H, offset: ROW_H * i, index: i})}
            renderItem={({item, index: i}) => (
              <PanelRow
                st={item}
                n={i + 1}
                current={i === idx}
                preferred={i === idx}
                onFocus={bumpPanel}
                onPress={() => {
                  setPanel(false);
                  if (i !== idxRef.current) {
                    zapTo(i);
                  }
                }}
              />
            )}
          />
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1, backgroundColor: '#000'},
  video: {position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 0},
  fill: {width: '100%', height: '100%'},
  centerAbs: {position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center'},
  toastWrap: {position: 'absolute', left: 0, right: 0, bottom: 200, alignItems: 'center'},
  toast: {
    color: C.text,
    fontSize: 26,
    backgroundColor: 'rgba(0,0,0,0.8)',
    paddingHorizontal: 28,
    paddingVertical: 14,
    borderRadius: 12,
  },
  status: {color: C.text, fontSize: 24, marginTop: 16},
  errBox: {width: 1100, backgroundColor: 'rgba(0,0,0,0.9)', borderRadius: 20, padding: 40},
  errHead: {color: C.text, fontSize: 32, textAlign: 'center'},
  errKeys: {color: C.text, fontSize: 24, textAlign: 'center', marginTop: 24},
  errSmall: {color: C.muted, fontSize: 20, textAlign: 'center', marginTop: 20},
  overlay: {position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.7)', paddingHorizontal: 72, paddingVertical: 36},
  title: {color: C.text, fontSize: 38},
  info: {color: C.muted, fontSize: 22, marginTop: 6},
  bar: {height: 8, backgroundColor: '#333', borderRadius: 4, marginTop: 16, overflow: 'hidden'},
  barFill: {height: 8, backgroundColor: C.accentLight},
  panel: {position: 'absolute', left: 0, top: 0, bottom: 0, width: 600, backgroundColor: 'rgba(10,23,34,0.94)', paddingHorizontal: 24, paddingTop: 36, paddingBottom: 16},
  panelTitle: {color: C.text, fontSize: 32},
  panelHint: {color: C.muted, fontSize: 19, marginBottom: 14},
  prow: {height: ROW_H - 6, marginBottom: 6, flexDirection: 'row', alignItems: 'center', borderRadius: 10, paddingHorizontal: 10},
  focused: {backgroundColor: C.accent},
  idle: {backgroundColor: 'transparent'},
  pnum: {width: 56, color: C.muted, fontSize: 20, textAlign: 'right'},
  plogo: {width: 64, height: 52, marginLeft: 14, borderRadius: 8, backgroundColor: C.logoBg, padding: 3},
  ptexts: {marginLeft: 16, flex: 1},
  pname: {color: C.text, fontSize: 24},
  pguide: {color: C.muted, fontSize: 17, marginTop: 2},
  pguideOn: {color: C.text},
  epgRow: {flexDirection: 'row', alignItems: 'center'},
  flex1: {flex: 1},
  epgNow: {color: C.text, fontSize: 28, marginTop: 8},
  epgHours: {marginLeft: 24},
  epgDesc: {color: C.muted, fontSize: 21, marginTop: 4},
  epgNext: {color: C.muted, fontSize: 22, marginTop: 6},
  pcurrent: {color: C.accentLight},
});
