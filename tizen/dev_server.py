#!/usr/bin/env python3
"""Solo para probar en la PC: sirve app/ y la API Xtream simulada (tools/mock_xtream.py) en el mismo puerto.
Abrir http://localhost:8765/index.html?server=local  (usuario juan, contraseña: ver GOOD en mock_xtream.py)."""
import os, sys
from http.server import HTTPServer, SimpleHTTPRequestHandler
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'tools'))
import mock_xtream  # noqa: E402

APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'app')


class Dev(mock_xtream.H):
    def do_GET(self):
        if 'player_api.php' in self.path:
            return mock_xtream.H.do_GET(self)
        SimpleHTTPRequestHandler.do_GET(self)

    def translate_path(self, path):
        return SimpleHTTPRequestHandler.translate_path(self, path)


class Handler(Dev, SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        SimpleHTTPRequestHandler.__init__(self, *a, directory=APP, **k)


HTTPServer(('127.0.0.1', int(sys.argv[1]) if len(sys.argv) > 1 else 8765), Handler).serve_forever()
