/**
 * Todo lo que depende del televisor Samsung (Tizen): teclas del control, salir de la app, red.
 * En el navegador de la PC (para probar) las APIs no existen y se usan sustitutos.
 */
declare const tizen: any;
declare const webapis: any;

export const isTizen = typeof tizen !== 'undefined';

/** Teclas ya traducidas a nombres. */
export type Key =
  | 'up' | 'down' | 'left' | 'right' | 'ok' | 'back'
  | 'play' | 'pause' | 'playpause' | 'ff' | 'rew' | 'stop'
  | 'chup' | 'chdown' | 'digit' | 'other';

export function keyOf(e: KeyboardEvent): Key {
  switch (e.keyCode) {
    case 37: return 'left';
    case 38: return 'up';
    case 39: return 'right';
    case 40: return 'down';
    case 13: return 'ok';
    case 10009: case 27: case 8: return 'back'; // RETURN del control; Esc/Retroceso en la PC
    case 415: return 'play';
    case 19: return 'pause';
    case 10252: return 'playpause';
    case 417: return 'ff';
    case 412: return 'rew';
    case 413: return 'stop';
    case 427: case 33: return 'chup'; // CH+ (RePag en la PC)
    case 428: case 34: return 'chdown';
  }
  if (e.keyCode >= 48 && e.keyCode <= 57) {
    return 'digit';
  }
  return 'other';
}

export function registerKeys(): void {
  if (!isTizen) {
    return;
  }
  const keys = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaFastForward', 'MediaRewind', 'MediaStop',
    'ChannelUp', 'ChannelDown', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
  for (const k of keys) {
    try {
      tizen.tvinputdevice.registerKey(k);
    } catch (e) {
      // algunos modelos no tienen todas las teclas
    }
  }
}

export function exitApp(): void {
  if (isTizen) {
    try {
      tizen.application.getCurrentApplication().exit();
      return;
    } catch (e) {
      // sigue abajo
    }
  }
  window.close();
}

/** "Red: Wi-Fi «Casa» · señal 80%" / "Red: cable" / "Sin conexión a internet" (para soporte). */
export function describeNetwork(): string {
  if (typeof webapis === 'undefined' || !webapis.network) {
    return navigator.onLine ? 'Red: conectada' : 'Sin conexión a internet';
  }
  try {
    const n = webapis.network;
    if (!n.isConnectedToGateway()) {
      return 'Sin conexión a internet';
    }
    const t = n.getActiveConnectionType(); // 0 desconectado, 1 Wi-Fi, 2 cable
    if (t === 1) {
      let ssid = '';
      let level = -1;
      try { ssid = n.getWiFiSsid(); } catch (e) { /* sin permiso */ }
      try { level = n.getWiFiSignalStrengthLevel(); } catch (e) { /* sin dato */ }
      return 'Red: Wi-Fi' + (ssid ? ' «' + ssid + '»' : '') + (level >= 0 ? ' · señal ' + level * 20 + '%' : '');
    }
    if (t === 2) {
      return 'Red: cable';
    }
    return t === 0 ? 'Sin conexión a internet' : 'Red: conectada';
  } catch (e) {
    return navigator.onLine ? 'Red: conectada' : 'Sin conexión a internet';
  }
}

export function isConnected(): boolean {
  if (typeof webapis !== 'undefined' && webapis.network) {
    try {
      return webapis.network.isConnectedToGateway();
    } catch (e) {
      // sigue abajo
    }
  }
  return navigator.onLine;
}

/** Funciones que faltan en Tizen viejos (Chromium 56): AbortController (tiempos de espera) y String.padStart. */
export function polyfills(): void {
  const w = window as any;
  if (typeof w.AbortController === 'undefined') {
    w.AbortController = function (this: any) {
      this.signal = {aborted: false};
      this.abort = () => {
        this.signal.aborted = true;
      };
    };
  }
  // String.padStart llego en Chrome 57: lo usa el SHA-256 del PIN parental
  const sp = String.prototype as any;
  if (!sp.padStart) {
    sp.padStart = function (this: string, len: number, fill?: string) {
      let s = String(this);
      const f = fill === undefined ? ' ' : String(fill);
      while (f.length > 0 && s.length < len) {
        s = f + s;
      }
      return s.length > len && f.length > 1 ? s.slice(s.length - len) : s;
    };
  }
}
