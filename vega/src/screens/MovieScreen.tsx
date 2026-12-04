import React, {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Image, ScrollView, StyleSheet, Text, View} from 'react-native';
import {Btn} from '../components/ui';
import {C} from '../lib/theme';
import {MovieInfo, Stream, vodInfo} from '../lib/xtream';
import {Session} from '../lib/session';

interface Props {
  active: boolean; // es la pantalla visible (el reproductor puede estar encima)
  movie: Stream;
  onPlay: (movie: Stream) => void;
}

/** Ficha de una pelicula: caratula, datos y boton Reproducir (igual que MovieActivity en Android). */
export function MovieScreen({active, movie, onPlay}: Props) {
  const [info, setInfo] = useState<MovieInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const playRef = useRef<any>(null);
  const wasActive = useRef(active);

  // La informacion es opcional: si no llega, igual se puede reproducir.
  useEffect(() => {
    let alive = true;
    vodInfo(Session.base!, Session.user, Session.pass, movie.id)
      .then(m => alive && setInfo(m))
      .catch(() => {})
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [movie.id]);

  // al volver del reproductor: el cursor regresa al boton Reproducir
  useEffect(() => {
    if (active && !wasActive.current) {
      const t = setTimeout(() => {
        try {
          playRef.current && playRef.current.requestTVFocus();
        } catch {}
      }, 50);
      wasActive.current = active;
      return () => clearTimeout(t);
    }
    wasActive.current = active;
  }, [active]);

  const play = () => {
    const ext = info && info.ext ? info.ext : movie.ext;
    onPlay({...movie, ext});
  };

  const rating = (info && info.rating) || movie.rating;
  const meta = info
    ? [info.year, info.genre, info.duration, rating && rating !== '0' ? '★ ' + rating : ''].filter(x => x).join('  ·  ')
    : '';
  const cover = (info && info.cover) || movie.icon;
  const credits = info
    ? [info.director ? 'Dirección: ' + info.director : '', info.cast ? 'Reparto: ' + info.cast : ''].filter(x => x).join('\n')
    : '';

  return (
    <View style={s.root}>
      {/* fondo: imagen de la pelicula oscurecida */}
      {info && info.backdrop ? <Image source={{uri: info.backdrop}} style={s.backdrop} resizeMode="cover" /> : null}

      <View style={s.row}>
        <View style={s.poster}>{cover ? <Image source={{uri: cover}} style={s.fill} resizeMode="cover" /> : null}</View>

        <ScrollView style={s.col}>
          <Text style={s.title} numberOfLines={2}>
            {(info && info.name) || movie.name}
          </Text>
          {meta ? <Text style={s.meta}>{meta}</Text> : null}

          <View style={s.buttons}>
            <Btn ref={playRef} primary label="▶  Reproducir" onPress={play} hasTVPreferredFocus style={s.playBtn} />
            {loading ? <ActivityIndicator color={C.accentLight} style={s.spinner} /> : null}
          </View>

          {info && info.plot ? <Text style={s.plot}>{info.plot}</Text> : null}
          {credits ? <Text style={s.credits}>{credits}</Text> : null}
        </ScrollView>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1, backgroundColor: C.bg},
  backdrop: {position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, opacity: 0.25},
  row: {flex: 1, flexDirection: 'row', paddingHorizontal: 72, paddingTop: 48, paddingBottom: 36},
  poster: {width: 300, height: 440, borderRadius: 12, backgroundColor: C.panel, overflow: 'hidden'},
  fill: {width: '100%', height: '100%'},
  col: {flex: 1, marginLeft: 44},
  title: {color: C.text, fontSize: 40},
  meta: {color: C.accentLight, fontSize: 21, marginTop: 8},
  buttons: {flexDirection: 'row', alignItems: 'center', marginTop: 26, marginBottom: 26},
  playBtn: {paddingHorizontal: 34},
  spinner: {marginLeft: 20},
  plot: {color: C.text, fontSize: 22, lineHeight: 32},
  credits: {color: C.muted, fontSize: 19, lineHeight: 28, marginTop: 16},
});
