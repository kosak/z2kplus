// Copyright 2026 The Z2K Plus+ Authors
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.


// Run via dev/z2k smoke. Load the same compiled protocol as the guest server.
const assert = require('node:assert/strict');
const https = require('node:https');
const load = require('node:module').createRequire(process.cwd() + '/package.json');
const WebSocket = load('ws');
const {Chunker} = load('./server/generated/shared/chunker');
const {CRequest} = load('./server/generated/shared/protocol/control/crequest');
const {CResponse} = load('./server/generated/shared/protocol/control/cresponse');
const {DRequest} = load('./server/generated/shared/protocol/message/drequest');
const {SearchOrigin, ZgramCore} = load('./server/generated/shared/protocol/zephyrgram');
const {Pair, Optional} = load('./server/generated/shared/utility');
const ca = require('node:fs').readFileSync('/etc/letsencrypt/live/localhost/cert.pem');
const marker = 'localtest' + Date.now();

function login(user, query) {
  const req = https.request('https://127.0.0.1/auth/local', {
    ca, method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}
  }, res => {
    res.resume();
    assert.equal(res.headers.location, '/static/chat.html', user + ' login failed');
    connect(user, query, res.headers['set-cookie'][0].split(';')[0]);
  });
  req.end(new URLSearchParams({username: user, password: 'z2k-local'}).toString());
}

function connect(user, query, cookie, attempt = 0) {
  const socket = new WebSocket('wss://127.0.0.1/api/', {ca, headers: {Cookie: cookie}});
  const chunker = new Chunker();
  let requestId = 1000;
  let nextResponse = 0;
  const send = message => socket.send(Chunker.wrap(JSON.stringify(message.toJson())));
  const request = d => send(CRequest.createPackagedRequest(requestId++, nextResponse, d));

  // The server may still be loading the login session when the socket opens.
  // Retry only the handshake on a fresh connection, never the post.
  const timer = setTimeout(() => {
    socket.removeAllListeners('message');
    socket.terminate();
    if (attempt >= 2) throw Error(user + ' session handshake timed out');
    connect(user, query, cookie, attempt + 1);
  }, 3000);
  socket.on('open', () => {
    const start = () => send(CRequest.createCreateSession());
    if (attempt === 0) start();
    else setTimeout(start, 100 * attempt);
  });

  socket.on('message', bytes => {
    chunker.pushBack(bytes.toString());
    let line;
    while ((line = chunker.tryUnwrapNext()) !== undefined) {
      const {tag, payload} = CResponse.tryParseJson(JSON.parse(line));
      if (tag === 'SessionSuccess') {
        clearTimeout(timer);
        request(DRequest.createSubscribe(query, SearchOrigin.ofEnd(), 20, 5));
        continue;
      }
      assert.equal(tag, 'PackagedResponse', line);
      assert.equal(payload.responseId, nextResponse++);
      const response = payload.response;
      const body = response.payload;
      switch (response.tag) {
        case 'GeneralError':
          throw Error(line);
        case 'AckSubscribe':
          assert.ok(body.valid, body.humanReadableError);
          if (user === 'alice') {
            const message = new ZgramCore('testing', marker, 'd');
            request(DRequest.createPostZgrams([Pair.create(message, Optional.create(undefined))]));
            request(DRequest.createPing(1));
          } else {
            request(DRequest.createGetMoreZgrams(false, 20));
          }
          break;
        case 'AckPing':
          socket.close();
          login('bob', 'body:' + marker);
          break;
        case 'AckMoreZgrams':
          assert.ok(body.zgrams.some(z => z.sender === 'alice' && z.zgramCore.body === marker),
            'Search did not return the posted message');
          socket.close();
          clearTimeout(deadline);
          console.log('PASS: Bob found Alice’s new message', marker);
          break;
      }
    }
  });
}

const deadline = setTimeout(() => { throw Error('Smoke test timed out'); }, 25000);
login('alice', '');
