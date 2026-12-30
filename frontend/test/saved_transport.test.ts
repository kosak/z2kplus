import assert = require("node:assert/strict");
import {test} from "node:test";
import {SessionManager, State} from "../client/session_manager";
import {cresponses} from "../shared/protocol/control/cresponse";
import {DRequest} from "../shared/protocol/message/drequest";
import {Profile} from "../shared/protocol/profile";

class Socket {
  sent: string[] = [];
  closed = false;
  send(data: string) { this.sent.push(data); }
  close() { this.closed = true; }
}

function attach(manager: SessionManager, userId: string) {
  manager.visitSessionSuccess(new cresponses.SessionSuccess("session", 1000, new Profile(userId, "Same")));
}

for (const scenario of ["same account", "changed account", "logout during attachment"]) {
  test("SessionManager replay after " + scenario, t => {
    const sockets: Socket[] = [];
    const original = globalThis.WebSocket;
    Object.assign(globalThis, {
      window: {location: {host: "example.invalid"}},
      WebSocket: class extends Socket {
        constructor() { super(); sockets.push(this); }
      }
    });
    t.after(() => {
      Object.assign(globalThis, {WebSocket: original});
      Reflect.deleteProperty(globalThis, "window");
    });
    const manager = new SessionManager();
    let attachments = 0;
    manager.start(state => {
      if (state === State.AttachedToSession && ++attachments === 2 && scenario === "logout during attachment") {
        manager.stop();
      }
    }, () => assert.fail());
    attach(manager, "alice");
    manager.sendDRequest(DRequest.createSavedQueriesSync(0, false, []));
    assert.equal(sockets[0].sent.length, 1);
    manager.reconnect();
    attach(manager, scenario === "changed account" ? "bob" : "alice");
    if (scenario === "same account") {
      assert.deepEqual(sockets[1].sent, sockets[0].sent);
      return;
    }
    assert.deepEqual(sockets[1].sent, []);
    assert.ok(sockets[1].closed);
    manager.reconnect();
    attach(manager, "alice");
    assert.equal(sockets.length, 2);
    assert.equal(manager.numPendingRequests, 0);
  });
}
