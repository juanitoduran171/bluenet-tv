import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, BackHandler, StyleSheet, View} from 'react-native';
import {LoginScreen} from './screens/LoginScreen';
import {HomeScreen} from './screens/HomeScreen';
import {SeriesScreen} from './screens/SeriesScreen';
import {MovieScreen} from './screens/MovieScreen';
import {PlayerScreen} from './screens/PlayerScreen';
import {Kind, Stream} from './lib/xtream';
import {loadSession} from './lib/session';
import {Parental} from './lib/parental';
import {C} from './lib/theme';

type Route =
  | {key: number; name: 'login'; noAuto?: boolean}
  | {key: number; name: 'home'; resume: boolean}
  | {key: number; name: 'series'; series: Stream}
  | {key: number; name: 'movie'; movie: Stream}
  | {key: number; name: 'player'; queue: Stream[]; index: number; category: string};

type RouteInput = Route extends infer R ? (R extends {key: number} ? Omit<R, 'key'> : never) : never;

/**
 * Navegacion por pila: la pantalla de arriba es la visible; las de abajo quedan montadas pero ocultas
 * (asi el menu conserva la categoria y la posicion al volver del reproductor).
 */
export const App = () => {
  const [ready, setReady] = useState(false);
  const [stack, setStack] = useState<Route[]>([]);
  const nextKey = useRef(1);

  const make = (r: RouteInput): Route => ({...r, key: nextKey.current++} as Route);
  const push = useCallback((r: RouteInput) => setStack(s => [...s, make(r)]), []);
  const pop = useCallback(() => setStack(s => (s.length > 1 ? s.slice(0, -1) : s)), []);
  const reset = useCallback((r: RouteInput) => setStack([make(r)]), []);

  useEffect(() => {
    loadSession().then(() => {
      setStack([make({name: 'login'})]);
      setReady(true);
    });
    // Al pasar a segundo plano (p. ej. se apago el televisor y el Fire TV se suspendio):
    // se vuelve a bloquear el control parental y, si se estaba viendo un canal en vivo,
    // se sale al menu para no dejar la transmision abierta.
    const sub = AppState.addEventListener('change', st => {
      console.info('[bluenet] estado de la app: ' + st);
      if (st !== 'active') {
        Parental.unlocked = false;
        setStack(s => {
          const top = s[s.length - 1];
          if (s.length > 1 && top.name === 'player' && top.queue[top.index] && top.queue[top.index].type === Kind.LIVE) {
            return s.slice(0, -1);
          }
          return s;
        });
      }
    });
    return () => sub.remove();
  }, []);

  // ATRAS general: vuelve a la pantalla anterior; en la primera, sale de la app.
  // (las pantallas registran su propio manejador despues, y tienen prioridad)
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stack.length > 1) {
        pop();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [stack.length, pop]);

  if (!ready) {
    return <View style={styles.root} />;
  }

  return (
    <View style={styles.root}>
      {stack.map((r, i) => {
        const top = i === stack.length - 1;
        let screen: React.ReactNode = null;
        switch (r.name) {
          case 'login':
            screen = <LoginScreen noAuto={r.noAuto} onLoggedIn={() => reset({name: 'home', resume: true})} />;
            break;
          case 'home':
            screen = (
              <HomeScreen
                active={top}
                resume={r.resume}
                onOpenSeries={series => push({name: 'series', series})}
                onOpenMovie={movie => push({name: 'movie', movie})}
                onPlay={(queue, index, category) => push({name: 'player', queue, index, category})}
                onLogout={() => reset({name: 'login', noAuto: true})}
              />
            );
            break;
          case 'series':
            screen = (
              <SeriesScreen active={top} series={r.series} onPlay={(queue, index) => push({name: 'player', queue, index, category: ''})} />
            );
            break;
          case 'movie':
            screen = (
              <MovieScreen
                active={top}
                movie={r.movie}
                onPlay={m => push({name: 'player', queue: [m], index: 0, category: ''})}
              />
            );
            break;
          case 'player':
            screen = <PlayerScreen queue={r.queue} index={r.index} category={r.category} onExit={pop} />;
            break;
        }
        return (
          <View key={r.key} style={[styles.layer, !top && styles.hidden]}>
            {screen}
          </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: C.bg},
  layer: {position: 'absolute', left: 0, top: 0, right: 0, bottom: 0},
  hidden: {display: 'none'},
});
