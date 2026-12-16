import {nowLine as epgLine, useEpg} from '../lib/epg';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, BackHandler, FlatList, Image, Pressable, StyleSheet, Text, View, findNodeHandle} from 'react-native';
import {TVFocusGuideView, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {Btn, Field} from '../components/ui';
import {PinDialog, PinMode} from '../components/PinDialog';
import {AccountDialog} from '../components/AccountDialog';
import {APP_VERSION, C} from '../lib/theme';
import {ApiError, Category, Kind, Stream, categories, streams} from '../lib/xtream';
import {Session, logout, saveSession} from '../lib/session';
import {Parental, hasPin, isAdult} from '../lib/parental';
import {describeNetwork} from '../lib/net';

const ALL: Category = {id: '*', name: 'Todos'};
const ROW_H = 84;
const CAT_H = 58;
const POSTER_W = 200;
const POSTER_H = 340;
const CARD_W = POSTER_W + 12; // ancho de la tarjeta + margenes

interface Props {
  active: boolean; // es la pantalla visible (las demas quedan debajo)
  resume: boolean; // al abrir la app: retomar el ultimo canal
  onOpenSeries: (s: Stream) => void;
  onOpenMovie: (s: Stream) => void; // ficha de la pelicula antes de reproducir
  onPlay: (queue: Stream[], index: number, category: string) => void;
  onLogout: () => void;
}

// ------------------------------------------------------------------ elementos de lista

function CatItem(p: {
  cat: Category;
  current: boolean;
  focused: boolean; // lo decide la pantalla: asi nunca quedan dos categorias resaltadas
  onFocus: (ref: any) => void;
  onBlur: () => void;
  onPress: () => void;
  preferred: boolean;
  rightTag: number | null; // a donde va el cursor con DERECHA (el canal); null = se queda aqui
}) {
  const f = p.focused;
  const ref = useRef<any>(null);
  // DERECHA: al canal (destino fijo, para no "buscar" el elemento mas cercano, que a veces era la barra)
  const self = ref.current ? findNodeHandle(ref.current) : null;
  const right = p.rightTag || self || undefined;
  const label = isAdult(p.cat.name) ? (Parental.unlocked ? '🔓 ' : '🔒 ') + p.cat.name : p.cat.name;
  return (
    <Pressable
      ref={ref}
      {...({nextFocusRight: right} as any)}
      onFocus={() => p.onFocus(ref.current)}
      onBlur={p.onBlur}
      onPress={p.onPress}
      hasTVPreferredFocus={p.preferred}
      style={s.catWrap}>
      {/* El resaltado va en una vista con key: al cambiar se crea una nueva en vez de recolorear la anterior
          (Vega a veces aplica el cambio de color a la fila equivocada mientras la lista se desplaza). */}
      <View key={f ? 'on' : 'off'} style={[s.cat, f ? s.itemFocused : s.itemIdle]}>
        <Text numberOfLines={1} style={[s.catText, p.current && !f && s.catCurrent]}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

/** Al pulsar un elemento se pasa su referencia, para devolverle el foco al volver a esta pantalla. */
type PressWithRef = (ref: any) => void;

function ChannelRow(p: {item: Stream; onPress: PressWithRef; onFocus: (ref: any) => void; onFirst?: (ref: any) => void}) {
  const [f, setF] = useState(false);
  useEpg(p.item.id); // se vuelve a dibujar al llegar la guia del canal
  const guide = epgLine(p.item.id);
  const ref = useRef<any>(null);
  const onFirst = p.onFirst;
  useEffect(() => {
    onFirst && onFirst(ref.current); // primer elemento: destino de DERECHA desde las categorias
  }, [onFirst]);
  return (
    <Pressable
      ref={ref}
      onFocus={() => {
        setF(true);
        p.onFocus(ref.current);
      }}
      onBlur={() => setF(false)}
      onPress={() => p.onPress(ref.current)}
      style={s.row}>
      {/* fondo de resaltado aparte y con key (ver CatItem): se crea de nuevo en cada cambio */}
      <View key={f ? 'on' : 'off'} style={[s.hl, s.hlRow, f ? s.itemFocused : s.itemIdle]} />
      <View style={s.rowIcon}>
        {p.item.icon ? <Image source={{uri: p.item.icon}} style={s.rowIconImg} resizeMode="contain" /> : null}
      </View>
      <View style={s.rowTexts}>
        <Text numberOfLines={1} style={s.rowName}>
          {p.item.name}
        </Text>
        {guide ? (
          <Text numberOfLines={1} style={[s.rowGuide, f && s.rowGuideOn]}>
            {guide}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

function PosterCard(p: {item: Stream; onPress: PressWithRef; onFocus: (ref: any) => void; onFirst?: (ref: any) => void}) {
  const [f, setF] = useState(false);
  const ref = useRef<any>(null);
  const onFirst = p.onFirst;
  useEffect(() => {
    onFirst && onFirst(ref.current); // primer elemento: destino de DERECHA desde las categorias
  }, [onFirst]);
  return (
    <Pressable
      ref={ref}
      onFocus={() => {
        setF(true);
        p.onFocus(ref.current);
      }}
      onBlur={() => setF(false)}
      onPress={() => p.onPress(ref.current)}
      style={s.card}>
      <View key={f ? 'on' : 'off'} style={[s.hl, s.hlCard, f ? s.itemFocused : s.itemIdle]} />
      <View style={s.poster}>
        {p.item.icon ? <Image source={{uri: p.item.icon}} style={s.posterImg} resizeMode="cover" /> : null}
      </View>
      <Text numberOfLines={2} style={s.cardText}>
        {p.item.name}
      </Text>
    </Pressable>
  );
}

/** Boton con una lupa: la busqueda solo se abre al pulsarlo (pasar por encima no despliega el teclado). */
function SearchButton(p: {onPress: () => void; active: boolean; onFocus: () => void}) {
  const [f, setF] = useState(false);
  return (
    <Pressable
      onFocus={() => {
        setF(true);
        p.onFocus();
      }}
      onBlur={() => setF(false)}
      onPress={p.onPress}
      style={[s.searchBtn, p.active && s.searchBtnActive, f && s.searchBtnFocused]}>
      <View style={s.lens} />
      <View style={s.handle} />
    </Pressable>
  );
}

// ------------------------------------------------------------------ pantalla

export function HomeScreen({active, resume, onOpenSeries, onOpenMovie, onPlay, onLogout}: Props) {
  const [kind, setKind] = useState<Kind>(Kind.LIVE);
  const [cats, setCats] = useState<Category[]>([]);
  const [loadedCat, setLoadedCat] = useState(-1);
  const [items, setItems] = useState<Stream[]>([]);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{text: string; action?: () => void; hint?: string} | null>(null);
  const [dialog, setDialog] = useState<{mode: PinMode; onDone: () => void} | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [lockState, setLockState] = useState(Parental.unlocked); // fuerza repintado al bloquear/desbloquear
  const [net, setNet] = useState('');
  const [devMode, setDevMode] = useState(Session.devMode);
  // columnas de la cuadricula segun el ancho real disponible (no todas las pantallas miden igual)
  const [cols, setCols] = useState(4);
  const lastPressed = useRef<any>(null);
  // zona con el cursor: ATRAS lleva primero a la barra de arriba y, desde ahi, sale de la app
  const area = useRef<'top' | 'cats' | 'content'>('cats');
  const [focusedCat, setFocusedCat] = useState(-1); // categoria resaltada (una sola)
  const tabRefs = useRef<any[]>([]);
  const onTop = () => {
    area.current = 'top';
    setFocusedCat(-1);
  };
  // destino de DERECHA: el ultimo canal/pelicula con foco en esta categoria o, si no, el primero
  const contentTarget = useRef<any>(null);
  const catTarget = useRef<any>(null); // categoria con foco (para volver si el cursor se escapa)
  const [rightTag, setRightTag] = useState<number | null>(null);
  const setTarget = (r: any) => {
    contentTarget.current = r;
    const tag = r ? findNodeHandle(r) : null;
    setRightTag(prev => (prev === tag ? prev : tag));
  };
  const onCats = (r?: any) => {
    area.current = 'cats';
    if (r) {
      catTarget.current = r;
    }
  };
  const onContent = (r?: any) => {
    area.current = 'content';
    setFocusedCat(-1);
    if (r) {
      setTarget(r);
    }
  };
  const listChanged = useRef(false); // la lista se acaba de reemplazar (otra categoria)
  const onFirstItem = useCallback((r: any) => {
    setTarget(r);
    if (listChanged.current) {
      listChanged.current = false;
      // si el cursor estaba en la lista anterior, se habria quedado sin lugar: va al primero de la nueva
      if (area.current === 'content') {
        try {
          r && r.requestTVFocus();
        } catch {}
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const wasActive = useRef(active);

  const catCache = useRef(new Map<string, Category[]>());
  const streamCache = useRef(new Map<string, Stream[]>());
  const token = useRef(0);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const taps = useRef({n: 0, first: 0});
  const firstFocusDone = useRef(false);
  const kindKey = kind === Kind.LIVE ? 'L' : kind === Kind.SERIES ? 'S' : 'V';

  // ---- red al pie
  useEffect(() => {
    if (!active) {
      return;
    }
    let alive = true;
    const tick = async () => {
      const d = await describeNetwork();
      if (alive) {
        setNet(d);
      }
    };
    tick();
    const t = setInterval(tick, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [active]);

  // ---- al volver a esta pantalla: el cursor regresa al elemento que se abrio
  useEffect(() => {
    if (active && !wasActive.current && lastPressed.current) {
      const t = setTimeout(() => {
        try {
          lastPressed.current && lastPressed.current.requestTVFocus();
        } catch {}
      }, 50);
      wasActive.current = active;
      return () => clearTimeout(t);
    }
    wasActive.current = active;
  }, [active]);

  // ---- al volver a esta pantalla: el control parental pudo bloquearse (app en segundo plano)
  useEffect(() => {
    if (active && lockState !== Parental.unlocked) {
      setLockState(Parental.unlocked);
    }
  }, [active, lockState]);

  // si se volvio a bloquear estando dentro de una categoria protegida, mostrar el candado
  useEffect(() => {
    if (!Parental.unlocked && loadedCat >= 0 && loadedCat < cats.length && isAdult(cats[loadedCat].name) && items.length > 0) {
      loadStreams(cats, loadedCat, kind);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lockState]);

  const isLocked = useCallback(
    (c: Category | undefined) => !!c && !Parental.unlocked && isAdult(c.name),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lockState],
  );

  // ---- carga de datos
  const requestAccess = useCallback(async (onGranted: () => void) => {
    if (Parental.unlocked) {
      onGranted();
      return;
    }
    const exists = await hasPin();
    setDialog({
      mode: exists ? 'enter' : 'create',
      onDone: () => {
        setLockState(Parental.unlocked);
        onGranted();
      },
    });
  }, []);

  const loadStreams = useCallback(
    async (list: Category[], idx: number, k: Kind) => {
      if (idx < 0 || idx >= list.length) {
        return;
      }
      setLoadedCat(idx);
      const cat = list[idx];
      const my = ++token.current;
      if (!Parental.unlocked && isAdult(cat.name)) {
        setItems([]);
        setLoading(false);
        setMessage({
          text: 'Categoría protegida con control parental.',
          hint: 'Presiona OK para ingresar la contraseña',
          action: () => requestAccess(() => loadStreams(list, idx, k)),
        });
        return;
      }
      const prefix = k === Kind.LIVE ? 'L' : k === Kind.SERIES ? 'S' : 'V';
      const key = prefix + cat.id;
      let cached = streamCache.current.get(key);
      // La lista "Todos" ya trae todo el catalogo: cada categoria sale de ahi al instante, sin pedirla al servidor
      // (asi el contenido ya esta listo cuando se pulsa DERECHA).
      const all = streamCache.current.get(prefix + ALL.id);
      if (!cached && all && cat.id !== ALL.id) {
        cached = all.filter(st => st.categoryId === cat.id);
        if (cached.length > 0) {
          streamCache.current.set(key, cached);
        } else {
          cached = undefined; // por si el panel no informa la categoria en la lista completa
        }
      }
      if (cached) {
        setMessage(null);
        setItems(cached);
        return;
      }
      setLoading(true);
      setMessage(null);
      try {
        const res = await streams(Session.base!, Session.user, Session.pass, k, cat.id === ALL.id ? null : cat.id);
        if (my !== token.current) {
          return;
        }
        streamCache.current.set(key, res);
        setItems(res);
      } catch (e: any) {
        if (my !== token.current) {
          return;
        }
        setItems([]);
        setMessage({
          text: Session.devMode && e instanceof ApiError ? e.message : 'No se pudo cargar el contenido.',
          hint: 'Presiona OK para reintentar',
          action: () => loadStreams(list, idx, k),
        });
      } finally {
        if (my === token.current) {
          setLoading(false);
        }
      }
    },
    [requestAccess],
  );

  const loadCategories = useCallback(
    async (k: Kind) => {
      const key = k === Kind.LIVE ? 'L' : k === Kind.SERIES ? 'S' : 'V';
      const my = ++token.current;
      let list = catCache.current.get(key);
      if (!list) {
        setLoading(true);
        setMessage(null);
        try {
          list = await categories(Session.base!, Session.user, Session.pass, k);
          catCache.current.set(key, list);
        } catch (e: any) {
          if (my === token.current) {
            setLoading(false);
            setMessage({
              text: Session.devMode && e instanceof ApiError ? e.message : 'No se pudo cargar el contenido.',
              hint: 'Presiona OK para reintentar',
              action: () => loadCategories(k),
            });
          }
          return;
        }
        if (my !== token.current) {
          return;
        }
      }
      const full = [ALL, ...list];
      setCats(full);
      loadStreams(full, 0, k);
    },
    [loadStreams],
  );

  const switchKind = (k: Kind) => {
    if (k === kind && cats.length > 0) {
      return;
    }
    setKind(k);
    setQuery('');
    setSearchOpen(false);
    setItems([]);
    setLoadedCat(-1);
    loadCategories(k);
  };

  useEffect(() => {
    loadCategories(Kind.LIVE);
    if (resume && Session.lastChanId) {
      resumeLastChannel();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Al abrir la app: vuelve al ultimo canal (salvo que sea de una categoria protegida). */
  const resumeLastChannel = async () => {
    const id = Session.lastChanId;
    const cat = Session.lastChanCat || '*';
    try {
      const lc = await categories(Session.base!, Session.user, Session.pass, Kind.LIVE);
      const adult = new Set(lc.filter(c => isAdult(c.name)).map(c => c.id));
      if (adult.has(cat)) {
        return;
      }
      const all = await streams(Session.base!, Session.user, Session.pass, Kind.LIVE, cat === '*' ? null : cat);
      const q = all.filter(st => Parental.unlocked || !adult.has(st.categoryId));
      const idx = q.findIndex(st => st.id === id);
      if (idx >= 0) {
        onPlay(q, idx, cat);
      }
    } catch {
      // si falla, simplemente queda en el menu
    }
  };

  // ---- contenido visible (filtro de busqueda + control parental)
  const shown = useMemo(() => {
    const hidden = new Set(Parental.unlocked ? [] : cats.filter(c => isAdult(c.name)).map(c => c.id));
    const q = query.trim().toLowerCase();
    return items.filter(st => !hidden.has(st.categoryId) && (!q || st.name.toLowerCase().includes(q)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, query, cats, lockState]);

  useEffect(() => {
    listChanged.current = true;
    const t = setTimeout(() => (listChanged.current = false), 600);
    return () => clearTimeout(t);
  }, [shown]);

  // sin contenido enfocable, DERECHA no lleva a ningun lado (el cursor se queda en la categoria)
  useEffect(() => {
    if (loading || (shown.length === 0 && !(message && message.action))) {
      contentTarget.current = null;
      setRightTag(null);
    }
  }, [loading, shown, message]);

  // Respaldo: si con DERECHA desde una categoria el cursor no llega al contenido (se queda en la categoria o
  // se escapa a la barra de arriba), se lo lleva al contenido desde aqui.
  useTVEventHandler(evt => {
    if (!active || !evt || evt.eventKeyAction === 1 || evt.eventType !== 'right' || area.current !== 'cats') {
      return;
    }
    setTimeout(() => {
      if (area.current === 'content') {
        return; // el sistema ya movio el cursor al contenido
      }
      // el cursor se quedo en la categoria (Vega a veces ignora el destino) o se escapo a la barra
      const target = contentTarget.current || (area.current === 'top' ? catTarget.current : null);
      try {
        target && target.requestTVFocus();
      } catch {}
    }, 200);
  });

  // ---- acciones
  const onCatFocus = (idx: number, r?: any) => {
    onCats(r);
    setFocusedCat(idx);
    if (pending.current) {
      clearTimeout(pending.current);
    }
    if (idx === loadedCat) {
      return;
    }
    const prefix = kind === Kind.LIVE ? 'L' : kind === Kind.SERIES ? 'S' : 'V';
    if (streamCache.current.has(prefix + ALL.id) || streamCache.current.has(prefix + cats[idx].id)) {
      loadStreams(cats, idx, kind); // ya esta en memoria: al instante
      return;
    }
    // todavia hay que pedirla al servidor: con un pequeno retraso al recorrer las categorias
    pending.current = setTimeout(() => loadStreams(cats, idx, kind), 350);
  };

  const onCatPress = (idx: number) => {
    if (pending.current) {
      clearTimeout(pending.current);
    }
    if (isLocked(cats[idx])) {
      setLoadedCat(idx);
      requestAccess(() => loadStreams(cats, idx, kind));
    } else {
      loadStreams(cats, idx, kind);
    }
  };

  const open = (st: Stream, index: number, ref: any) => {
    lastPressed.current = ref;
    if (st.type === Kind.SERIES) {
      onOpenSeries(st);
      return;
    }
    if (st.type === Kind.VOD) {
      onOpenMovie(st);
      return;
    }
    const cat = loadedCat >= 0 && loadedCat < cats.length ? cats[loadedCat].id : '*';
    onPlay(shown, index, cat);
  };

  const onLogoPress = () => {
    const now = Date.now();
    if (now - taps.current.first > 6000) {
      taps.current = {n: 0, first: now};
    }
    if (++taps.current.n >= 7) {
      taps.current.n = 0;
      Session.devMode = !Session.devMode;
      setDevMode(Session.devMode);
      saveSession();
    }
  };

  const onParentalButton = async () => {
    const exists = await hasPin();
    setDialog({
      mode: exists ? 'menu' : 'create',
      onDone: () => {
        setLockState(Parental.unlocked);
        if (loadedCat >= 0) {
          loadStreams(cats, loadedCat, kind);
        }
      },
    });
  };

  // ---- boton atras: limpia la busqueda antes de salir
  useEffect(() => {
    if (!active) {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (dialog) {
        setDialog(null);
        return true;
      }
      if (accountOpen) {
        setAccountOpen(false);
        return true;
      }
      if (query || searchOpen) {
        setQuery('');
        setSearchOpen(false);
        return true;
      }
      if (area.current !== 'top') {
        // primero sube a la barra de arriba (pestaña actual); otro ATRAS ya sale de la app
        const i = kind === Kind.LIVE ? 0 : kind === Kind.VOD ? 1 : 2;
        try {
          tabRefs.current[i] && tabRefs.current[i].requestTVFocus();
          area.current = 'top';
          return true;
        } catch {}
      }
      return false;
    });
    return () => sub.remove();
  }, [active, query, searchOpen, dialog, accountOpen, kind]);

  if (dialog) {
    return (
      <PinDialog
        mode={dialog.mode}
        onDone={() => {
          const d = dialog;
          setDialog(null);
          d.onDone();
        }}
        onCancel={() => setDialog(null)}
      />
    );
  }

  if (accountOpen) {
    return (
      <AccountDialog
        onParental={() => {
          setAccountOpen(false);
          onParentalButton();
        }}
        onClose={() => setAccountOpen(false)}
      />
    );
  }

  const live = kind === Kind.LIVE;
  const preferredCat = !firstFocusDone.current && cats.length > 0;
  if (preferredCat) {
    firstFocusDone.current = true;
  }

  return (
    <View style={s.root}>
      {/* ---- barra superior */}
      <View style={s.top}>
        <Pressable onPress={onLogoPress} onFocus={onTop} style={s.logoBtn}>
          <Image source={require('../assets/logo.png')} style={s.logo} resizeMode="contain" />
        </Pressable>
        <Btn
          ref={r => (tabRefs.current[0] = r)}
          label="TV en vivo"
          selected={kind === Kind.LIVE}
          onFocus={onTop}
          onPress={() => switchKind(Kind.LIVE)}
          style={s.tab}
        />
        <Btn
          ref={r => (tabRefs.current[1] = r)}
          label="Películas"
          selected={kind === Kind.VOD}
          onFocus={onTop}
          onPress={() => switchKind(Kind.VOD)}
          style={s.tab}
        />
        <Btn
          ref={r => (tabRefs.current[2] = r)}
          label="Series"
          selected={kind === Kind.SERIES}
          onFocus={onTop}
          onPress={() => switchKind(Kind.SERIES)}
          style={s.tab}
        />
        {searchOpen ? (
          <Field
            autoFocus
            value={query}
            onChangeText={setQuery}
            placeholder="Buscar"
            returnKeyType="search"
            onFocus={onTop}
            onBlur={() => {
              // si se sale sin escribir nada, vuelve a quedar solo la lupa
              if (!query.trim()) {
                setSearchOpen(false);
              }
            }}
            style={s.search}
          />
        ) : (
          <SearchButton active={!!query} onFocus={onTop} onPress={() => setSearchOpen(true)} />
        )}
        <View style={s.spacer} />
        <Btn small label="Cuenta" onFocus={onTop} onPress={() => setAccountOpen(true)} style={s.tab} />
        <Btn
          small
          label="Salir"
          onFocus={onTop}
          style={s.tab}
          onPress={async () => {
            await logout();
            onLogout();
          }}
        />
      </View>

      {/* ---- cuerpo */}
      <View style={s.body}>
        {/* autoFocus: al volver a las categorias el cursor va a la ultima elegida, no a la de al lado */}
        <TVFocusGuideView autoFocus style={s.cats}>
          <FlatList
            data={cats}
            keyExtractor={(c, i) => kindKey + c.id + ':' + i}
            renderItem={({item, index}) => (
              <CatItem
                cat={item}
                current={index === loadedCat}
                preferred={preferredCat && index === 0}
                focused={index === focusedCat}
                onFocus={r => onCatFocus(index, r)}
                onBlur={() => setFocusedCat(f => (f === index ? -1 : f))}
                rightTag={rightTag}
                onPress={() => onCatPress(index)}
              />
            )}
            getItemLayout={(_, i) => ({length: CAT_H, offset: CAT_H * i, index: i})}
            extraData={[loadedCat, lockState, rightTag, focusedCat]}
          />
        </TVFocusGuideView>
        {/* toda el area de contenido recibe el foco hacia la derecha (aunque la lista sea corta) y
            desde arriba de la lista no se sube a la barra: a la barra se llega desde las categorias o con ATRAS */}
        <TVFocusGuideView
          autoFocus
          trapFocusUp
          style={s.content}
          onLayout={e => {
            const n = Math.max(1, Math.floor(e.nativeEvent.layout.width / CARD_W));
            if (n !== cols) {
              setCols(n);
            }
          }}>
          {loading ? (
            <ActivityIndicator color={C.accentLight} size="large" style={s.center} />
          ) : message ? (
            <View style={s.center}>
              {message.action ? (
                <Btn
                  ref={r => {
                    if (r && contentTarget.current !== r) {
                      setTarget(r);
                    }
                  }}
                  label={message.text + '\n' + (message.hint || '')}
                  onFocus={onContent}
                  onPress={message.action}
                  style={s.msgBtn} textStyle={s.msgText} multiline />
              ) : (
                <Text style={s.msgText}>{message.text}</Text>
              )}
            </View>
          ) : shown.length === 0 && loadedCat >= 0 ? (
            <Text style={[s.msgText, s.center]}>
              {query ? `Sin resultados para "${query}".` : 'No hay contenido en esta categoría.'}
            </Text>
          ) : live ? (
            <FlatList
              key={'live' + loadedCat /* otra categoria: lista nueva, desde arriba (si no, queda desplazada y vacia) */}
              data={shown}
              keyExtractor={(it, i) => it.id + ':' + i}
              renderItem={({item, index}) => (
                <ChannelRow
                  item={item}
                  onFocus={onContent}
                  onFirst={index === 0 ? onFirstItem : undefined}
                  onPress={ref => open(item, index, ref)}
                />
              )}
              getItemLayout={(_, i) => ({length: ROW_H, offset: ROW_H * i, index: i})}
              initialNumToRender={12}
              windowSize={7}
            />
          ) : (
            <FlatList
              key={'grid' + kindKey + cols + ':' + loadedCat}
              data={shown}
              numColumns={cols}
              keyExtractor={(it, i) => it.id + ':' + i}
              renderItem={({item, index}) => (
                <PosterCard
                  item={item}
                  onFocus={onContent}
                  onFirst={index === 0 ? onFirstItem : undefined}
                  onPress={ref => open(item, index, ref)}
                />
              )}
              initialNumToRender={18}
              windowSize={5}
            />
          )}
        </TVFocusGuideView>
      </View>

      {/* ---- pie: red y cuenta (para soporte) */}
      <Text style={s.footer} numberOfLines={1}>
        {net}
        {'   ·   Cuenta: '}
        {Session.user}
        {'   ·   '}
        {APP_VERSION}
        {devMode ? '   ·   MODO TÉCNICO' : ''}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  // margen derecho mayor: muchos televisores recortan los bordes de la imagen (overscan)
  root: {flex: 1, backgroundColor: C.bg, paddingLeft: 48, paddingRight: 88, paddingTop: 28, paddingBottom: 16},
  top: {flexDirection: 'row', alignItems: 'center', height: 76},
  logoBtn: {width: 72, height: 72, borderRadius: 36, marginRight: 16},
  logo: {width: 72, height: 72},
  tab: {marginLeft: 12},
  spacer: {flex: 1},
  search: {width: 280, height: 56, marginLeft: 12},
  searchBtn: {
    width: 56,
    height: 56,
    marginLeft: 12,
    borderRadius: 28,
    backgroundColor: C.panel,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBtnActive: {backgroundColor: C.accent},
  searchBtnFocused: {backgroundColor: C.accentLight, borderColor: C.text},
  lens: {width: 20, height: 20, borderRadius: 10, borderWidth: 3, borderColor: C.text, marginTop: -6, marginLeft: -6},
  handle: {
    position: 'absolute',
    width: 3,
    height: 11,
    backgroundColor: C.text,
    borderRadius: 2,
    left: 31,
    top: 29,
    transform: [{rotate: '-45deg'}],
  },
  body: {flex: 1, flexDirection: 'row', marginTop: 20},
  cats: {width: 360, backgroundColor: C.panel, borderRadius: 16, padding: 8},
  catWrap: {height: CAT_H - 4, marginBottom: 4},
  cat: {flex: 1, borderRadius: 10, justifyContent: 'center', paddingHorizontal: 18},
  catText: {color: C.text, fontSize: 22},
  catCurrent: {color: C.accentLight},
  itemFocused: {backgroundColor: C.accent},
  // fondo explicito (no solo quitar el resaltado): Vega a veces deja pintado el fondo anterior
  itemIdle: {backgroundColor: 'transparent'},
  hl: {position: 'absolute', left: 0, top: 0, right: 0, bottom: 0},
  hlRow: {borderRadius: 12},
  hlCard: {borderRadius: 12},
  content: {flex: 1, marginLeft: 24},
  center: {flex: 1, alignSelf: 'center', textAlignVertical: 'center', justifyContent: 'center'},
  msgBtn: {paddingVertical: 20, paddingHorizontal: 30, backgroundColor: 'transparent'},
  msgText: {color: C.muted, fontSize: 24, textAlign: 'center'},
  row: {height: ROW_H - 6, marginBottom: 6, flexDirection: 'row', alignItems: 'center', borderRadius: 12, paddingHorizontal: 12},
  rowIcon: {width: 72, height: 64, borderRadius: 8, backgroundColor: C.logoBg, padding: 4},
  rowIconImg: {width: '100%', height: '100%'},
  rowText: {color: C.text, fontSize: 26, marginLeft: 20, flex: 1},
  rowTexts: {marginLeft: 20, flex: 1},
  rowName: {color: C.text, fontSize: 26},
  rowGuide: {color: C.muted, fontSize: 19, marginTop: 2},
  rowGuideOn: {color: C.text},
  card: {width: POSTER_W, height: POSTER_H, margin: 6, padding: 8, borderRadius: 12},
  poster: {width: '100%', height: POSTER_H - 86, borderRadius: 8, backgroundColor: C.panel, overflow: 'hidden'},
  posterImg: {width: '100%', height: '100%'},
  cardText: {color: C.text, fontSize: 18, marginTop: 6},
  footer: {color: C.muted, fontSize: 17, marginTop: 10},
});
