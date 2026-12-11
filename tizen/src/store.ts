/** Sesion y control parental guardados en el televisor (localStorage). Igual que en Android y Vega. */
import {Auth} from '../../vega/src/lib/xtream';
import {sha256} from '../../vega/src/lib/sha256';
export {isAdult} from '../../vega/src/lib/adult';

export const APP_VERSION = 'v2.14';
/** Servidor fijo: el cliente no lo ve. */
export const SERVER = 'catv.blue.net.ec';

export const Session = {
  base: null as string | null,
  user: '',
  pass: '',
  expTs: 0,
  maxConnections: 0,
  liveExt: 'm3u8',
  devMode: false,
  lastChanId: '',
  lastChanCat: '',
};

const KEY = 'bluenet_session';

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch (e) {
    return null;
  }
}

function write(key: string, value: any): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    // el almacenamiento no es critico
  }
}

export function loadSession(): void {
  const s = read<typeof Session>(KEY);
  if (s) {
    Object.assign(Session, s);
  }
}

export function saveSession(): void {
  write(KEY, Session);
}

export function isLoggedIn(): boolean {
  return !!Session.base && Session.user.length > 0 && Session.pass.length > 0;
}

export function applyAuth(a: Auth): void {
  Session.base = a.base;
  Session.expTs = a.expTs;
  Session.maxConnections = a.maxConnections;
  // en vivo: HLS si el panel lo permite; si no, MPEG-TS
  Session.liveExt = a.formats.length === 0 || a.formats.indexOf('m3u8') >= 0 ? 'm3u8' : 'ts';
}

/** Cerrar sesion: olvida clave, servidor verificado y ultimo canal; conserva el usuario. */
export function logout(): void {
  Session.pass = '';
  Session.base = null;
  Session.expTs = 0;
  Session.lastChanId = '';
  Session.lastChanCat = '';
  saveSession();
}

export function saveLastChannel(id: string, categoryId: string): void {
  const cat = categoryId || '*';
  if (id === Session.lastChanId && cat === Session.lastChanCat) {
    return;
  }
  Session.lastChanId = id;
  Session.lastChanCat = cat;
  saveSession();
}

// ------------------------------------------------------------------ control parental

/** Desbloqueado hasta que la app pasa a segundo plano. */
export const Parental = {unlocked: false};
const PKEY = 'bluenet_parental';
export const MIN_PIN = 4;

interface Stored {
  salt: string;
  hash: string;
}

export function hasPin(): boolean {
  return read<Stored>(PKEY) !== null;
}

export function savePin(pin: string): void {
  let salt = '';
  for (let i = 0; i < 16; i++) {
    const b = Math.floor(Math.random() * 256).toString(16);
    salt += b.length < 2 ? '0' + b : b;
  }
  write(PKEY, {salt, hash: sha256(salt + pin)});
}

export function checkPin(pin: string): boolean {
  const s = read<Stored>(PKEY);
  return !!s && !!pin && sha256(s.salt + pin) === s.hash;
}

export function removePin(): void {
  try {
    localStorage.removeItem(PKEY);
  } catch (e) {
    // nada
  }
}
