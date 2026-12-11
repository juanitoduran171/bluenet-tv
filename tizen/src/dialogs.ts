/** Ventanas de Cuenta y control parental (como Account.java / Parental.java). */
import * as X from '../../vega/src/lib/xtream';
import {describeNetwork} from './platform';
import {APP_VERSION, MIN_PIN, Parental, Session, checkPin, hasPin, savePin} from './store';
import {askText, dialog, h, message} from './ui';

/** Pide la contrasena del control parental (o la crea la primera vez) y, si es correcta, ejecuta then. */
export function requestAccess(then: () => void): void {
  if (Parental.unlocked) {
    then();
    return;
  }
  if (!hasPin()) {
    createPin(() => {
      Parental.unlocked = true;
      then();
    });
    return;
  }
  askText(
    'Control parental',
    'Ingresa la contraseña del control parental.',
    {password: true, numeric: true},
    v => {
      if (checkPin(v.trim())) {
        Parental.unlocked = true;
        setTimeout(then, 0);
        return null;
      }
      return 'Contraseña incorrecta.';
    },
  );
}

function createPin(then: () => void): void {
  askText(
    'Crear contraseña',
    `Elige una contraseña de al menos ${MIN_PIN} números para las categorías de adultos.`,
    {password: true, numeric: true},
    v => {
      const pin = v.trim();
      if (!/^[0-9]+$/.test(pin) || pin.length < MIN_PIN) {
        return `Usa al menos ${MIN_PIN} números.`;
      }
      setTimeout(() => confirmPin(pin, then), 0);
      return null;
    },
  );
}

function confirmPin(pin: string, then: () => void): void {
  askText('Crear contraseña', 'Escríbela otra vez para confirmar.', {password: true, numeric: true}, v => {
    if (v.trim() !== pin) {
      return 'No coincide. Inténtalo de nuevo.';
    }
    savePin(pin);
    setTimeout(then, 0);
    return null;
  });
}

/** Menu del control parental: cambiar la contrasena, bloquear ahora, recuperar con la clave de la cuenta. */
export function parentalMenu(onChanged: () => void): void {
  if (!hasPin()) {
    createPin(() => {
      onChanged();
      message('Control parental', 'Listo. Las categorías de adultos quedan protegidas con tu contraseña.');
    });
    return;
  }
  const buttons: {text: string; primary?: boolean; run?: () => void}[] = [];
  if (Parental.unlocked) {
    buttons.push({
      text: 'Bloquear ahora',
      primary: true,
      run: () => {
        Parental.unlocked = false;
        onChanged();
      },
    });
  }
  buttons.push({
    text: 'Cambiar contraseña',
    run: () =>
      askText('Control parental', 'Ingresa la contraseña actual.', {password: true, numeric: true}, v => {
        if (!checkPin(v.trim())) {
          return 'Contraseña incorrecta.';
        }
        setTimeout(() => createPin(() => message('Control parental', 'Contraseña cambiada.')), 0);
        return null;
      }),
  });
  buttons.push({
    text: 'Olvidé la contraseña',
    run: () =>
      askText(
        'Recuperar contraseña',
        'Escribe la contraseña de tu cuenta de BLUEnet TV (la que usas para ingresar).',
        {password: true},
        v => {
          if (v !== Session.pass) {
            return 'No es la contraseña de la cuenta.';
          }
          setTimeout(() => createPin(() => message('Control parental', 'Contraseña cambiada.')), 0);
          return null;
        },
      ),
  });
  buttons.push({text: 'Cerrar'});
  dialog(
    'Control parental',
    [Parental.unlocked ? 'Las categorías de adultos están desbloqueadas hasta que salgas de la app.'
      : 'Las categorías de adultos están protegidas con contraseña.'],
    buttons,
  );
}

function date(ts: number): string {
  if (!ts) {
    return 'Ilimitada';
  }
  const d = new Date(ts * 1000);
  const p = (n: number) => (n < 10 ? '0' : '') + n;
  return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear();
}

function line(label: string, value: string): {row: HTMLElement; set: (v: string) => void} {
  const row = h('div', 'line');
  row.appendChild(h('span', '', label));
  const v = h('span', '', value);
  row.appendChild(v);
  return {row, set: s => (v.textContent = s)};
}

/** Ventana Cuenta: datos de la suscripcion, control parental y cerrar sesion. */
export function accountDialog(onParentalChanged: () => void, onLogout: () => void): void {
  const user = line('Usuario:', Session.user);
  const status = line('Estado:', 'Cargando…');
  const exp = line('Expiración:', Session.expTs ? date(Session.expTs) : '…');
  const active = line('Conexiones actuales:', '…');
  const max = line('Conexiones máximas:', Session.maxConnections ? String(Session.maxConnections) : '…');
  const foot = h('p', 'muted', describeNetwork() + '   ·   BLUEnet TV ' + APP_VERSION);
  foot.style.fontSize = '22px';
  foot.style.marginTop = '20px';
  dialog('Cuenta', [user.row, status.row, exp.row, active.row, max.row, foot], [
    {text: 'Control parental', primary: true, run: () => parentalMenu(onParentalChanged)},
    {
      text: 'Cerrar sesión',
      run: () =>
        dialog('Cerrar sesión', ['¿Cerrar sesión en este televisor?'], [
          {text: 'Cerrar sesión', primary: true, run: onLogout},
          {text: 'Cancelar'},
        ]),
    },
    {text: 'Cerrar'},
  ]);
  X.accountInfo(Session.base || '', Session.user, Session.pass)
    .then(a => {
      const st = a.status.toLowerCase();
      status.set(st === 'active' ? 'Activa' + (a.trial ? ' (prueba)' : '') : st === 'expired' ? 'Vencida' : a.status || '—');
      exp.set(date(a.expTs));
      active.set(a.activeCons >= 0 ? String(a.activeCons) : '—');
      max.set(a.maxConnections ? String(a.maxConnections) : '—');
    })
    .catch(() => status.set('Sin conexión con el servicio'));
}
