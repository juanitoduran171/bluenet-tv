/** Ingreso: usuario y contrasena (el servidor es fijo y no se muestra). */
import * as X from '../../vega/src/lib/xtream';
import {describeNetwork, exitApp, isConnected, isTizen} from './platform';
import {APP_VERSION, SERVER, Session, applyAuth, saveSession} from './store';
import {Screen, button, h, img, toast} from './ui';

/** En la PC (no en el TV) ?server=local usa la API simulada de dev_server.py. */
function serverToUse(): string {
  if (!isTizen && /[?&]server=local/.test(location.search)) {
    return location.origin;
  }
  return SERVER;
}

function friendly(e: X.ApiError): string {
  switch (e.kind) {
    case X.ErrKind.CREDENTIALS:
      return 'Usuario o contraseña incorrectos.';
    case X.ErrKind.ACCOUNT:
      return 'Tu suscripción no está activa. Comunícate con BLUEnet.';
    case X.ErrKind.NETWORK:
      if (!isConnected()) {
        return 'Tu televisor no está conectado a ninguna red. Revisa el Wi-Fi o el cable de internet.';
      }
      return 'Contraseña incorrecta o error del servicio. Revisa tus datos e inténtalo de nuevo.';
    default:
      return 'Contraseña incorrecta o error del servicio. Revisa tus datos e inténtalo de nuevo.';
  }
}

export function loginScreen(onLoggedIn: () => void): Screen {
  const el = h('div', 'screen login');
  el.appendChild(img('logo', 'img/logo.png'));
  el.appendChild(h('h1', '', 'Iniciar sesión'));
  const col = h('div', 'col');
  el.appendChild(col);

  const user = document.createElement('input');
  user.className = 'field';
  user.placeholder = 'Usuario';
  user.value = Session.user;
  user.autocomplete = 'off';
  col.appendChild(user);

  const pass = document.createElement('input');
  pass.className = 'field';
  pass.type = 'password';
  pass.placeholder = 'Contraseña';
  pass.value = Session.pass;
  col.appendChild(pass);

  const row = h('div', 'row');
  col.appendChild(row);
  const show = button('Mostrar contraseña', false, () => {
    pass.type = pass.type === 'password' ? 'text' : 'password';
    show.textContent = pass.type === 'password' ? 'Mostrar contraseña' : 'Ocultar contraseña';
  });
  row.appendChild(h('span'));
  row.appendChild(show);

  let busy = false;
  const msg = h('div', 'msg error', '');
  const go = button('Ingresar', true, () => submit());
  go.style.display = 'block';
  go.style.textAlign = 'center';
  col.appendChild(go);
  col.appendChild(msg);

  const foot = h('div', 'foot muted', '');
  el.appendChild(foot);
  const paintFoot = () => {
    foot.textContent = describeNetwork() + '   ·   BLUEnet TV ' + APP_VERSION + (Session.devMode ? '   ·   modo técnico' : '');
  };
  paintFoot();
  const netTimer = window.setInterval(paintFoot, 5000);

  // 0 usuario, 1 contrasena, 2 mostrar, 3 ingresar
  const items: HTMLElement[] = [user, pass, show, go];
  let at = user.value ? (pass.value ? 3 : 1) : 0;
  const paint = () => items.forEach((it, i) => it.classList.toggle('focus', i === at));

  for (const f of [user, pass]) {
    f.addEventListener('keydown', e => {
      if (e.keyCode === 65376 || e.keyCode === 13) {
        // "Listo" en el teclado del TV: pasa al siguiente
        e.preventDefault();
        e.stopPropagation();
        f.blur();
        at = f === user ? 1 : 3;
        paint();
        if (at === 1) {
          pass.focus();
        }
      } else if (e.keyCode === 65385) {
        f.blur();
      }
    });
  }

  async function submit(): Promise<void> {
    if (busy) {
      return;
    }
    const u = user.value.trim();
    const p = pass.value;
    if (!u || !p) {
      msg.textContent = 'Escribe tu usuario y tu contraseña.';
      return;
    }
    busy = true;
    msg.className = 'msg muted';
    msg.textContent = 'Ingresando…';
    try {
      const auth = await X.authenticate(serverToUse(), u, p, Session.base);
      Session.user = u;
      Session.pass = p;
      applyAuth(auth);
      saveSession();
      msg.textContent = '';
      onLoggedIn();
    } catch (e) {
      const err = e instanceof X.ApiError ? e : new X.ApiError(X.ErrKind.NETWORK, String(e));
      if (err.kind === X.ErrKind.CREDENTIALS) {
        pass.value = '';
      }
      msg.className = 'msg error';
      msg.textContent = friendly(err) + (Session.devMode ? '\n(' + err.message + ')' : '');
    } finally {
      busy = false;
    }
  }

  let sevens = 0;
  return {
    el,
    onShow() {
      paint();
    },
    destroy() {
      clearInterval(netTimer);
    },
    onKey(k, e) {
      if (k === 'digit' && e.keyCode === 55 && document.activeElement !== user && document.activeElement !== pass) {
        // modo tecnico oculto: 7 veces la tecla 7
        if (++sevens >= 7) {
          sevens = 0;
          Session.devMode = !Session.devMode;
          saveSession();
          paintFoot();
          toast(Session.devMode ? 'Modo técnico activado' : 'Modo técnico desactivado');
        }
        return true;
      }
      if (k === 'back') {
        if (document.activeElement === user || document.activeElement === pass) {
          (document.activeElement as HTMLElement).blur();
          return true;
        }
        exitApp();
        return true;
      }
      if (k === 'up' && at > 0) {
        at--;
      } else if (k === 'down' && at < items.length - 1) {
        at++;
      } else if (k === 'ok') {
        if (at <= 1) {
          items[at].focus();
        } else {
          items[at].click();
        }
        return true;
      } else {
        return true;
      }
      user.blur();
      pass.blur();
      paint();
      return true;
    },
  };
}
