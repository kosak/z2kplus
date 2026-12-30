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

const assert = require('node:assert/strict');

function checkBob(deliveries) {
  assert.equal(deliveries.length, 0, "Bob received a saved query update");
}

assert.throws(() => checkBob([{tag: 'SavedQueriesUpdate'}]), /Bob received/);

// Run from the guest frontend directory after a clean service restart.
const {randomUUID} = require('node:crypto');
const {once} = require('node:events');
const fs = require('node:fs');
const https = require('node:https');
const load = require('node:module').createRequire(process.cwd() + '/package.json');
const WebSocket = load('ws');
const {Chunker} = load('./server/generated/shared/chunker');
const {CRequest} = load('./server/generated/shared/protocol/control/crequest');
const {CResponse} = load('./server/generated/shared/protocol/control/cresponse');
const {DRequest} = load('./server/generated/shared/protocol/message/drequest');
const {SearchOrigin} = load('./server/generated/shared/protocol/zephyrgram');
const ca = fs.readFileSync('/etc/letsencrypt/live/localhost/cert.pem');
const marker = 'saved-only-' + randomUUID();

async function connect(user) {
  const req = https.request('https://127.0.0.1/auth/local', {
    ca, method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}
  });
  req.end(new URLSearchParams({username: user, password: 'z2k-local'}).toString());
  const [res] = await once(req, 'response');
  res.resume();
  assert.equal(res.headers.location, '/static/chat.html', user + ' login failed');
  const cookie = res.headers['set-cookie'][0].split(';')[0];
  const socket = new WebSocket('wss://127.0.0.1/api/', {ca, headers: {Cookie: cookie}});
  const chunker = new Chunker();
  let requestId = 1000;
  let nextResponse = 0;
  const send = message => socket.send(Chunker.wrap(JSON.stringify(message.toJson())));
  const request = d => send(CRequest.createPackagedRequest(requestId++, nextResponse, d));
  const deliveries = [];

  socket.on('message', bytes => {
    chunker.pushBack(bytes.toString());
    let line;
    while ((line = chunker.tryUnwrapNext()) !== undefined) {
      const {tag, payload} = CResponse.tryParseJson(JSON.parse(line));
      if (tag === 'SessionSuccess') {
        request(DRequest.createSubscribe('', SearchOrigin.ofEnd(), 20, 5));
        continue;
      }
      assert.equal(tag, 'PackagedResponse');
      assert.equal(payload.responseId, nextResponse++);
      const response = payload.response;
      assert.notEqual(response.tag, 'GeneralError');
      if (response.tag === 'SavedQueriesUpdate') deliveries.push(response);
      socket.emit(response.tag, response.payload);
    }
  });
  await once(socket, 'open');
  // Allow the bridge to finish loading the login session.
  await new Promise(resolve => setTimeout(resolve, 100));
  send(CRequest.createCreateSession());
  const [ack] = await once(socket, 'AckSubscribe');
  assert.ok(ack.valid, ack.humanReadableError);
  return {socket, request, deliveries};
}

async function sync(sender, recipients, version, edit, items, expected, senderStatus = "Update") {
  const replies = recipients.map(peer => once(peer.socket, 'SavedQueriesUpdate'));
  sender.request(DRequest.createSavedQueriesSync(version, edit, items));
  const updates = await Promise.all(replies);
  for (const [index, [reply]] of updates.entries()) {
    assert.equal(reply.status, recipients[index] === sender ? senderStatus : "Update");
    assert.equal(reply.version, updates[0][0].version);
    assert.deepEqual(reply.items, expected);
  }
  return updates[0][0].version;
}

function checkFiles() {
  const files = [];
  for (const dir of ['../data/logged', '../data/unlogged']) {
    const entries = fs.readdirSync(dir, {recursive: true, withFileTypes: true})
        .filter(entry => entry.isFile());
    assert.ok(entries.length, 'No archive files in ' + dir);
    for (const entry of entries) files.push(entry.parentPath + '/' + entry.name);
  }
  for (const file of files) {
    const bytes = fs.readFileSync(file);
    assert.ok(!bytes.includes(marker), 'Saved marker found in ' + file);
    console.log('Checked', file, bytes.length, 'bytes');
  }
}

async function main() {
  const alice = await connect('alice');
  const other = await connect('alice');
  const bob = await connect('bob');
  const both = [alice, other];
  assert.equal(await sync(alice, both, 0, false, [], []), 0);
  const item = {id: randomUUID(), name: marker, query: 'body:' + marker, start: SearchOrigin.ofEnd()};
  const created = await sync(alice, both, 0, true, [item], [item], "Accepted");
  assert.ok(created > 0 && created <= Math.floor(Date.now() / 1000));
  const deleted = await sync(other, both, created, true, [], [], "Accepted");
  assert.equal(await sync(alice, [alice], 0, true, [item], [], "Rejected"), deleted);
  for (const peer of both) peer.socket.close();

  const fresh = await connect('alice');
  assert.equal(await sync(fresh, [fresh], 0, false, [], []), deleted);
  fresh.socket.close();
  bob.request(DRequest.createPing(1));
  const [ack] = await once(bob.socket, 'AckPing');
  assert.equal(ack.cookie, 1);
  checkBob(bob.deliveries);
  bob.socket.close();
  checkFiles();
  console.log('PASS: saved query sync, isolation and archive checks', marker);
}

const deadline = setTimeout(() => { throw Error('Saved query smoke test timed out'); }, 25000);
main().then(() => clearTimeout(deadline));
