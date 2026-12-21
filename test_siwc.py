"""Windows offline tests. No live OpenAI requests or real credentials."""
import base64
import hashlib
import io
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
import siwc
import reviewer


class TestLogin(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.path = Path(d.name) / 'mock.dpapi'
        self.app = siwc.Accounts('http://127.0.0.1:8732/auth/callback', self.path)
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        jwks = patch.object(siwc.KEYS, 'get_signing_key_from_jwt')
        jwks.start().return_value.key = self.key.public_key()
        self.addCleanup(jwks.stop)
        http = patch('siwc.request')
        self.http = http.start()
        self.addCleanup(http.stop)

    def start(self, key=None):
        p = parse_qs(urlsplit(self.app.begin(key)).query)
        self.params = {k: v[0] for k, v in p.items()}
        self.callback = 'state=' + self.params['state'] + '&code=example'
        return self.params

    def grant(self, sub='person', cid='issued', scope=siwc.SCOPES, nonce=None):
        now = int(time.time())
        claims = dict(sub=sub, aud=cid, iss=siwc.ISSUER, iat=now, exp=now+120,
                      nonce=nonce or self.params['nonce'], email='example@example.org')
        token = jwt.encode(claims, self.key, algorithm='RS256')
        self.http.return_value = dict(id_token=token, access_token='fake-access-token', token_type='Bearer',
                                      expires_in=3600, refresh_token='fake-refresh-token', scope=scope)

    def connect(self):
        self.start()
        self.grant()
        self.assertEqual(self.app.finish(self.callback+'&client_id=issued'), 'welcome')
        return self.app.status()['active']

    def test_register_and_reconnect(self):
        key = self.connect()
        self.assertEqual(self.params['client_id'], siwc.FIRST)
        form = self.http.call_args.kwargs['form']
        self.assertEqual(form['client_id'], 'issued')
        digest = hashlib.sha256(form['code_verifier'].encode()).digest()
        self.assertEqual(self.params['code_challenge'], base64.urlsafe_b64encode(digest).decode().rstrip('='))
        self.assertNotIn(b'fake-access-token', self.path.read_bytes())
        self.assertNotIn('fake-refresh-token', json.dumps(self.app.status()))
        original = self.params
        self.app = siwc.Accounts(self.app.callback, self.path)
        p = self.start(key)
        self.assertEqual(p['ext_agent_host_id'], original['ext_agent_host_id'])
        self.assertEqual(p['client_id'], 'issued')
        self.assertNotIn('agent_name_hint', p)
        self.assertNotEqual(p['nonce'], original['nonce'])
        self.grant()
        self.assertEqual(self.app.finish(self.callback), 'connected')
        with self.assertRaises(ValueError):
            self.app.finish(self.callback)
        self.start(key)
        self.grant(sub='different')
        with self.assertRaises(ValueError):
            self.app.finish(self.callback)
        self.assertEqual(self.app.status()['active'], key)

    def test_state_denial_and_identity(self):
        self.start()
        with self.assertRaises(ValueError):
            self.app.finish('state=bad&code=example&client_id=issued')
        self.assertEqual(self.app.finish(self.callback+'&error=access_denied'), 'denied')
        self.start()
        with self.assertRaises(ValueError):
            self.app.finish(self.callback)
        self.http.assert_not_called()
        self.start()
        self.grant(nonce='incorrect')
        with self.assertRaises(ValueError):
            self.app.finish(self.callback+'&client_id=issued')
        self.assertFalse(self.app.status()['accounts'])

    def test_no_scope_and_switch(self):
        key = self.connect()
        session = self.app.session
        self.start()
        self.grant(cid='second', scope='openid')
        self.assertEqual(self.app.finish(self.callback+'&client_id=second'), 'disabled')
        self.assertEqual(len(self.app.status()['accounts']), 2)
        with self.assertRaises(ValueError):
            self.app.token(self.app.session)
        self.app.select(key)
        with self.assertRaises(ValueError):
            self.app.token(session)
        self.assertEqual(self.app.token(self.app.session), 'fake-access-token')

    def test_refresh_and_logout(self):
        key = self.connect()
        a = self.app.data['accounts'][key]
        a['expires'] = 0
        self.http.return_value = dict(access_token='renewed', refresh_token='rotated', expires_in=3600,
                                      token_type='Bearer')
        self.assertEqual(self.app.token(self.app.session), 'renewed')
        self.assertNotIn('scope', self.http.call_args.kwargs['form'])
        self.http.side_effect = [dict(revocation_endpoint=siwc.ISSUER+'/revoke'), True]
        self.assertTrue(self.app.sign_out(key))
        self.assertEqual(self.http.call_args.kwargs['form']['token'], 'rotated')
        self.assertNotIn('access_token', a)
        self.assertNotIn('id_token_hint', self.start(key))

    def test_review_and_limit(self):
        self.connect()
        self.http.side_effect = [dict(models=[dict(slug='hidden', visibility='hide'),
                                              dict(slug='demo', visibility='list', display_name='Demo')]),
                                 '{"summary":"ok","status":"clean","spots":[]}',
                                 siwc.RemoteError(429, 'subscription_sharing_usage_limit_exceeded')]
        png = base64.b64encode(b'\x89PNG\r\n\x1a\n'+bytes(24)).decode()
        body = dict(model='demo', rows=[dict(id='S1')], images=['data:image/png;base64,'+png])
        self.assertEqual(reviewer.review(body,self.app,self.app.session)['status'], 'clean')
        self.assertEqual(self.app.catalog, {'demo':'Demo'})
        req = self.http.call_args.kwargs['body']
        self.assertTrue(req['stream'])
        self.assertFalse(req['store'])
        self.assertEqual(req['input'][0]['content'][1]['type'], 'input_image')
        body['refresh'] = True
        with self.assertRaises(siwc.RemoteError):
            reviewer.review(body,self.app,self.app.session)
        with self.assertRaises(ValueError):
            self.app.token(self.app.session)

    def test_batch_rules_and_mapping(self):
        prompt, actions = reviewer.instructions([dict(id='A1'), dict(id='P2')])
        self.assertIn('fillet', prompt)
        self.assertNotIn('selected', prompt)
        self.assertNotIn('bind', actions)
        self.assertIn('inspect', actions)
        _, actions = reviewer.instructions([dict(id='A1', final=True)])
        self.assertNotIn('inspect', actions)
        ids = ['B'+str(i) for i in range(1, 17)]
        rows = [dict(id=i, candidates=[dict(id='C1~V1')]) for i in ids]
        png = base64.b64encode(b'\x89PNG\r\n\x1a\n'+bytes(24)).decode()
        body = dict(model='demo', rows=rows, images=['data:image/png;base64,'+png]*4)
        output = dict(summary='ok', items=[dict(id=i,action='bind',value='C1~V1',reason='')
                                           for i in reversed(ids)])
        output['items'][0]['value']='C1~V2'
        with patch.object(reviewer, 'models', return_value=['demo']), patch.object(reviewer, 'call') as api:
            api.return_value = dict(choices=[dict(message=dict(content=json.dumps(output)))])
            got = reviewer.review_once(body, None, '')
            self.assertEqual([a['id'] for a in got['items']], ids)
            self.assertEqual(got['items'][-1]['action'], 'check')
            self.assertEqual(got['items'][0]['action'], 'bind')
            self.assertNotIn('fillet',api.call_args.args[1]['messages'][0]['content'])
            with self.assertRaises(ValueError):
                reviewer.review_once(dict(body,rows=rows+[dict(id='B17')]), None, '')
            api.assert_called_once()

    def test_stream(self):
        response = dict(status='completed',output=[dict(type='message',content=[dict(type='output_text',text='ok')])])
        stream = 'data: '+json.dumps(dict(type='response.completed',response=response))+'\n\n'
        self.assertEqual(siwc.stream_text(io.BytesIO(stream.encode())), 'ok')
        with self.assertRaises(ValueError):
            siwc.stream_text(io.BytesIO(b'data: [DONE]\n'))


if __name__ == '__main__':
    unittest.main()
