/**
 * Cliente de la API clasica de Xtream Codes (player_api.php).
 * Port de XtreamClient.java (version Android). Sin dependencias de React Native: se prueba en Node.
 */

export const USER_AGENT = 'BLUEnetTV/2.16 (Vega)';

export enum Kind {
  LIVE = 0,
  VOD = 1,
  SERIES = 2, // una serie (abre su ficha)
  EPISODE = 3, // un episodio (se reproduce)
}

export interface Category {
  id: string;
  name: string;
}

export interface Stream {
  id: string;
  name: string;
  icon: string;
  ext: string; // VOD/episodio: container_extension
  rating: string;
  categoryId: string;
  type: Kind;
}

export interface Episode {
  id: string;
  season: number;
  number: number;
  title: string;
  ext: string;
  plot: string;
  image: string;
  duration: string;
}

export interface Season {
  number: number;
  name: string;
  episodes: Episode[];
}

export interface SeriesInfo {
  name: string;
  plot: string;
  cover: string;
  genre: string;
  year: string;
  rating: string;
  seasons: Season[];
}

export interface Auth {
  base: string;
  expTs: number; // epoch en segundos, 0 = sin dato
  maxConnections: number;
  formats: string[];
}

export enum ErrKind {
  NETWORK = 0, // no hubo respuesta del servidor
  CREDENTIALS = 1, // el servidor dijo explicitamente que la clave es incorrecta
  ACCOUNT = 2, // cuenta vencida / deshabilitada
  RESPONSE = 3, // respuesta que no es Xtream
  DENIED = 4, // el servidor respondio con error HTTP (403, 5xx...): clave erronea o falla del servicio
}

export class ApiError extends Error {
  kind: ErrKind;
  constructor(kind: ErrKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

class HttpStatusError extends Error {
  status: number;
  constructor(status: number) {
    super('HTTP ' + status);
    this.status = status;
  }
}

// ------------------------------------------------------------------ utilidades

/** Valor de texto de un campo JSON; null/undefined -> "". */
export function str(o: any, key: string): string {
  if (o == null || typeof o !== 'object') {
    return '';
  }
  const v = o[key];
  if (v === null || v === undefined) {
    return '';
  }
  return String(v).trim();
}

function intOr(s: string, fallback: number): number {
  const n = parseInt(String(s).trim(), 10);
  return isNaN(n) ? fallback : n;
}

const enc = (s: string) => encodeURIComponent(s == null ? '' : s);

async function httpGet(url: string, timeoutMs: number): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {'User-Agent': USER_AGENT, Accept: 'application/json, */*'},
      signal: ctrl.signal,
    });
    if (res.status >= 400) {
      throw new HttpStatusError(res.status);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------------ servidor

/** Normaliza lo escrito y devuelve las bases a probar; con preferred (servidor que ya funciono) primero. */
export function candidates(input: string, preferred?: string | null): string[] {
  const out: string[] = [];
  let s = (input || '').trim();
  if (s.length > 0) {
    const q = s.indexOf('/player_api.php');
    if (q >= 0) {
      s = s.substring(0, q);
    }
    while (s.endsWith('/')) {
      s = s.substring(0, s.length - 1);
    }
    const lower = s.toLowerCase();
    if (lower.startsWith('http://') || lower.startsWith('https://')) {
      out.push(s);
    } else {
      const hasPort = s.indexOf(':') > 0;
      out.push('http://' + s, 'https://' + s);
      if (!hasPort) {
        out.push('http://' + s + ':8080', 'http://' + s + ':25461', 'https://' + s + ':8443');
      }
    }
  }
  if (preferred) {
    const i = out.indexOf(preferred);
    if (i >= 0) {
      out.splice(i, 1);
    }
    out.unshift(preferred);
  }
  return out;
}

export async function authenticate(
  server: string,
  user: string,
  pass: string,
  preferred?: string | null,
): Promise<Auth> {
  const bases = candidates(server, preferred);
  if (bases.length === 0) {
    throw new ApiError(ErrKind.RESPONSE, 'Sin servidor.');
  }
  let lastErr = '';
  let httpSeen = 0;
  let sawNonXtream = false;
  for (const base of bases) {
    let body: string;
    try {
      body = await httpGet(`${base}/player_api.php?username=${enc(user)}&password=${enc(pass)}`, 8000);
    } catch (e: any) {
      if (e instanceof HttpStatusError) {
        if (e.status === 401) {
          throw new ApiError(ErrKind.CREDENTIALS, 'Usuario o contraseña incorrectos.');
        }
        httpSeen = e.status;
        if (base === preferred) {
          throw new ApiError(ErrKind.DENIED, `El servidor rechazó el acceso (HTTP ${e.status}).`);
        }
      }
      lastErr = e && e.message ? e.message : String(e);
      continue;
    }
    let root: any;
    try {
      root = JSON.parse(body.trim());
    } catch {
      sawNonXtream = true;
      continue;
    }
    const ui = root && typeof root === 'object' ? root.user_info : null;
    if (!ui || typeof ui !== 'object') {
      sawNonXtream = true;
      continue;
    }
    if (intOr(str(ui, 'auth'), 0) !== 1) {
      throw new ApiError(ErrKind.CREDENTIALS, 'Usuario o contraseña incorrectos.');
    }
    const status = str(ui, 'status');
    if (status.length > 0 && status.toLowerCase() !== 'active') {
      throw new ApiError(ErrKind.ACCOUNT, `La cuenta no está activa (${status}).`);
    }
    const formats: string[] = Array.isArray(ui.allowed_output_formats)
      ? ui.allowed_output_formats.map((f: any) => String(f).trim().toLowerCase()).filter((f: string) => f)
      : [];
    return {
      base,
      expTs: intOr(str(ui, 'exp_date'), 0),
      maxConnections: intOr(str(ui, 'max_connections'), 0),
      formats,
    };
  }
  if (httpSeen > 0) {
    throw new ApiError(ErrKind.DENIED, `El servidor rechazó el acceso (HTTP ${httpSeen}).`);
  }
  if (sawNonXtream) {
    throw new ApiError(ErrKind.RESPONSE, 'El servidor respondió, pero no parece una API Xtream.');
  }
  throw new ApiError(ErrKind.NETWORK, `No se pudo conectar con el servidor (${lastErr}).`);
}

// ------------------------------------------------------------------ cuenta

export interface AccountInfo {
  username: string;
  status: string; // Active, Disabled, Banned, Expired...
  expTs: number; // epoch en segundos, 0 = ilimitada / sin dato
  createdTs: number; // epoch en segundos, 0 = sin dato
  activeCons: number; // -1 = sin dato
  maxConnections: number; // 0 = sin dato
  trial: boolean;
}

/** Estado actual de la cuenta (sin accion: el panel devuelve user_info). */
export async function accountInfo(base: string, user: string, pass: string): Promise<AccountInfo> {
  const body = await httpGet(`${base}/player_api.php?username=${enc(user)}&password=${enc(pass)}`, 10000);
  let ui: any = null;
  try {
    const root = JSON.parse(body.trim());
    ui = root && typeof root === 'object' ? root.user_info : null;
  } catch {
    ui = null;
  }
  if (!ui || typeof ui !== 'object') {
    throw new ApiError(ErrKind.RESPONSE, 'Respuesta inesperada del servicio.');
  }
  const trial = str(ui, 'is_trial');
  let status = str(ui, 'status');
  if (!status && intOr(str(ui, 'auth'), 1) !== 1) {
    status = 'Disabled';
  }
  return {
    username: str(ui, 'username'),
    status,
    expTs: intOr(str(ui, 'exp_date'), 0),
    createdTs: intOr(str(ui, 'created_at'), 0),
    activeCons: intOr(str(ui, 'active_cons'), -1),
    maxConnections: intOr(str(ui, 'max_connections'), 0),
    trial: trial === '1' || trial.toLowerCase() === 'true',
  };
}

// ------------------------------------------------------------------ catalogo

function api(base: string, user: string, pass: string, action: string, categoryId?: string | null): string {
  let u = `${base}/player_api.php?username=${enc(user)}&password=${enc(pass)}&action=${action}`;
  if (categoryId != null) {
    u += `&category_id=${enc(categoryId)}`;
  }
  return u;
}

async function getArray(url: string): Promise<any[]> {
  let body: string;
  try {
    body = (await httpGet(url, 60000)).trim();
  } catch (e: any) {
    throw new ApiError(ErrKind.NETWORK, 'Error de red: ' + (e && e.message ? e.message : e));
  }
  if (body.length === 0 || body[0] !== '[') {
    return []; // algunos paneles devuelven {} o false cuando no hay datos
  }
  try {
    const a = JSON.parse(body);
    return Array.isArray(a) ? a : [];
  } catch {
    throw new ApiError(ErrKind.RESPONSE, 'Respuesta inválida del servidor.');
  }
}

export async function categories(base: string, user: string, pass: string, kind: Kind): Promise<Category[]> {
  const action =
    kind === Kind.LIVE ? 'get_live_categories' : kind === Kind.SERIES ? 'get_series_categories' : 'get_vod_categories';
  const arr = await getArray(api(base, user, pass, action));
  const out: Category[] = [];
  for (const o of arr) {
    const id = str(o, 'category_id');
    if (!id) {
      continue;
    }
    const name = str(o, 'category_name');
    out.push({id, name: name || id});
  }
  return out;
}

/** categoryId null = todo el catalogo. */
export async function streams(
  base: string,
  user: string,
  pass: string,
  kind: Kind,
  categoryId: string | null,
): Promise<Stream[]> {
  const live = kind === Kind.LIVE;
  const series = kind === Kind.SERIES;
  const action = live ? 'get_live_streams' : series ? 'get_series' : 'get_vod_streams';
  const arr = await getArray(api(base, user, pass, action, categoryId));
  const out: Stream[] = [];
  for (const o of arr) {
    const id = str(o, series ? 'series_id' : 'stream_id');
    if (!id) {
      continue;
    }
    let icon = str(o, 'stream_icon');
    if (!icon) {
      icon = str(o, 'cover');
    }
    let ext = live || series ? '' : str(o, 'container_extension');
    if (!live && !series && !ext) {
      ext = 'mp4';
    }
    out.push({
      id,
      name: str(o, 'name') || id,
      icon,
      ext,
      rating: str(o, 'rating'),
      categoryId: str(o, 'category_id'),
      type: kind,
    });
  }
  return out;
}

export async function seriesInfo(base: string, user: string, pass: string, seriesId: string): Promise<SeriesInfo> {
  let body: string;
  try {
    body = (
      await httpGet(
        `${base}/player_api.php?username=${enc(user)}&password=${enc(pass)}&action=get_series_info&series_id=${enc(
          seriesId,
        )}`,
        60000,
      )
    ).trim();
  } catch (e: any) {
    throw new ApiError(ErrKind.NETWORK, 'Error de red: ' + (e && e.message ? e.message : e));
  }
  let root: any;
  try {
    root = JSON.parse(body);
  } catch {
    throw new ApiError(ErrKind.RESPONSE, 'Respuesta inválida del servidor.');
  }
  const si: SeriesInfo = {name: '', plot: '', cover: '', genre: '', year: '', rating: '', seasons: []};
  const info = root && root.info && typeof root.info === 'object' && !Array.isArray(root.info) ? root.info : null;
  if (info) {
    si.name = str(info, 'name');
    si.plot = str(info, 'plot');
    si.cover = str(info, 'cover');
    si.genre = str(info, 'genre');
    si.rating = str(info, 'rating');
    const date = str(info, 'releaseDate') || str(info, 'release_date');
    si.year = date.length >= 4 ? date.substring(0, 4) : date;
  }
  const bySeason = new Map<number, Season>();
  const add = (arr: any, seasonFromKey: number) => {
    if (!Array.isArray(arr)) {
      return;
    }
    arr.forEach((o: any, i: number) => {
      if (!o || typeof o !== 'object') {
        return;
      }
      const id = str(o, 'id');
      if (!id) {
        return;
      }
      const sn = intOr(str(o, 'season'), seasonFromKey);
      const season = sn > 0 ? sn : seasonFromKey > 0 ? seasonFromKey : 1;
      const inf = o.info && typeof o.info === 'object' ? o.info : null;
      const ep: Episode = {
        id,
        season,
        number: intOr(str(o, 'episode_num'), i + 1),
        title: str(o, 'title'),
        ext: str(o, 'container_extension') || 'mp4',
        plot: inf ? str(inf, 'plot') : '',
        image: inf ? str(inf, 'movie_image') : '',
        duration: inf ? str(inf, 'duration') : '',
      };
      let s = bySeason.get(season);
      if (!s) {
        s = {number: season, name: 'Temporada ' + season, episodes: []};
        bySeason.set(season, s);
      }
      s.episodes.push(ep);
    });
  };
  const eps = root ? root.episodes : null;
  if (Array.isArray(eps)) {
    // algunos paneles: [[...temporada 1...], [...temporada 2...]]
    eps.forEach((x: any, i: number) => {
      if (Array.isArray(x)) {
        add(x, i + 1);
      } else if (x && typeof x === 'object') {
        add([x], 0);
      }
    });
  } else if (eps && typeof eps === 'object') {
    // formato habitual: {"1": [...], "2": [...]}
    for (const k of Object.keys(eps)) {
      add(eps[k], intOr(k, 0));
    }
  }
  if (root && Array.isArray(root.seasons)) {
    for (const so of root.seasons) {
      const s = bySeason.get(intOr(str(so, 'season_number'), -1));
      const nm = str(so, 'name');
      if (s && nm) {
        s.name = nm;
      }
    }
  }
  si.seasons = Array.from(bySeason.values()).sort((a, b) => a.number - b.number);
  for (const s of si.seasons) {
    s.episodes.sort((a, b) => a.number - b.number);
  }
  return si;
}

// ------------------------------------------------------------------ ficha de pelicula

export interface MovieInfo {
  name: string;
  plot: string;
  cover: string; // poster
  backdrop: string; // imagen de fondo
  genre: string;
  year: string;
  rating: string;
  duration: string;
  director: string;
  cast: string;
  ext: string;
}

/** Ficha de una pelicula (get_vod_info). Campos ausentes quedan vacios. Port de XtreamClient.vodInfo. */
export async function vodInfo(base: string, user: string, pass: string, vodId: string): Promise<MovieInfo> {
  let body: string;
  try {
    body = (
      await httpGet(
        `${base}/player_api.php?username=${enc(user)}&password=${enc(pass)}&action=get_vod_info&vod_id=${enc(vodId)}`,
        30000,
      )
    ).trim();
  } catch (e: any) {
    throw new ApiError(ErrKind.NETWORK, 'Error de red: ' + (e && e.message ? e.message : e));
  }
  const m: MovieInfo = {
    name: '',
    plot: '',
    cover: '',
    backdrop: '',
    genre: '',
    year: '',
    rating: '',
    duration: '',
    director: '',
    cast: '',
    ext: '',
  };
  let root: any;
  try {
    root = JSON.parse(body);
  } catch {
    return m; // algunos paneles devuelven [] si no hay ficha
  }
  const info = root && root.info && typeof root.info === 'object' && !Array.isArray(root.info) ? root.info : null;
  if (info) {
    m.plot = str(info, 'plot') || str(info, 'description');
    m.cover = str(info, 'movie_image') || str(info, 'cover_big');
    if (Array.isArray(info.backdrop_path) && info.backdrop_path.length > 0) {
      m.backdrop = String(info.backdrop_path[0] || '').trim();
    }
    m.genre = str(info, 'genre');
    m.rating = str(info, 'rating');
    m.duration = str(info, 'duration');
    m.director = str(info, 'director');
    m.cast = str(info, 'cast') || str(info, 'actors');
    const date = str(info, 'releasedate') || str(info, 'release_date');
    m.year = date.length >= 4 ? date.substring(0, 4) : date;
    m.name = str(info, 'name');
  }
  const md = root && root.movie_data && typeof root.movie_data === 'object' ? root.movie_data : null;
  if (md) {
    m.name = m.name || str(md, 'name');
    m.ext = str(md, 'container_extension');
  }
  return m;
}

// ------------------------------------------------------------------ URLs de reproduccion

export const liveUrl = (base: string, u: string, p: string, id: string, ext: string) =>
  `${base}/live/${enc(u)}/${enc(p)}/${enc(id)}.${ext}`;
export const vodUrl = (base: string, u: string, p: string, id: string, ext: string) =>
  `${base}/movie/${enc(u)}/${enc(p)}/${enc(id)}.${ext}`;
export const seriesUrl = (base: string, u: string, p: string, id: string, ext: string) =>
  `${base}/series/${enc(u)}/${enc(p)}/${enc(id)}.${ext}`;

// ------------------------------------------------------------------ guia de programacion (EPG)

/** Un programa de la guia. Horas en milisegundos (epoch). */
export interface Program {
  title: string;
  description: string;
  start: number;
  end: number;
}

/** Proximos programas de un canal (get_short_epg), ordenados; [] si el canal no tiene guia. */
export async function shortEpg(base: string, user: string, pass: string, streamId: string, limit: number): Promise<Program[]> {
  const url = api(base, user, pass, 'get_short_epg') + `&stream_id=${enc(streamId)}&limit=${limit}`;
  let body: string;
  try {
    body = (await httpGet(url, 20000)).trim();
  } catch (e: any) {
    throw new ApiError(ErrKind.NETWORK, 'Error de red: ' + (e && e.message ? e.message : e));
  }
  return parseEpg(body);
}

export function parseEpg(body: string): Program[] {
  if (!body || body[0] !== '{') {
    return [];
  }
  let list: any;
  try {
    list = JSON.parse(body).epg_listings;
  } catch {
    return [];
  }
  if (!Array.isArray(list)) {
    return [];
  }
  const out: Program[] = [];
  for (const o of list) {
    if (!o || typeof o !== 'object') {
      continue;
    }
    const p: Program = {
      title: b64(str(o, 'title')),
      description: b64(str(o, 'description')),
      start: intOr(str(o, 'start_timestamp'), 0) * 1000,
      end: intOr(str(o, 'stop_timestamp') || str(o, 'end_timestamp'), 0) * 1000,
    };
    if (p.title && p.start > 0 && p.end > p.start) {
      out.push(p);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 -> texto UTF-8 (sin atob/TextDecoder, que no estan en todos los motores). Si no es base64, igual. */
export function b64(s: string): string {
  if (!s) {
    return s;
  }
  const bytes: number[] = [];
  let buf = 0;
  let bits = 0;
  let n = 0;
  let pad = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '=') {
      pad = true;
      continue;
    }
    if (c === ' ' || c === '\n' || c === '\r' || c === '\t') {
      continue;
    }
    let v = B64.indexOf(c);
    if (v < 0) {
      v = c === '-' ? 62 : c === '_' ? 63 : -1;
    }
    if (v < 0 || pad) {
      return s;
    }
    n++;
    buf = ((buf << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buf >> bits) & 0xff);
    }
  }
  if (n % 4 === 1) {
    return s;
  }
  // UTF-8 estricto: una secuencia invalida significa que no era base64 de verdad
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b0 = bytes[i];
    let cp: number;
    let len: number;
    if (b0 < 0x80) {
      cp = b0;
      len = 1;
    } else if (b0 >= 0xc2 && b0 < 0xe0) {
      cp = b0 & 0x1f;
      len = 2;
    } else if (b0 >= 0xe0 && b0 < 0xf0) {
      cp = b0 & 0x0f;
      len = 3;
    } else if (b0 >= 0xf0 && b0 < 0xf5) {
      cp = b0 & 0x07;
      len = 4;
    } else {
      return s;
    }
    for (let k = 1; k < len; k++) {
      const b = bytes[i + k];
      if (b === undefined || (b & 0xc0) !== 0x80) {
        return s;
      }
      cp = (cp << 6) | (b & 0x3f);
    }
    if (cp < 0x20 && cp !== 10 && cp !== 13 && cp !== 9) {
      return s;
    }
    out += String.fromCodePoint(cp);
    i += len;
  }
  return out.trim();
}
