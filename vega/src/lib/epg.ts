import {useEffect, useState} from 'react';
import {Session} from './session';
import {Program, shortEpg} from './xtream';

/**
 * Guia de programacion (EPG) cargada en segundo plano, solo para los canales que se ven en pantalla
 * (get_short_epg por canal): sin pantalla de carga ni descarga de la guia completa. Igual que Epg.java.
 */
const REFRESH_MS = 30 * 60 * 1000;
const EMPTY_RETRY_MS = 10 * 60 * 1000;
const MIN_REFETCH_MS = 2 * 60 * 1000;
const LIMIT = 5;
const WORKERS = 3;

interface Entry {
  programs: Program[];
  fetchedAt: number;
}

const cache = new Map<string, Entry>();
const pending = new Set<string>();
const queue: string[] = []; // LIFO: lo ultimo que se mostro se carga primero
const listeners = new Map<string, Set<() => void>>();
let running = 0;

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

let cacheUser = '';

function programs(id: string): Program[] {
  if (!id) {
    return [];
  }
  if (Session.user !== cacheUser) {
    cache.clear(); // otra cuenta: la guia anterior no sirve
    cacheUser = Session.user;
  }
  const e = cache.get(id);
  if (!e || stale(e, Date.now())) {
    request(id);
  }
  return e ? e.programs : [];
}

function request(id: string) {
  if (pending.has(id) || !Session.base) {
    return;
  }
  pending.add(id);
  queue.push(id);
  pump();
}

function pump() {
  while (running < WORKERS && queue.length > 0) {
    const id = queue.pop() as string;
    running++;
    const base = Session.base as string;
    shortEpg(base, Session.user, Session.pass, id, LIMIT)
      .catch(() => [] as Program[])
      .then(list => {
        cache.set(id, {programs: list, fetchedAt: Date.now()});
        pending.delete(id);
        running--;
        if (list.length > 0) {
          listeners.get(id)?.forEach(fn => fn());
        }
        pump();
      });
  }
}

export function now(id: string): Program | null {
  const t = Date.now();
  return programs(id).find(p => p.start <= t && t < p.end) || null;
}

export function next(id: string): Program | null {
  const t = Date.now();
  return programs(id).find(p => p.start > t) || null;
}

export function progress(p: Program): number {
  return p.end > p.start ? Math.max(0, Math.min(1, (Date.now() - p.start) / (p.end - p.start))) : 0;
}

const hhmm = (ms: number) => {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
};

export const hours = (p: Program) => hhmm(p.start) + ' – ' + hhmm(p.end);
export const startTime = (p: Program) => hhmm(p.start);

/** Para listas: el programa actual con su horario y los dos siguientes, separados con "|". */
export function line(id: string): string | null {
  const t = Date.now();
  const parts: string[] = [];
  let nexts = 0;
  for (const p of programs(id)) {
    if (p.end <= t) {
      continue;
    }
    if (p.start <= t) {
      parts.push(`${p.title}  ${hours(p)}`);
    } else if (nexts < 2) {
      parts.push(`${startTime(p)}  ${p.title}`);
      nexts++;
    }
  }
  return parts.length ? parts.join('   |   ') : null;
}

/** Linea corta para listas: solo el programa actual con su horario (el siguiente se ve al abrir el canal). */
export function nowLine(id: string): string | null {
  const p = now(id);
  return p ? `${p.title}  ${hours(p)}` : null;
}

export function clearEpg() {
  cache.clear();
}

/**
 * Hook: vuelve a dibujar el componente cuando llega la guia de ese canal y cada minuto (cambia el
 * programa en curso). Devuelve un numero que cambia en cada aviso.
 */
export function useEpg(id: string | null | undefined, everyMs = 60000): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!id) {
      return;
    }
    const fn = () => setV(x => x + 1);
    let set = listeners.get(id);
    if (!set) {
      set = new Set();
      listeners.set(id, set);
    }
    set.add(fn);
    const timer = setInterval(fn, everyMs);
    return () => {
      clearInterval(timer);
      set!.delete(fn);
    };
  }, [id, everyMs]);
  return v;
}
