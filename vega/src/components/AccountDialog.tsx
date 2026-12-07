import React, {useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Btn} from './ui';
import {C} from '../lib/theme';
import {Session} from '../lib/session';
import {AccountInfo, accountInfo} from '../lib/xtream';

interface Props {
  onParental: () => void;
  onClose: () => void;
}

const date = (ts: number) => {
  const d = new Date(ts * 1000);
  const p = (n: number) => (n < 10 ? '0' : '') + n;
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
};

/** Ventana "Cuenta": datos de la suscripcion y, abajo, el control parental (igual que Android). */
export function AccountDialog({onParental, onClose}: Props) {
  const [info, setInfo] = useState<AccountInfo | null>(null);
  const [failed, setFailed] = useState(false);

  // Se consulta al abrir para que las conexiones actuales esten al dia.
  useEffect(() => {
    let alive = true;
    accountInfo(Session.base!, Session.user, Session.pass)
      .then(i => alive && setInfo(i))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  const wait = failed ? '—' : '…';
  const on = !!info && info.status.toLowerCase() === 'active';
  const rows: [string, string, any?][] = [
    ['Usuario:', (info && info.username) || Session.user],
    [
      'Estado:',
      info ? (on ? 'Activo' : 'Inactivo') + (info.trial ? ' (prueba)' : '') : failed ? 'No se pudo consultar' : 'Cargando…',
      info ? (on ? st.ok : st.bad) : null,
    ],
    ['Expiración:', info ? (info.expTs > 0 ? date(info.expTs) : 'Sin vencimiento') : Session.expTs > 0 ? date(Session.expTs) : wait],
    ['Creado en:', info ? (info.createdTs > 0 ? date(info.createdTs) : '—') : wait],
    ['Conexiones actuales:', info ? (info.activeCons >= 0 ? String(info.activeCons) : '—') : wait],
    [
      'Conexiones máximas:',
      info
        ? info.maxConnections > 0
          ? String(info.maxConnections)
          : '—'
        : Session.maxConnections > 0
        ? String(Session.maxConnections)
        : wait,
    ],
  ];

  return (
    <View style={st.overlay}>
      <View style={st.box}>
        <Text style={st.title}>Cuenta</Text>
        <Text style={st.head}>Información</Text>
        {rows.map(([label, value, extra]) => (
          <View key={label} style={st.row}>
            <Text style={st.label}>{label}</Text>
            <Text style={[st.value, extra]}>{value}</Text>
          </View>
        ))}
        <View style={st.buttons}>
          <Btn label="Control parental" hasTVPreferredFocus onPress={onParental} />
          <Btn label="Cerrar" onPress={onClose} style={st.ml} />
        </View>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  overlay: {flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center'},
  box: {width: 760, backgroundColor: C.panel, borderRadius: 18, padding: 36},
  title: {color: C.text, fontSize: 32, marginBottom: 12},
  head: {color: C.accentLight, fontSize: 24, marginBottom: 10},
  row: {flexDirection: 'row', paddingVertical: 5},
  label: {color: C.muted, fontSize: 22, width: 280},
  value: {color: C.text, fontSize: 22, flex: 1},
  ok: {color: '#7CDB8A'},
  bad: {color: C.error},
  buttons: {flexDirection: 'row', marginTop: 26},
  ml: {marginLeft: 14},
});
