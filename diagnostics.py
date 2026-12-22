"""Opt-in connectivity check using the same account and HTTP clients as drawing."""
from contextvars import ContextVar
from datetime import datetime, timezone
from http.client import HTTPSConnection, HTTPException, IncompleteRead, RemoteDisconnected
import json
import platform
import re
import socket
import ssl
from time import perf_counter
from urllib.error import HTTPError, URLError
from urllib.request import HTTPSHandler

from updates import VERSION

# The server handles several drawing and account requests concurrently. Only
# attach metadata to a user's explicit check, never to unrelated traffic.
_trace = ContextVar('connection_test', default=None)
_ENDPOINTS = {
    'https://auth.openai.com/api/accounts/oauth/token': '刷新授权',
    'https://api.openai.com/v1/models': '套餐模型列表',
    'https://api.openai.com/v1/responses': '套餐模型输出',
    'http://127.0.0.1:8317/v1/models': '本机模型列表',
    'http://127.0.0.1:8317/v1/chat/completions': '本机模型输出',
}
_PROMPT = 'Return exactly OK in the result field.'
_CONTENT = [dict(type='text', text='CADFlow connection test')]
_SCHEMA = dict(type='object', properties=dict(result=dict(type='string')),
               required=['result'], additionalProperties=False)
_LIMIT = 'subscription_sharing_usage_limit_exceeded'
_CODES = {_LIMIT, 'rate_limit_exceeded', 'insufficient_quota', 'model_not_found',
          'invalid_api_key', 'invalid_request_error', 'server_error', 'invalid_scope',
          'unsupported_country_region_territory', 'invalid_token', 'access_denied',
          'context_length_exceeded', 'service_unavailable', 'unsupported_parameter'}


def elapsed(start):
    return round((perf_counter() - start) * 1000)


class _TimedConnection(HTTPSConnection):
    # Time the real socket connection (possibly to a proxy), not a second
    # direct probe which could follow a different route.
    def connect(self):
        trace = _trace.get()
        dial = self._create_connection
        def timed_dial(*args, **kwargs):
            start = perf_counter()
            try:
                sock = dial(*args, **kwargs)
            except OSError:
                trace['lines'].append(f'  DNS / TCP 未连接 · {elapsed(start)} ms')
                raise
            family = 'IPv6' if sock.family == socket.AF_INET6 else 'IPv4'
            trace['lines'].append(f'  DNS / TCP · {family} · {elapsed(start)} ms')
            trace['handshake'] = perf_counter()
            return sock
        self._create_connection = timed_dial
        try:
            super().connect()
        except OSError:
            if 'handshake' in trace:
                trace['lines'].append('  代理隧道或 TLS 握手失败' if self._tunnel_host else '  TLS 握手失败')
            raise
        finally:
            self._create_connection = dial
        phase = '代理隧道 + TLS' if self._tunnel_host else 'TLS 握手'
        trace['lines'].append(f"  {phase} · {self.sock.version()} · {elapsed(trace['handshake'])} ms")


class DiagnosticHTTPSHandler(HTTPSHandler):
    def https_open(self, req):
        if _trace.get() is None:
            return super().https_open(req)
        return self.do_open(_TimedConnection, req, context=self._context)


def open_request(client, req, timeout):
    """Use the production opener, including proxy, TLS and redirect policies."""
    trace = _trace.get()
    if trace is None:
        return client.open(req, timeout=timeout)
    url = req.full_url
    if url not in _ENDPOINTS:
        raise ValueError('未知检测目标')
    timeout = min(timeout, 40)
    start = perf_counter()
    trace.pop('handshake', None)
    trace.pop('status', None)
    trace['step'] = _ENDPOINTS[url]
    trace['lines'].append(f"{trace['step']} · {req.get_method()} {url} · 超时 {timeout} s")
    response = None
    try:
        response = client.open(req, timeout=timeout)
        return response
    except HTTPError as exc:
        response = exc
        raise
    except Exception as exc:
        trace['network'] = exc
        raise
    finally:
        proxy = req.has_proxy() or bool(getattr(req, '_tunnel_host', None))
        parts = ['使用代理' if proxy else '直连']
        if response is None:
            parts.append(f'未收到响应头 · {elapsed(start)} ms')
        else:
            status = response.status
            trace['status'] = status
            parts.extend([f'HTTP {status}', f'响应头 {elapsed(start)} ms'])
            if url.startswith('https:') and 'handshake' in trace:
                parts.append('TLS 证书验证通过')
            headers = response.headers
            rid = headers.get('x-request-id', '')
            if re.fullmatch(r'(?:req_[a-zA-Z0-9]{8,80}|[a-fA-F0-9-]{32,36})', rid):
                parts.append('请求编号 '+rid)
            wait = headers.get('retry-after', '')
            if re.fullmatch(r'\d{1,6}', wait):
                parts.append('建议等待 '+wait+' s')
            kind = headers.get('Content-Type', '').split(';')[0].strip().lower()
            parts.append(kind if kind in ('text/event-stream','application/json','text/html') else '其他响应类型')
        trace['lines'].append('  ' + ' · '.join(parts))


def stream_event(kind):
    trace = _trace.get()
    if trace is None:
        return
    if perf_counter() - trace['start'] > 60:
        raise TimeoutError()
    if kind == 'response.output_text.delta' and not trace.get('first'):
        trace['first'] = True
        trace['lines'].append(f"首段文本 · 自测试开始 {elapsed(trace['start'])} ms")
    if kind in ('response.completed','response.failed','response.incomplete','error'):
        trace['lines'].append('流事件 · '+kind)


def failure(exc, trace, local):
    # Do not stringify exceptions, response bodies, headers or user settings.
    import siwc
    code = getattr(exc, 'code', '')
    if isinstance(code, str) and code in _CODES | siwc.INVALID:
        trace['lines'].append('服务错误码 · '+code)
        if code in siwc.INVALID:
            return '登录授权已失效，请重新登录 ChatGPT。'
        if code in (_LIMIT,'insufficient_quota'):
            return '用量已达上限，请检查账户用量和可用额度。'
        if code == 'model_not_found':
            return '模型不可用，请刷新账户或更换模型。'
    status = trace.get('status', 0)
    if status >= 400:
        return {
            400:'请求被拒绝，请确认模型支持结构化输出并检查授权。',
            401:'请检查本机 API 密钥。' if local else '身份验证失败，请重新登录 ChatGPT。',
            403:'访问被拒绝，请检查服务权限、工作区策略和网络限制。',
            404:'找不到接口或模型，请核对服务和模型权限。',
            407:'代理要求身份验证，请检查系统代理设置。',
            429:'请求受限，请检查用量或稍后重试。',
        }.get(status, '服务或网关异常，请稍后重试。' if status>=500 else '请求被拒绝，请检查服务配置。')
    err = trace.get('network', exc)
    if isinstance(exc.__context__, (OSError,HTTPException)) and 'network' not in trace:
        err = exc.__context__
    if isinstance(err, URLError):
        err = err.reason
    if isinstance(err, OSError):
        n = getattr(err,'winerror',None) or err.errno
        if isinstance(n,int):
            trace['lines'].append(f'系统错误码 · {n}')
    if isinstance(err, socket.gaierror):
        return 'DNS 解析失败，请检查网络及代理服务器的域名解析。'
    if isinstance(err, ssl.SSLCertVerificationError):
        return 'TLS 证书验证失败，请检查系统时间、受信任证书和 HTTPS 代理。'
    if isinstance(err, ssl.SSLError):
        return 'TLS 连接异常，请检查 HTTPS 代理或网络拦截。'
    if isinstance(err, TimeoutError):
        return '网络超时，请检查服务可用性、代理或网络延迟。'
    if isinstance(err, ConnectionRefusedError):
        return '连接被拒绝，请确认本机 8317 端口的服务已启动。' if local else '连接被拒绝，请检查代理和防火墙。'
    if isinstance(err, (ConnectionResetError,IncompleteRead,RemoteDisconnected)):
        return '连接中断，请检查代理、网关和流式传输限制。'
    if isinstance(err, (OSError,HTTPException)) or 'network' in trace:
        return '连接失败，请检查代理、网络和防火墙设置。'
    if trace['step']=='本机配置':
        return '本机 API 配置不可用，请检查 config.local.json 中的密钥。'
    if trace['step']=='套餐模型输出':
        return '模型未返回完整的响应流，请检查网关是否支持 SSE 流式输出。'
    if trace['step']=='授权检查' or trace['step']=='刷新授权':
        return '无法使用当前套餐，请检查登录、授权和用量。'
    return '服务响应不符合预期，请检查模型列表、接口地址及结构化输出支持。'


def diagnose(accounts, session, preferred):
    import reviewer
    import siwc
    start = perf_counter()
    lines = [f'CADFlow {VERSION} · GPT 网络诊断',
             datetime.now(timezone.utc).isoformat(timespec='seconds'),
             f'{platform.system()} {platform.release()} · Python {platform.python_version()} · {ssl.OPENSSL_VERSION}']
    trace = dict(step='会话检查',start=start,lines=lines)
    token = _trace.set(trace)
    local = False
    ok = False
    summary = '未完成测试。'
    try:
        state = accounts.status()
        if not session or state['session'] != session:
            summary = '账户会话已变化，请重新打开账户面板。'
        elif state['active']=='off':
            summary = '当前仅本机处理，请选择已授权的 ChatGPT 套餐或本机 API。'
        else:
            local = state['active']=='local'
            lines.append('审查来源 · '+('本机 API' if local else 'ChatGPT 套餐'))
            if local:
                trace['step']='本机配置'
                catalog = reviewer.models()
            else:
                trace['step']='授权检查'
                account = next((a for a in state['accounts'] if a['id']==state['active']), {})
                lines.append('登录 · '+('已登录' if account.get('signed') else '未登录')+
                             ' · 套餐授权 · '+('已授权' if account.get('plan') else '未授权'))
                catalog = list(accounts.models(session, refresh=True))
            accounts.check(session)
            model = preferred if preferred in catalog else catalog[0]
            name = model if re.fullmatch(r'gpt-[a-zA-Z0-9._-]{1,64}', model) else '服务提供的模型'
            lines.append(f'可用模型 {len(catalog)} 个 · 测试模型 {name}'+('（列表首项）' if preferred!=model else ''))
            lines.append('测试请求 · 纯文本 · 严格 JSON · 无图纸')
            if local:
                result = reviewer.call('/chat/completions',dict(model=model,reasoning_effort='low',
                    messages=[dict(role='system',content=_PROMPT),dict(role='user',content=_CONTENT)],
                    response_format=dict(type='json_schema',json_schema=dict(name='drawing_review',strict=True,schema=_SCHEMA))))
                choice = result['choices'][0]
                text = choice['message']['content'] if choice.get('finish_reason') in (None,'stop') else None
            else:
                text = accounts.respond(session, model, _PROMPT, _CONTENT, _SCHEMA)
            accounts.check(session)
            trace['step']='输出校验'
            try:
                ok = isinstance(text,str) and len(text)<1024 and json.loads(text)=={'result':'OK'}
            except ValueError:
                ok = False
            summary = '模型已返回 OK，结构化输出校验通过。' if ok else '已收到响应，但输出为空、不完整或未通过 OK 校验。'
    except Exception as exc:
        if trace['step']=='授权检查' and accounts.limited:
            summary = '套餐用量已受限。额度恢复后请刷新账户再测试。'
        elif session and session!=accounts.session and not isinstance(exc,siwc.RemoteError):
            summary = '账户会话已变化，请重新打开账户面板。'
        else:
            summary = failure(exc,trace,local)
    finally:
        _trace.reset(token)
    duration = elapsed(start)
    lines.extend([('成功' if ok else '失败')+' · '+trace['step']+f' · 总耗时 {duration} ms',summary])
    return dict(ok=ok,summary=summary,duration=duration,report='\n'.join(lines))
