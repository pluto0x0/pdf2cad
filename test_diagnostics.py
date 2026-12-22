"""Offline production-path diagnostics, including incomplete streams and redaction."""
import io
import json
import socket
import ssl
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError

from diagnostics import diagnose, _trace
import reviewer
import siwc


class Reply(io.BytesIO):
    def __init__(self, body):
        super().__init__(body if isinstance(body,bytes) else json.dumps(body).encode())
        self.status = 200
        self.headers = {'x-request-id':'req_abcdef123456', 'Content-Type':'application/json',
                        'Authorization':'Bearer SECRET'}


def catalog():
    return Reply(dict(models=[dict(visibility='list',slug='gpt-6.2-sol',display_name='SECRET')]))


def complete(text):
    message = dict(type='message',content=[dict(type='output_text',text=text)])
    event = dict(type='response.completed',response=dict(status='completed',output=[message]))
    return Reply(('data: '+json.dumps(event)+'\n').encode())


class TestDiagnostics(unittest.TestCase):
    def setUp(self):
        self.app = siwc.Accounts('http://127.0.0.1:8732/auth/callback')
        self.entry = dict(label='SECRET@example.net',scopes=[siwc.PLAN],expires=time.time()+3600,
                          access_token='SECRET',refresh_token='SECRET',client_id='SECRET')
        self.app.data = dict(active='test',accounts={'test':self.entry})
        self.app.cache_until = time.monotonic()+600
        self.app.catalog = {'cached':'cached'}
        self.open = self.enterContext(patch.object(siwc.opener,'open'))
        self.enterContext(patch.object(self.app,'save'))

    def check(self, ok=False, session=None):
        r = diagnose(self.app,session or self.app.session,'gpt-6.2-sol')
        self.assertEqual(r['ok'],ok,r)
        self.assertIsNone(_trace.get())
        self.assertNotIn('SECRET',str(r))
        self.assertNotIn(self.app.session,str(r))
        return r['report']

    def test_real_request_shape_and_no_cache(self):
        self.open.side_effect = [catalog(),complete('{"result":"OK"}')]
        report = self.check(True)
        self.assertIn('req_abcdef123456',report)
        self.assertIn('response.completed',report)
        first, second = [call.args[0] for call in self.open.call_args_list]
        self.assertEqual(first.full_url,siwc.RESOURCE+'/models')
        self.assertEqual(second.full_url,siwc.RESOURCE+'/responses')
        body=json.loads(second.data)
        self.assertEqual(body['model'],'gpt-6.2-sol')
        self.assertFalse(body['store'])
        self.assertTrue(body['stream'])
        self.assertEqual([c['type'] for c in body['input'][0]['content']],['input_text'])

    def test_no_partial_or_unverified_output(self):
        for response in [Reply(b'data: [DONE]\n'), complete(''), complete('SECRET'),
                         complete('{"result":"NO"}'),complete('{"result":"OK","extra":true}'),
                         Reply(b'data: {"type":"response.failed","code":"SECRET"}\n')]:
            self.open.side_effect = [catalog(),response]
            self.check()

    def test_http_and_auth(self):
        self.open.side_effect = HTTPError('https://SECRET',401,'SECRET',{'x-request-id':'SECRET@example.net'},
                                          io.BytesIO(b'{"error":{"code":"SECRET"}}'))
        self.assertIn('401',self.check())
        self.entry['expires']=0
        self.open.side_effect = HTTPError('https://SECRET',400,'SECRET',{},
                                          io.BytesIO(b'{"error":"invalid_grant"}'))
        report=self.check()
        self.assertIn('刷新授权',report)
        self.assertIn('invalid_grant',report)

    def test_limits(self):
        self.open.side_effect=[catalog(),HTTPError('https://SECRET',429,'SECRET',{'retry-after':'30'},
            io.BytesIO(b'{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}'))]
        report=self.check()
        self.assertIn('429',report)
        self.assertIn('30 s',report)
        self.assertIn('用量',self.check())

    def test_transport(self):
        for err, text in [(socket.gaierror(-2,'SECRET'),'DNS'),
                          (ssl.SSLCertVerificationError(1,'SECRET'),'证书验证失败'),
                          (TimeoutError('SECRET'),'网络超时'),(ConnectionRefusedError('SECRET'),'连接被拒绝'),
                          (ConnectionResetError('SECRET'),'连接中断')]:
            self.open.side_effect = URLError(err)
            self.assertIn(text,self.check())

    def test_off_or_stale(self):
        self.check(session='old')
        self.app.data['active']='off'
        self.check()
        self.open.assert_not_called()

    def test_local(self):
        self.app.data['active']='local'
        with patch('reviewer.Path.read_text',return_value='{"key":"SECRET"}'), patch.object(reviewer.client,'open') as api:
            api.side_effect=[Reply(dict(data=[dict(id='gpt-6-sol')])),
                             Reply(dict(choices=[dict(message=dict(content='{"result":"OK"}'),finish_reason='stop')]))]
            report=self.check(True)
            self.assertIn('/chat/completions',report)
            self.assertIn('gpt-6-sol',report)
            self.assertNotIn('/responses',report)
            api.side_effect=URLError(ConnectionRefusedError('SECRET'))
            self.assertIn('8317',self.check())
        self.open.assert_not_called()
