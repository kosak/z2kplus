import {SearchOrigin, ZgramId} from "../shared/protocol/zephyrgram";
import assert = require("node:assert/strict");
import {test} from "node:test";
import {SavedQueriesViewModel} from "../client/viewmodels/saved_queries_viewmodel";
import {SavedQueryStore} from "../client/saved_queries/store";
import {createItem} from "../shared/protocol/saved_query";
import {drequests} from "../shared/protocol/message/drequest";
import {dresponses} from "../shared/protocol/message/dresponse";
import {Profile} from "../shared/protocol/profile";

class MemoryStorage implements Storage {
  data = new Map<string,string>();
  full = false;
  get length() { return this.data.size; }
  key(index: number) { return [...this.data.keys()][index] ?? null; }
  getItem(key: string) { return this.data.get(key) ?? null; }
  setItem(key: string, value: string) {
    if (this.full) throw Error("quota");
    this.data.set(key, value);
  }
  removeItem(key: string) { this.data.delete(key); }
  clear() { this.data.clear(); }
}

const google = new Profile("alice", "Same signature");
const password = new Profile("bob", "Same signature");
const row = createItem({name: "Alice", query: "", start: SearchOrigin.ofEnd()});
const Status = dresponses.SavedQueriesStatus;
const Update = dresponses.SavedQueriesUpdate;

function setup() {
  const storage = new MemoryStorage();
  const session = new MemoryStorage();
  const store = (id: string) => new SavedQueryStore(storage, id, session);
  const sent: drequests.SavedQueriesSync[] = [];
  const vm = new SavedQueriesViewModel(req => sent.push(req), store);
  return {vm, sent, storage, session, alice: store("alice"), bob: store("bob")};
}

const Proposal = drequests.SavedQueriesSync;

test("sync waits for subscription and uses the authenticated account's version", () => {
  const {vm, sent, alice} = setup();
  const first = new Proposal(100, false, [row]);
  alice.save(first);
  vm.attach(google.userId);
  assert.deepEqual(vm.rows, [row]);
  assert.equal(sent.length, 0);
  vm.subscribed();
  vm.subscribed();
  assert.deepEqual(sent, [first]);
  assert.equal(vm.commit([], vm.accountEpoch), false);
  vm.receive(new Update(500, Status.Update, []));
  assert.ok(vm.canEdit);
  assert.deepEqual(alice.load(), new Proposal(500, false, []));
});

test("same-tab navigation retries the pending list and preserves item IDs", () => {
  const {vm, sent, alice} = setup();
  vm.attach("alice");
  vm.subscribed();
  vm.receive(new Update(100, Status.Update, []));
  assert.ok(vm.commit([row], vm.accountEpoch));
  assert.deepEqual(alice.load(), new Proposal(100, true, [row]));
  const next = new SavedQueriesViewModel(r => sent.push(r), () => alice);
  next.attach("alice");
  next.subscribed();
  assert.deepEqual(sent[2], sent[1]);
  next.receive(new Update(101, Status.Accepted, [row]));
  assert.deepEqual(alice.load(), new Proposal(101, false, [row]));
  assert.equal(next.status, "");
});

test("broadcast does not acknowledge an edit and a stale reply warns without blocking retry", () => {
  const {vm, alice, sent} = setup();
  vm.attach("alice");
  vm.subscribed();
  vm.receive(new Update(100, Status.Update, []));
  vm.commit([row], vm.accountEpoch);
  vm.receive(new Update(200, Status.Update, []));
  assert.ok(alice.load().isEdit);
  assert.equal(vm.canEdit, false);
  vm.receive(new Update(200, Status.Rejected, []));
  assert.match(vm.status, /not applied/);
  assert.deepEqual(vm.rows, []);
  assert.ok(vm.commit([row], vm.accountEpoch));
  assert.equal(sent[2].version, 200);
  vm.receive(new Update(200, Status.Accepted, [row]));
  assert.equal(vm.status, "");
});

test("reconnect offers the last confirmed list and logout ignores delayed updates", async () => {
  const {vm, sent, bob} = setup();
  vm.attach(google.userId);
  vm.subscribed();
  vm.receive(new Update(101, Status.Update, [row]));
  vm.disconnect();
  vm.attach(google.userId);
  await Promise.resolve();
  assert.deepEqual(sent[1], new Proposal(101, false, [row]));
  const epoch = vm.accountEpoch;
  vm.signOut();
  vm.receive(new Update(102, Status.Accepted, [row]));
  assert.deepEqual(vm.rows, []);
  vm.attach(password.userId);
  vm.subscribed();
  vm.receive(new Update(0, Status.Update, []));
  vm.receive(new Update(102, Status.Accepted, [row]), epoch);
  assert.equal(vm.commit([row], epoch), false);
  assert.deepEqual(bob.load().items, []);
  assert.deepEqual(vm.rows, []);
});

test("storage failures prevent an unsaved edit being sent", () => {
  const {vm, sent, storage} = setup();
  vm.attach("alice");
  vm.subscribed();
  vm.receive(new Update(0, Status.Update, []));
  storage.full = true;
  assert.equal(vm.commit([row], vm.accountEpoch), false);
  assert.equal(sent.length, 1);
  assert.match(vm.status, /storage unavailable/);
  const blocked = new SavedQueriesViewModel(undefined, () => { throw Error("blocked"); });
  blocked.attach("alice");
  assert.equal(blocked.canEdit, false);
  assert.match(blocked.status, /storage unavailable/);
});

test("the server can reject a stale proposal even when the two lists match", () => {
  const {vm, alice} = setup();
  vm.attach("alice");
  vm.subscribed();
  vm.receive(new Update(100, Status.Update, []));
  assert.ok(vm.commit([row], vm.accountEpoch));
  vm.receive(new Update(200, Status.Rejected, [row]));
  assert.match(vm.status, /not applied/);
  assert.deepEqual(vm.rows, [row]);
  assert.equal(alice.load().isEdit, false);
  assert.ok(vm.canEdit);
});

test("rejected draft survives same-tab navigation, dismissal and logout clear it", () => {
  const {vm, storage, session} = setup();
  const open = (id: string) => new SavedQueryStore(storage, id, session);
  vm.attach("alice");
  vm.subscribed();
  vm.receive(new Update(100, Status.Update, [row]));
  const draft = {name: "Movies", query: "movies", start: SearchOrigin.ofEnd()};
  assert.ok(vm.commitSave(vm.prepareSave(draft), vm.accountEpoch));
  const next = new SavedQueriesViewModel(() => {}, open);
  next.attach("alice");
  next.subscribed();
  next.receive(new Update(200, Status.Rejected, [row]));
  assert.equal(next.rejectedDraft?.query, draft.query);
  assert.match(next.alert, /Movies/);
  next.dismissAlert();
  assert.equal(next.alert, "");
  assert.equal(next.rejectedDraft, undefined);
  next.commitSave(next.prepareSave(draft), next.accountEpoch);
  next.receive(new Update(300, Status.Rejected, []));
  next.signOut();
  assert.equal(next.alert, "");
  assert.equal(next.rejectedDraft, undefined);
});

test("rejected deletion offers no draft to resave", () => {
  const {vm} = setup();
  vm.attach("alice");
  vm.subscribed();
  vm.receive(new Update(100, Status.Update, [row]));
  vm.deleteSaved(row, vm.accountEpoch);
  vm.receive(new Update(200, Status.Rejected, [row]));
  assert.match(vm.alert, /delet/i);
  assert.equal(vm.rejectedDraft, undefined);
});
