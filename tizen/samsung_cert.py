#!/usr/bin/env python3
"""
Certificados de Samsung para instalar BLUEnet TV en televisores Samsung (sin la ventana grafica de
Tizen Studio). Hace lo mismo que la extension "Samsung Certificate" de Tizen Studio:

  Cada cuenta Samsung tiene su carpeta (--cuenta, por defecto "bluenet" = cuenta de la empresa, la que publica
  en la tienda). "personal" es la cuenta con la que se hicieron las primeras pruebas en el emulador.

  1) python3 samsung_cert.py [--cuenta bluenet] login
       Abre la pagina de inicio de sesion de Samsung; la persona inicia sesion con la cuenta Samsung elegida.
       Samsung redirige a http://localhost:4794/signin/callback y aqui se guarda el token.
  2) python3 samsung_cert.py [--cuenta bluenet] create --duid <DUID del TV> [--duid <otro DUID> ...]
       Pide a Samsung el certificado de autor y el de distribuidor (con los televisores permitidos),
       arma los .p12 y crea el perfil de firma en el CLI de Tizen ("BLUEnet" para la cuenta de la empresa,
       "BLUEnet-<cuenta>" para las demas).
  3) tizen package -t wgt -s BLUEnet -- <carpeta>   (lo hace build_wgt.sh)

Las claves privadas, los certificados y las contrasenas quedan en ~/tools/tizen-studio-data/keystore/samsung
(fuera del repositorio). El certificado de AUTOR identifica a quien publica: hay que guardarlo y reutilizarlo
siempre (si se pierde, los televisores no aceptan actualizaciones de la app).
"""
import argparse
import json
import os
import secrets
import subprocess
import sys
import urllib.parse
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer

BASE = os.path.expanduser('~/tools/tizen-studio-data/keystore/samsung')
HOME = BASE  # se fija con --cuenta
TIZEN = os.path.expanduser('~/tools/tizen-studio/tools/ide/bin/tizen')
CA_JAR = os.path.expanduser(
    '~/tools/tizen-studio/tools/certificate-manager/plugins/org.tizen.common.cert_1.0.0.202510211036.jar')
LOGIN_URL = ('https://account.samsung.com/mobile/account/check.do?serviceID=v285zxnl3h&actionID=StartOAuth2'
             '&accessToken=Y&redirect_uri=http://localhost:4794/signin/callback')
AUTHORS = 'https://svdca.samsungqbe.com/apis/v3/authors'
DISTRIBUTORS = 'https://svdca.samsungqbe.com/apis/v3/distributors'
PROFILE = 'BLUEnet'


def use_account(cuenta):
    global HOME, PROFILE
    # la cuenta personal quedo en la carpeta base (asi se creo al principio)
    HOME = BASE if cuenta == 'personal' else os.path.join(BASE, cuenta)
    PROFILE = 'BLUEnet' if cuenta == 'bluenet' else 'BLUEnet-' + cuenta


def path(name):
    return os.path.join(HOME, name)


def save_private(name, data):
    os.makedirs(HOME, mode=0o700, exist_ok=True)
    p = path(name)
    with open(p, 'w' if isinstance(data, str) else 'wb') as f:
        f.write(data)
    os.chmod(p, 0o600)


# ------------------------------------------------------------------ 1) inicio de sesion

def login():
    got = {}

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _take(self, params):
            for k, v in params.items():
                got[k] = v[0] if isinstance(v, list) else v
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.end_headers()
            self.wfile.write('<h2>Listo. Ya puedes cerrar esta pestaña y volver a Claude.</h2>'.encode())

        def do_GET(self):
            u = urllib.parse.urlparse(self.path)
            if u.path.startswith('/signin/callback'):
                self._take(urllib.parse.parse_qs(u.query))
            else:
                self.send_response(404)
                self.end_headers()

        def do_POST(self):
            n = int(self.headers.get('Content-Length') or 0)
            body = self.rfile.read(n).decode('utf-8', 'replace')
            self._take(urllib.parse.parse_qs(body))

    srv = HTTPServer(('127.0.0.1', 4794), H)
    print('Abre esta direccion en el navegador e inicia sesion con tu cuenta Samsung:\n' + LOGIN_URL, flush=True)
    while not got:
        srv.handle_request()
    # Samsung manda un campo "code" con JSON (access_token, userId, inputEmailID...)
    data = dict(got)
    if 'code' in data:
        try:
            data.update(json.loads(data['code']))
        except ValueError:
            pass
    token = data.get('access_token')
    user_id = data.get('userId') or data.get('user_id')
    email = data.get('inputEmailID') or data.get('email') or ''
    if not token or not user_id:
        print('No llego el token. Campos recibidos: ' + ', '.join(sorted(data.keys())))
        sys.exit(1)
    save_private('login.json', json.dumps({'access_token': token, 'user_id': user_id, 'email': email}))
    print('Sesion de Samsung guardada (cuenta %s).' % (email or 'sin correo'))


# ------------------------------------------------------------------ 2) certificados

def openssl(*args, stdin=None):
    return subprocess.run(['openssl'] + list(args), input=stdin, check=True, capture_output=True).stdout


def multipart(url, fields, csr_bytes):
    b = uuid.uuid4().hex
    parts = []
    for k, v in fields.items():
        parts.append(('--%s\r\nContent-Disposition: form-data; name="%s"\r\n\r\n%s\r\n' % (b, k, v)).encode())
    parts.append(('--%s\r\nContent-Disposition: form-data; name="csr"; filename="request.csr"\r\n'
                  'Content-Type: application/octet-stream\r\n\r\n' % b).encode() + csr_bytes + b'\r\n')
    parts.append(('--%s--\r\n' % b).encode())
    req = urllib.request.Request(url, data=b''.join(parts), method='POST',
                                 headers={'Content-Type': 'multipart/form-data; boundary=' + b})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        print('Samsung respondio HTTP %s: %s' % (e.code, e.read()[:500].decode('utf-8', 'replace')))
        sys.exit(1)


def ca(name):
    import zipfile
    with zipfile.ZipFile(CA_JAR) as z:
        return z.read('res/ca/' + name)


def pem_of(data):
    """Samsung devuelve el certificado en PEM (o en DER): siempre lo dejamos en PEM."""
    if b'BEGIN CERTIFICATE' in data:
        return data
    return openssl('x509', '-inform', 'DER', '-outform', 'PEM', stdin=data)


def make_p12(kind, key, cert_pem, ca_pem, password):
    open(path(kind + '.crt'), 'wb').write(cert_pem)
    open(path(kind + '-ca.crt'), 'wb').write(pem_of(ca_pem))
    openssl('pkcs12', '-export', '-inkey', path(kind + '.key'), '-in', path(kind + '.crt'),
            '-certfile', path(kind + '-ca.crt'), '-name', 'usercertificate', '-out', path(kind + '.p12'),
            '-passout', 'pass:' + password,
            '-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1')
    os.chmod(path(kind + '.p12'), 0o600)


def create(duids, name):
    login_data = json.load(open(path('login.json')))
    token, user_id, email = login_data['access_token'], login_data['user_id'], login_data.get('email', '')
    pw_file = path('password.txt')
    if os.path.exists(pw_file):
        password = open(pw_file).read().strip()
    else:
        password = secrets.token_urlsafe(18)
        save_private('password.txt', password)

    # autor: se crea una sola vez y se reutiliza siempre
    if not os.path.exists(path('author.p12')):
        openssl('genrsa', '-out', path('author.key'), '2048')
        os.chmod(path('author.key'), 0o600)
        csr = openssl('req', '-new', '-key', path('author.key'), '-subj', '/CN=%s/O=%s/C=EC' % (name, name))
        cert = multipart(AUTHORS, {'access_token': token, 'user_id': user_id, 'platform': 'VD'}, csr)
        make_p12('author', None, pem_of(cert), ca('vd_tizen_dev_author_ca.cer'), password)
        print('Certificado de autor creado.')
    else:
        print('Se reutiliza el certificado de autor existente.')

    # distribuidor: lleva la lista de televisores permitidos (DUID); se rehace al agregar televisores
    openssl('genrsa', '-out', path('distributor.key'), '2048')
    os.chmod(path('distributor.key'), 0o600)
    san = ','.join(['URI:URN:tizen:packageid='] + ['URI:URN:tizen:deviceid=' + d for d in duids])
    subj = '/CN=TizenSDK' + ('/emailAddress=' + email if email else '')
    csr = openssl('req', '-new', '-key', path('distributor.key'), '-subj', subj, '-addext', 'subjectAltName=' + san)
    cert = multipart(DISTRIBUTORS, {'access_token': token, 'user_id': user_id, 'platform': 'VD',
                                    'privilege_level': 'Public', 'developer_type': 'Individual'}, csr)
    make_p12('distributor', None, pem_of(cert), ca('vd_tizen_dev_public2.crt'), password)
    json.dump({'duids': duids}, open(path('duids.json'), 'w'))
    print('Certificado de distribuidor creado para %d televisor(es).' % len(duids))

    subprocess.run([TIZEN, 'security-profiles', 'remove', '-n', PROFILE], capture_output=True)
    r = subprocess.run([TIZEN, 'security-profiles', 'add', '-n', PROFILE, '-a', path('author.p12'), '-p', password,
                        '-d', path('distributor.p12'), '-dp', password], capture_output=True, text=True)
    print(r.stdout.strip().splitlines()[-1] if r.stdout.strip() else r.stderr.strip())
    print('Perfil de firma "%s" listo.' % PROFILE)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--cuenta', default='bluenet', help='bluenet (empresa, por defecto) o personal')
    sub = ap.add_subparsers(dest='cmd', required=True)
    sub.add_parser('login')
    c = sub.add_parser('create')
    c.add_argument('--duid', action='append', required=True, help='DUID del televisor (se puede repetir)')
    c.add_argument('--name', default='BLUEnet')
    a = ap.parse_args()
    use_account(a.cuenta)
    if a.cmd == 'login':
        login()
    else:
        create(a.duid, a.name)
