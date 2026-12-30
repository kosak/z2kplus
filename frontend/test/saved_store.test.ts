import {SearchOrigin} from "../shared/protocol/zephyrgram";
import assert = require("node:assert/strict");
import {test} from "node:test";
import {SavedQueryStore} from "../client/saved_queries/store";
import {drequests} from "../shared/protocol/message/drequest";
import {createItem} from "../shared/protocol/saved_query";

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
const item = createItem({name: "A", query: "", start: SearchOrigin.ofEnd()});
const Proposal = drequests.SavedQueriesSync;

test("one timestamped list per account, including a confirmed empty deletion", () => {
  const storage = new MemoryStorage();
  const alice = new SavedQueryStore(storage, "alice");
  const bob = new SavedQueryStore(storage, "alice.other");
  alice.save(new Proposal(100, false, [item]));
  bob.save(new Proposal(101, false, [item]));
  alice.confirm(new Proposal(200, false, []));
  alice.confirm(new Proposal(100, false, [item]));
  assert.deepEqual(alice.load(), new Proposal(200, false, []));
  assert.deepEqual(bob.load(), new Proposal(101, false, [item]));
  assert.equal(storage.length, 2);
});

test("a delayed reply cannot erase a different tab's pending edit", () => {
  const store = new SavedQueryStore(new MemoryStorage(), "alice");
  const edit = new Proposal(100, true, [item]);
  store.save(edit);
  store.confirm(new Proposal(200, false, []), new Proposal(100, true, []));
  assert.deepEqual(store.load(), edit);
});

test("import the pre-release confirmed list with its bookmark UUIDs", () => {
  const storage = new MemoryStorage();
  const id = crypto.randomUUID();
  storage.setItem("z2k.saved.v1.alice:confirmed:" + id, JSON.stringify([id, [], [
    [item.id, item.name, "", ["Begin"]]]]));
  const stored = new SavedQueryStore(storage, "alice").load();
  assert.equal(stored.items[0].id, item.id);
  assert.deepEqual(stored.items[0].start.toJson(), [["zg", [0]]]);
  assert.deepEqual(new SavedQueryStore(storage, "bob").load().items, []);
});

test("alphabetizing a pending list on reload still allows acknowledgment", () => {
  const store = new SavedQueryStore(new MemoryStorage(), "alice");
  const second = createItem({name: "Z", query: "", start: SearchOrigin.ofEnd()});
  store.save(new Proposal(100, true, [second, item]));
  const pending = store.load();
  store.confirm(new Proposal(101, false, [item, second]), pending);
  assert.deepEqual(store.load(), new Proposal(101, false, [item, second]));
});
