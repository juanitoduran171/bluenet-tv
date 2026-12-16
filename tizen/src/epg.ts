/**
 * Guia de programacion (EPG) cargada en segundo plano, solo para los canales que se ven en pantalla
 * (get_short_epg por canal), igual que en Android y Vega. Las listas muestran solo el programa actual;
 * el reproductor, el actual y el siguiente.
 */
import * as X from '../../vega/src/lib/xtream';
import {Session} from './store';

const REFRESH_MS = 30 * 60 * 1000;
const EMPTY_RETRY_MS = 10 * 60 * 1000;
const MIN_REFETCH_MS = 2 * 60 * 1000;
const LIMIT = 5;
const WORKERS = 3;

interface Entry {
  programs: X.Program[];
  fetchedAt: number;
}

const cache: {[id: string]: Entry} = {};
const pending: {[id: string]: boolean} = {};
const queue: string[] = []; // LIFO: lo ultimo que se mostro se carga primero
const listeners: Array<() => void> = [];
let running = 0;
let cacheUser = '';
let notifyTimer = 0;

function stale(e: Entry, t: number): boolean {
  if (e.programs.length === 0) {
    return t - e.fetchedAt > EMPTY_RETRY_MS;
  }
  if (t - e.fetchedAt > REFRESH_MS) {
    return true;
  }
  const ahead = e.programs.filter(p => p.start > t).length;
  return ahead < 2 && t - e.fetchedAt > MIN_REFETCH_MS;
}

function programs(id: string): X.Program[] {
  if (!id) {
    return [];
  }
  if (Session.user !== cacheUser) {
    for (const k of Object.keys(cache)) {
      delete cache[k]; // otra cuenta: la guia anterior no sirve
    }
    cacheUser = Session.user;
  }
  const e = cache[id];
  if (!e || stale(e, Date.now())) {
    request(id);
  }
  return e ? e.programs : [];
}

function request(id: string): void {
  if (pending[id] || !Session.base) {
    return;
  }
  pending[id] = true;
  queue.push(id);
  pump();
}

function pump(): void {
  while (running < WORKERS && queue.length > 0) {
    const id = queue.pop() as string;
    running++;
    const done = (list: X.Program[]) => {
      cache[id] = {programs: list, fetchedAt: Date.now()};
      delete pending[id];
      running--;
      if (list.length > 0) {
        // varios canales llegan casi juntos: se repinta una sola vez
        clearTimeout(notifyTimer);
        notifyTimer = window.setTimeout(() => listeners.slice().forEach(fn => fn()), 250);
      }
      pump();
    };
    X.shortEpg(Session.base as string, Session.user, Session.pass, id, LIMIT).then(done, () => done([]));
  }
}

export function now(id: string): X.Program | null {
  const t = Date.now();
  for (const p of programs(id)) {
    if (p.start <= t && t < p.end) {
      return p;
    }
  }
  return null;
}

export function next(id: string): X.Program | null {
  const t = Date.now();
  for (const p of programs(id)) {
    if (p.start > t) {
      return p;
    }
  }
  return null;
}

export function progress(p: X.Program): number {
  return p.end > p.start ? Math.max(0, Math.min(1, (Date.now() - p.start) / (p.end - p.start))) : 0;
}

const two = (n: number) => (n < 10 ? '0' : '') + n;
const hhmm = (ms: number) => {
  const d = new Date(ms);
  return two(d.getHours()) + ':' + two(d.getMinutes());
};

export const hours = (p: X.Program) => hhmm(p.start) + ' – ' + hhmm(p.end);
export const startTime = (p: X.Program) => hhmm(p.start);

/** Para listas: solo el programa actual con su horario (por espacio). */
export function nowLine(id: string): string | null {
  const p = now(id);
  return p ? p.title + '   ' + hours(p) : null;
}

/** Avisa cuando llega guia nueva. Devuelve la funcion para dejar de escuchar. */
export function listen(fn: () => void): () => void {
  listeners.push(fn);
  return () => {
    const i = listeners.indexOf(fn);
    if (i >= 0) {
      listeners.splice(i, 1);
    }
  };
}
