/** BLUEnet TV para televisores Samsung (Tizen). */
import {homeScreen} from './home';
import {loginScreen} from './login';
import {exitApp, polyfills, registerKeys} from './platform';
import {Parental, isLoggedIn, loadSession} from './store';
import {initScreens, resetTo} from './ui';

polyfills();
registerKeys();
loadSession();

// el control parental se vuelve a bloquear al salir de la app
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    Parental.unlocked = false;
  }
});

initScreens(document.getElementById('root')!, exitApp);

function showLogin(): void {
  resetTo(loginScreen(showHome));
}

function showHome(resume = false): void {
  const home = homeScreen(showLogin);
  resetTo(home);
  if (resume) {
    home.resumeLastChannel();
  }
}

if (isLoggedIn()) {
  showHome(true);
} else {
  showLogin();
}
