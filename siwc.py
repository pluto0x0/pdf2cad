"""Sign in with ChatGPT for a single-user Windows loopback installation."""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import threading
import time
from urllib.error import HTTPError
from urllib.parse import urlencode, parse_qs
from urllib.request import Request, build_opener, HTTPRedirectHandler
import uuid

import jwt
from diagnostics import DiagnosticHTTPSHandler, open_request, stream_event

ISSUER = 'https://auth.openai.com'
RESOURCE = 'https://api.openai.com/v1'
TOKEN = ISSUER + '/api/accounts/oauth/token'
FIRST = 'dynamic_agent_client'
PLAN = 'chatgpt.tokens.use.direct'
SCOPES = 'openid profile email offline_access resource.invoke ' + PLAN
INVALID = {'invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired',
           'refresh_token_invalidated', 'refresh_token_reused'}
KEYS = jwt.PyJWKClient(ISSUER + '/.well-known/jwks.json', timeout=10)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


opener = build_opener(NoRedirect(), DiagnosticHTTPSHandler())


class RemoteError(ValueError):
    def __init__(self, status, code='', request_id=''):
        self.code = code
        self.status = status
        message = {
            400: '请检查授权、所选模型和输入格式', 401: '请重新登录 ChatGPT',
            403: '请检查账户、工作区权限及地区限制', 429: '请检查用量限制或稍后再试',
            503: '服务暂不可用，请稍后重试'
        }.get(status, '请求未完成，请稍后重试')
        if code in INVALID:
            message = '授权已失效，请重新登录'
        if code == 'subscription_sharing_usage_limit_exceeded':
            message = '已达到用量上限，请在 ChatGPT 中管理用量'
        super().__init__(f'ChatGPT {status} · {message}。' + (' 请求编号 ' + request_id if request_id else ''))


def stream_text(stream):
    # Only accept a completed response. Never use partial drawing instructions.
    total = 0
    for line in stream:
        total += len(line)
        if total > 8 * 1024**2:
            break
        if not line.startswith(b'data:'):
            continue
        raw = line[5:].strip()
        if raw == b'[DONE]':
            break
        event = json.loads(raw)
        kind = event.get('type')
        stream_event(kind)
        response = event.get('response') or {}
        if kind == 'response.completed' and response.get('status') == 'completed':
            return ''.join(part['text'] for item in response['output'] if item['type'] == 'message'
                           for part in item['content'] if part['type'] == 'output_text')
        if kind in ('response.failed', 'response.incomplete', 'error'):
            raise RemoteError(502, (response.get('error') or event).get('code'))
    raise ValueError('ChatGPT 审查流没有完成，未采用部分结果。')


def request(url, *, form=None, bearer=None, body=None, revoke=False):
    headers = {'User-Agent': 'CADFlow/1.0'}
    data = None
    if bearer:
        headers['Authorization'] = 'Bearer ' + bearer
    if form:
        data = urlencode(form).encode()
        headers['Content-Type'] = 'application/x-www-form-urlencoded'
    if body:
        headers['Content-Type'] = 'application/json'
        headers['Accept'] = 'text/event-stream'
        data = json.dumps(body, allow_nan=False).encode()
    try:
        with open_request(opener, Request(url, data, headers), timeout=105 if body else 12) as res:
            if revoke:
                return res.status == 200
            if body:
                return stream_text(res)
            return json.loads(res.read(4 * 1024**2))
    except HTTPError as exc:
        code = ''
        try:
            error = json.loads(exc.read(65536)).get('error')
            code = error.get('code') if isinstance(error, dict) else error
        except (AttributeError, ValueError):
            pass
        raise RemoteError(exc.code, code if isinstance(code, str) else '', exc.headers.get('x-request-id')) from None
    except (OSError, json.JSONDecodeError, TypeError, KeyError):
        raise ValueError('无法读取 OpenAI 响应，请检查网络后重试。') from None


def verify(token, client, nonce):
    key = KEYS.get_signing_key_from_jwt(token)
    claims = jwt.decode(token, key.key, algorithms=['RS256'], issuer=ISSUER, audience=client,
                        options={'require': ['sub', 'exp', 'iat', 'nonce']}, leeway=5)
    if not claims['sub'] or claims['nonce'] != nonce or claims.get('azp', client) != client:
        raise ValueError('登录身份验证失败。')
    return claims


class Accounts:
    def __init__(self, callback, path=None):
        self.callback = callback
        self.path = path
        self.lock = threading.RLock()
        self.pending = None
        self.data = None
        self.reset()

    def reset(self):
        self.session = secrets.token_urlsafe(18)
        self.catalog = {}
        self.cache_until = 0
        self.limited = False

    def load(self):
        if self.data is not None:
            return
        if self.path is None:
            self.path = Path(os.environ['LOCALAPPDATA']) / 'CADFlow' / 'accounts.dpapi'
        if self.path.exists():
            import win32crypt
            self.data = json.loads(win32crypt.CryptUnprotectData(self.path.read_bytes(), None, None, None, 1)[1])
        else:
            local = (Path(os.environ.get('CADFLOW_DESKTOP_HOME', Path(__file__).parent)) / 'config.local.json').is_file()
            self.data = dict(host='urn:uuid:' + str(uuid.uuid4()), accounts={}, active='local' if local else 'off')

    def save(self):
        import win32crypt
        encrypted = win32crypt.CryptProtectData(json.dumps(self.data).encode(), 'CADFlow', None, None, None, 1)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix('.tmp')
        try:
            tmp.write_bytes(encrypted)
            os.replace(tmp, self.path)
        except OSError:
            self.data = None
            self.reset()
            raise

    def status(self):
        with self.lock:
            self.load()
            entries = []
            for key, a in self.data['accounts'].items():
                entries.append(dict(id=key, label=a['label'], signed=bool(a.get('access_token')),
                                    plan=PLAN in a.get('scopes', [])))
            return dict(active=self.data['active'], accounts=entries, session=self.session)

    def begin(self, key=None):
        with self.lock:
            self.load()
            a = self.data['accounts'][key] if key else {}
            self.save()  # persist the host identifier before opening the browser
            verifier = secrets.token_urlsafe(48)
            digest = hashlib.sha256(verifier.encode()).digest()
            state, nonce = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
            params = dict(response_type='code', client_id=a.get('client_id', FIRST),
                          redirect_uri=self.callback, resource=RESOURCE, scope=SCOPES,
                          ext_agent_host_id=self.data['host'], nonce=nonce, state=state,
                          code_challenge=base64.urlsafe_b64encode(digest).decode().rstrip('='),
                          code_challenge_method='S256')
            if not key:
                params['agent_name_hint'] = 'CADFlow'
            elif a.get('id_token'):
                params['id_token_hint'] = a['id_token']
                if PLAN not in a['scopes']:
                    params['prompt'] = 'consent'
            self.pending = (state, nonce, verifier, key, time.monotonic() + 900)
            return ISSUER + '/api/accounts/authorize?' + urlencode(params)

    @staticmethod
    def credentials(result, previous):
        if result['token_type'].lower() != 'bearer' or not result['access_token']:
            raise ValueError('无效的登录凭据。')
        return dict(access_token=result['access_token'], refresh_token=result.get('refresh_token', ''),
                    id_token=result.get('id_token', previous.get('id_token')),
                    expires=time.time() + int(result['expires_in']),
                    scopes=result['scope'].split() if 'scope' in result else previous.get('scopes', []))

    def finish(self, query):
        with self.lock:
            p = parse_qs(query, keep_blank_values=True, max_num_fields=20)
            if not self.pending or any(len(v) != 1 for v in p.values()):
                raise ValueError('登录请求无效。')
            state, nonce, verifier, key, expiry = self.pending
            if p.get('state') != [state] or time.monotonic() > expiry:
                raise ValueError('登录请求已失效。')
            self.pending = None
            if 'error' in p:
                return 'denied'
            accounts = self.data['accounts']
            old = accounts.get(key, {})
            cid = p.get('client_id', [old.get('client_id')])[0]
            if not cid or cid == FIRST or (key and cid != old['client_id']) or not p.get('code', [''])[0]:
                raise ValueError('注册编号或授权码无效。')
            result = request(TOKEN, form=dict(grant_type='authorization_code', code=p['code'][0],
                             client_id=cid, resource=RESOURCE, code_verifier=verifier, redirect_uri=self.callback))
            claims = verify(result['id_token'], cid, nonce)
            if not key:
                key = next((k for k, v in accounts.items() if v['client_id'] == cid), secrets.token_hex(8))
                old = accounts.get(key, {})
            if old and claims['sub'] != old['sub']:
                raise ValueError('账户与已保存的注册信息不一致。')
            record = self.credentials(result, {})
            label = old.get('label') or (claims.get('email') or 'ChatGPT') + ' · ' + key[:6]
            record.update(client_id=cid, sub=claims['sub'], label=label)
            accounts[key] = record
            self.data['active'] = key
            enabled = PLAN in record['scopes']
            first = enabled and not self.data.get('welcomed')
            if enabled:
                self.data['welcomed'] = True
            self.save()
            self.reset()
            return 'welcome' if first else 'connected' if enabled else 'disabled'


    def clear(self, a):
        for field in ('access_token', 'refresh_token', 'id_token', 'scopes', 'expires'):
            a.pop(field, None)
        self.save()
        self.reset()

    def sign_out(self, key):
        with self.lock:
            self.load()
            self.pending = None
            a = self.data['accounts'][key]
            revoked = not a.get('refresh_token')
            if self.data['active'] == key:
                self.data['active'] = 'off'
            if not revoked:
                for delay in (0, 1):
                    time.sleep(delay)
                    try:
                        info = request(ISSUER + '/.well-known/openid-configuration')
                        endpoint = info['revocation_endpoint']
                        if not endpoint.startswith(ISSUER + '/'):
                            break
                        revoked = request(endpoint, form=dict(token=a['refresh_token'],
                                          token_type_hint='refresh_token', client_id=a['client_id']), revoke=True)
                        break
                    except RemoteError as exc:
                        if exc.status < 500:
                            break
                    except (ValueError, KeyError):
                        pass
            self.clear(a)
            return revoked

    def select(self, key):
        with self.lock:
            self.load()
            a = self.data['accounts'].get(key)
            if key not in ('off', 'local') and not (a and a.get('access_token') and PLAN in a['scopes']):
                raise ValueError('请先登录并允许使用 ChatGPT 套餐。')
            self.pending = None
            self.data['active'] = key
            self.save()
            self.reset()

    def check(self, session):
        with self.lock:
            self.load()
            if self.session != session:
                raise ValueError('AI 账户已变更，请重新打开账户面板确认。')
            key = self.data['active']
            if key == 'off':
                raise ValueError('当前仅本机处理，请先连接审查服务。')
            return key

    def token(self, session):
        with self.lock:
            key = self.check(session)
            a = self.data['accounts'][key]
            if PLAN not in a.get('scopes', []):
                raise ValueError('请登录并允许使用 ChatGPT 套餐。')
            if self.limited:
                raise ValueError('请在 ChatGPT 管理用量，恢复后重新选择账户。')
            if time.time() >= a['expires'] - 30:
                if not a.get('refresh_token'):
                    raise ValueError('请重新登录 ChatGPT。')
                try:
                    result = request(TOKEN, form=dict(grant_type='refresh_token', client_id=a['client_id'],
                                     resource=RESOURCE, refresh_token=a['refresh_token']))
                except RemoteError as exc:
                    if exc.code in INVALID:
                        self.clear(a)
                    raise
                a.update(self.credentials(result, a))
                self.save()
                if PLAN not in a['scopes']:
                    raise ValueError('当前账户未授权使用 ChatGPT 套餐。')
            return a['access_token']

    def models(self, session, *, refresh=False):
        with self.lock:
            token = self.token(session)
            if refresh or time.monotonic() >= self.cache_until:
                raw = request(RESOURCE + '/models', bearer=token)
                catalog = {m['slug']: m.get('display_name') or m['slug'] for m in raw.get('models', [])
                                if m.get('visibility') == 'list' and m.get('slug')}
                if not catalog:
                    raise ValueError('当前 ChatGPT 账户没有可用的审查模型。')
                self.catalog = catalog
                self.cache_until = time.monotonic() + 90
            return self.catalog.copy()

    def respond(self, session, model, prompt, content, schema):
        parts = [dict(type='input_text', text=content[0]['text'])]
        for item in content[1:]:
            parts.append(dict(type='input_image', image_url=item['image_url']['url'], detail='high'))
        body = dict(store=False, stream=True, model=model, instructions=prompt,
                    input=[dict(role='user', content=parts)],
                    text=dict(format=dict(type='json_schema', name='drawing_review', strict=True, schema=schema)))
        try:
            text = request(RESOURCE + '/responses', bearer=self.token(session), body=body)
        except RemoteError as exc:
            with self.lock:
                if session == self.session and exc.code == 'subscription_sharing_usage_limit_exceeded':
                    self.limited = True
            raise
        self.check(session)
        return text
