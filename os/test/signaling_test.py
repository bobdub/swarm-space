#!/usr/bin/python3
"""Tries the signaling of personal-server-run: who gets in, what is passed on, and that nothing else is behind it."""
import base64
import http.client
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
RUN = os.path.join(HERE, '../files/usr/lib/swarmos/personal-server-run')
OFFER = {'sdp': {'type': 'offer', 'sdp': 'v=0'}, 'type': 'data', 'connectionId': 'dc_1'}


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


class Peer:
    def __init__(self, port, peer, token='one', origin=None, path='/signaling/peerjs', password=None):
        self.sock = socket.create_connection(('127.0.0.1', port), timeout=5)
        head = [f'GET {path}?key=peerjs&id={peer}&token={token} HTTP/1.1', 'Host: x', 'Upgrade: websocket', 'Connection: Upgrade',
                'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Key: ' + base64.b64encode(b'a' * 16).decode()]
        if origin:
            head.append(f'Origin: {origin}')
        if password:
            head.append(f'Authorization: Bearer {password}')
        self.sock.sendall('\r\n'.join(head + ['', '']).encode())
        self.got = b''
        while b'\r\n\r\n' not in self.got:
            self.got += self.sock.recv(4096)
        head, self.got = self.got.split(b'\r\n\r\n', 1)
        self.status = int(head.split()[1])

    def need(self, size):
        while len(self.got) < size:
            more = self.sock.recv(65536)
            if not more:
                raise EOFError
            self.got += more
        taken, self.got = self.got[:size], self.got[size:]
        return taken

    def next(self):
        """The next message, or the code it was closed with."""
        kind, size = self.need(2)
        size = int.from_bytes(self.need(2), 'big') if size == 126 else size
        said = self.need(size)
        return int.from_bytes(said[:2], 'big') if kind & 15 == 8 else json.loads(said)

    def raw(self, said, kind=1):
        head = bytes([0x80 | kind]) + (bytes([0x80 | len(said)]) if len(said) < 126 else bytes([0xFE]) + len(said).to_bytes(2, 'big') if len(said) < 65536
                                       else bytes([0xFF]) + len(said).to_bytes(8, 'big'))
        self.sock.sendall(head + bytes(4) + said)

    def say(self, **message):
        self.raw(json.dumps(message).encode())

    def close(self):
        self.sock.close()


class Signaling(unittest.TestCase):
    def start(self, *args, choice=None):
        home = tempfile.mkdtemp()
        os.makedirs(home + '/.config')
        os.makedirs(home + '/run')
        if choice:
            with open(home + '/.config/swarmos-signaling', 'w') as file:
                file.write(choice)
        port = free_port()
        args = [str(port) if each == 'PORT' else each.replace('HOME', home) for each in args]
        with open(home + '/secret', 'w') as file:
            file.write('a-good-password\n')
        server = subprocess.Popen([sys.executable, '-I', RUN, *args], env={**os.environ, 'HOME': home, 'XDG_RUNTIME_DIR': home + '/run'})
        self.addCleanup(server.wait)
        self.addCleanup(server.terminate)
        for _ in range(100):
            if server.poll() is not None:
                break
            try:
                socket.create_connection(('127.0.0.1', port)).close()
                break
            except OSError:
                time.sleep(0.05)
        self.home, self.server = home, server
        return port

    def here(self, port, peer, **more):
        """This person's own program, as Swarm Browser is one."""
        return Peer(port, peer, password=self.word(), **more)

    def word(self):
        with open(self.home + '/run/swarmos-signaling') as file:
            return file.read().split('\n')[1]

    def ask(self, port, method, path, headers=None, body=None):
        line = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
        line.request(method, path, body=body, headers=headers or {})
        answer = line.getresponse()
        return answer.status, answer.read()

    def test_introduces_peers_and_passes_on_nothing_else(self):
        port = self.start('--signal-only', 'PORT', 'local')
        with open(self.home + '/run/swarmos-signaling') as file:
            self.assertEqual(file.read(), f'{port}\n{self.word()}\n')
            self.assertEqual(os.fstat(file.fileno()).st_mode & 0o777, 0o600)
        ada, bob = self.here(port, 'peer-ada'), self.here(port, 'peer-bob')
        self.assertEqual([ada.next(), bob.next()], [{'type': 'OPEN'}] * 2)
        ada.say(type='OFFER', dst='peer-bob', src='peer-mallory', payload={**OFFER, 'file': 'x' * 100}, more='y')
        self.assertEqual(bob.next(), {'type': 'OFFER', 'dst': 'peer-bob', 'src': 'peer-ada', 'payload': OFFER})
        bob.say(type='ANSWER', dst='peer-ada', payload={'sdp': {'type': 'answer', 'sdp': 'v=0'}, 'type': 'data', 'connectionId': 'dc_1'})
        self.assertEqual(ada.next()['type'], 'ANSWER')
        # None of these is about setting up a connection.
        for wrong in ({'type': 'CHAT', 'dst': 'peer-bob', 'payload': OFFER}, {'type': 'OFFER', 'dst': 'peer-bob', 'payload': 'hello'},
                      {'type': 'OFFER', 'dst': 'peer-bob', 'payload': {**OFFER, 'metadata': 'x' * 5000}}, {'type': 'OFFER', 'dst': '../x', 'payload': OFFER},
                      {'type': 'CANDIDATE', 'dst': 'peer-bob', 'payload': {'candidate': 'x'}}, {'type': ['OFFER'], 'dst': 'peer-bob'}, ['OFFER'], 7):
            ada.raw(json.dumps(wrong).encode())
        ada.raw(b'{' * 9000)
        ada.say(type='HEARTBEAT')
        ada.say(type='CANDIDATE', dst='peer-bob', payload={'candidate': {'candidate': 'c'}, 'type': 'data', 'connectionId': 'dc_1'})
        self.assertEqual(bob.next()['type'], 'CANDIDATE')
        ada.say(type='OFFER', dst='peer-nobody', payload=OFFER)
        self.assertEqual(ada.next(), {'type': 'EXPIRE', 'src': 'peer-nobody', 'dst': 'peer-ada'})

        self.assertEqual(self.here(port, 'peer-ada', token='two').next()['type'], 'ID-TAKEN')
        again = self.here(port, 'peer-ada')
        self.assertEqual(again.next(), {'type': 'OPEN'})
        self.assertEqual(ada.next(), 1001)
        self.assertEqual(self.here(port, '-no').next()['type'], 'ERROR')
        again.close()
        for _ in range(100):
            last = self.here(port, 'peer-ada', token='three')
            if last.next() == {'type': 'OPEN'}:
                break
            time.sleep(0.05)
        else:
            self.fail('the id was never free again')

        for path in ('/health', '/chunks/' + 'a' * 64, '/mintme-bridge', '/', '/signaling'):
            self.assertEqual(self.ask(port, 'GET', path, {'Authorization': 'Bearer ' + self.word()})[0], 404, path)
        self.assertEqual(self.ask(port, 'PUT', '/chunks/' + 'a' * 64, {'Authorization': 'Bearer ' + self.word()}, b'x')[0], 404)

    def test_only_this_computer_until_everybody_is_let_in(self):
        port = self.start('--signal-only', 'PORT', 'local')
        self.assertEqual(self.here(port, 'peer-web', origin='https://evil.test').status, 403)
        # A tunnel that runs on this computer comes from it as well, and may not say whom it brings.
        for wrong in (None, 'a-guess', self.word()[:-1]):
            self.assertEqual(Peer(port, 'peer-tunnel', password=wrong).status, 403)
        self.assertEqual(self.ask(port, 'GET', '/signaling/peerjs/id')[0], 403)
        self.assertEqual(self.ask(port, 'GET', '/signaling/peerjs/id', {'Authorization': 'Bearer ' + self.word()})[0], 200)
        with open('/proc/net/tcp') as file:
            self.assertIn(f'0100007F:{port:04X}', file.read())
        port = self.start('--signal-only', 'PORT', choice='public')
        self.assertEqual(Peer(port, 'peer-web', origin='https://swarm.test').next(), {'type': 'OPEN'})

    def test_off_is_off(self):
        self.start('--signal-only', 'PORT', choice='off')
        self.assertEqual(self.server.wait(5), 0)

    def test_too_much_is_cut_off(self):
        port = self.start('--signal-only', 'PORT', 'local')
        flood = self.here(port, 'peer-flood')
        flood.next()
        with self.assertRaises((EOFError, OSError)):
            for _ in range(400):
                flood.say(type='HEARTBEAT')
            self.assertEqual(flood.next(), 1008)
            flood.need(1)
        large = self.here(port, 'peer-large')
        large.next()
        large.raw(b'x' * 70000)
        self.assertEqual(large.next(), 1009)

    def test_a_personal_server_keeps_its_pieces_apart(self):
        port = self.start('HOME/store', 'PORT', 'HOME/secret')
        self.assertEqual(Peer(port, 'peer-ada', password='a-good-password').next(), {'type': 'OPEN'})
        self.assertEqual(Peer(port, 'peer-web', origin='https://evil.test', password='a-good-password').status, 403)
        self.assertEqual(Peer(port, 'peer-tunnel').status, 403)
        self.assertEqual(self.ask(port, 'GET', '/health')[0], 401)
        self.assertEqual(self.ask(port, 'GET', '/health', {'Authorization': 'Bearer a-good-password'})[0], 200)
        with open(self.home + '/.config/swarmos-signaling', 'w') as file:
            file.write('off')
        self.assertEqual(Peer(port, 'peer-eve').status, 403)

    def test_a_yes_taken_back_ends_the_lines_there_are(self):
        port = self.start('HOME/store', 'PORT', 'HOME/secret', choice='public')

        def choose(choice):
            with open(self.home + '/.config/swarmos-signaling', 'w') as file:
                file.write(choice)
        here, web, other = Peer(port, 'peer-here', password='a-good-password'), Peer(port, 'peer-web', origin='https://swarm.test'), Peer(port, 'peer-other', origin='https://swarm.test')
        self.assertEqual([here.next(), web.next(), other.next()], [{'type': 'OPEN'}] * 3)
        web.say(type='OFFER', dst='peer-other', payload=OFFER)
        self.assertEqual(other.next()['type'], 'OFFER')
        tunnel = Peer(port, 'peer-tunnel')
        self.assertEqual(tunnel.next(), {'type': 'OPEN'})
        choose('local')
        # At once for what is said, and soon for who says nothing.
        web.say(type='OFFER', dst='peer-other', payload=OFFER)
        self.assertEqual([web.next(), other.next()], [1008, 1008])
        self.assertEqual(tunnel.next(), 1008)
        # This computer's own programs stay.
        here.say(type='OFFER', dst='peer-other', payload=OFFER)
        self.assertEqual(here.next()['type'], 'EXPIRE')
        choose('off')
        self.assertEqual(here.next(), 1008)


if __name__ == '__main__':
    unittest.main()
