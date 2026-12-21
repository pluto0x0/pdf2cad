"""Private loopback service for the Windows shell. Stdin is the parent lifetime pipe."""
import os
import sys
import threading
from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs

import server
from siwc import Accounts


class DesktopHandler(server.Handler):
    def do_GET(self):
        if not self.valid():
            return self.msg('Invalid host', 403)
        url = urlsplit(self.path)
        if url.path == '/' and 'siwc' in parse_qs(url.query):
            success = parse_qs(url.query)['siwc'][0] in ('connected', 'welcome')
            msg = '已连接 ChatGPT' if success else '未完成套餐授权'
            page = f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
            <title>CADFlow · {msg}</title>
            <body style="background:#101e32;color:#edf5ff;text-align:center;padding:18vh 16px;font:16px 'Microsoft YaHei UI',sans-serif">
            <strong style="color:#77b4ff">CADFlow</strong><h1>{msg}</h1>
            <p>可以关闭此标签页，回到 CADFlow 桌面应用。</p></body></html>"""
            return self.reply(page.encode(), 200, 'text/html; charset=utf-8')
        super().do_GET()


class DesktopAccounts(Accounts):
    def begin(self, key=None):
        self.outcome = None
        return super().begin(key)

    def finish(self, query):
        with self.lock:
            try:
                self.outcome = super().finish(query)
                return self.outcome
            except Exception:
                if self.pending is None:
                    self.outcome = 'failed'
                raise

    def status(self):
        with self.lock:
            return dict(super().status(), outcome=getattr(self, 'outcome', None))


def start():
    with ThreadingHTTPServer(('127.0.0.1', 0), DesktopHandler) as srv:
        server.updates = server.Updates(os.environ.get('CADFLOW_DESKTOP_HOME'))
        server.PORT = srv.server_port
        server.URL = 'http://127.0.0.1:' + str(server.PORT)
        server.accounts = DesktopAccounts(server.URL + '/auth/callback')

        def parent():
            sys.stdin.buffer.read(1)
            srv.shutdown()

        threading.Thread(target=parent, daemon=True).start()
        print('CADFLOW_PORT=' + str(server.PORT), flush=True)
        srv.serve_forever(poll_interval=0.15)


if __name__ == '__main__':
    start()
