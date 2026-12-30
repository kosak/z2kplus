import assert = require("node:assert/strict");
import {test} from "node:test";
import {TabLauncher} from "../client/saved_queries/tab_launcher";
import {createItem} from "../shared/protocol/saved_query";
import {SearchOrigin} from "../shared/protocol/zephyrgram";

const rows = ["Movies", "Music", "Politics", "Sports"].map(name =>
  createItem({name, query: name.toLowerCase(), start: SearchOrigin.ofEnd()}));

function tab() {
  const data = new Map<string, string>();
  const sessionStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); }
  };
  return {sessionStorage, load: () => new TabLauncher(sessionStorage)};
}

test("the prompt moves through new tabs with three, two, one, then no queries left", () => {
  let launcher = tab().load();
  for (let i = 0; i < rows.length; ++i) {
    const child = tab();
    const calls: string[] = [];
    launcher.launch("alice", rows, i === 0 ? "all" : "next", row => {
      calls.push(row.name);
      return row.id === rows[i].id ? child : null;
    });
    assert.deepEqual(calls, (i === 0 ? rows : [rows[i]]).map(row => row.name));
    assert.deepEqual(launcher.remaining("alice", rows), []);
    launcher = child.load();
    assert.deepEqual(launcher.remaining("alice", rows), rows.slice(i + 1));
    assert.deepEqual(launcher.remaining("bob", rows), []);
    assert.deepEqual(child.load().remaining("alice", rows), []);
  }
});

test("only the last successful tab receives pending IDs and retry skips opened or removed rows", () => {
  const first = tab(), last = tab();
  tab().load().launch("alice", rows, "all", row => {
    if (row === rows[0]) return first;
    if (row === rows[1]) throw Error("blocked");
    return row === rows[2] ? last : null;
  });
  assert.deepEqual(first.load().remaining("alice", rows), []);
  const launcher = last.load();
  assert.deepEqual(launcher.remaining("alice", rows), [rows[1], rows[3]]);
  const calls: string[] = [];
  launcher.launch("alice", rows.slice(0, 3), "retry", row => { calls.push(row.name); return tab(); });
  launcher.launch("alice", rows, "retry", row => { calls.push(row.name); return tab(); });
  assert.deepEqual(calls, ["Music"]);
});

test("blocked clicks and unavailable child storage preserve only unopened queries", () => {
  const launcher = tab().load();
  launcher.launch("alice", rows, "all", () => null);
  launcher.launch("alice", rows, "next", () => null);
  assert.deepEqual(launcher.remaining("alice", rows), rows);
  assert.match(launcher.error, /pop-up/);
  launcher.launch("alice", rows, "next", () => ({
    sessionStorage: {setItem() { throw Error("storage blocked"); }}
  }));
  assert.deepEqual(launcher.remaining("alice", rows), rows.slice(1));
  launcher.dismiss();
  assert.deepEqual(launcher.remaining("alice", rows), []);
});

test("permitted pop-ups open everything without a prompt", () => {
  const launcher = tab().load();
  const tabs = rows.map(tab);
  launcher.launch("alice", rows, "all", row => tabs[rows.indexOf(row)]);
  for (const child of tabs) assert.deepEqual(child.load().remaining("alice", rows), []);
  assert.deepEqual(launcher.remaining("alice", rows), []);
});
