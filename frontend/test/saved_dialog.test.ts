import {dresponses} from "../shared/protocol/message/dresponse";
import {SearchOrigin, ZgramId} from "../shared/protocol/zephyrgram";
import {test} from "node:test";
import assert = require("node:assert/strict");
import {SavedDialog, savedQueriesDialogComponent} from "../client/components/saved_queries_dialog_component";
import {SavedQueriesViewModel} from "../client/viewmodels/saved_queries_viewmodel";
import {InitialQuery} from "../client/InitialQuery";
import {createItem} from "../shared/protocol/saved_query";

function fixture() {
  const saved = new SavedQueriesViewModel();
  Object.defineProperty(saved, "canEdit", {value: true});
  saved.commit = rows => { saved.rows = rows; return true; };
  const calls: string[] = [];
  const owner = {
    tabName: "running", savedQueriesViewModel: saved,
    currentQuery: InitialQuery.ofDefault(SearchOrigin.ofEnd()),
    performSyntaxCheck() {}, renameTab(name: string) { this.tabName = name; },
    namedQueryUrl(q: InitialQuery, name: string) { return q.toUrl("https://example.org/") + "#" + name; },
    openCurrentQuery(q: InitialQuery, name: string) { calls.push("current " + this.namedQueryUrl(q, name)); },
    openNewQuery(q: InitialQuery, name: string) {
      calls.push(this.namedQueryUrl(q, name));
      if (name === "C") throw Error();
      return name === "A" ? {} : null;
    }
  };
  const rows = ["A","B","C"].map(name => createItem({name, query: "", start: SearchOrigin.ofZgramId(new ZgramId(42))}));
  saved.rows = rows;
  return {dialog: new SavedDialog(owner), saved, rows, calls, owner};
}

test("editing, cancelling and replacing preserve identity and leave running tabs alone", () => {
  const {dialog, saved, rows: [a,b,c], calls, owner} = fixture();
  dialog.edit(a);
  dialog.editor!.tabName = "D";
  dialog.cancel();
  assert.deepEqual(saved.rows, [a,b,c]);
  dialog.edit(a);
  dialog.editor!.tabName = "D";
  dialog.save();
  const d = {...a, name: "D"};
  assert.deepEqual(saved.rows, [b,c,d]);
  dialog.edit(d);
  dialog.editor!.tabName = "B";
  dialog.save();
  assert.ok(dialog.replacement);
  assert.equal(saved.rows.length, 3);
  dialog.replace();
  assert.deepEqual(saved.rows, [c,b]);
  dialog.remove(c);
  dialog.cancel();
  assert.deepEqual(saved.rows, [c,b]);
  dialog.remove(c);
  dialog.confirmDelete();
  assert.deepEqual(saved.rows, [b]);
  assert.deepEqual(calls, []);
  assert.equal(owner.tabName, "running");
});

test("stale drafts, deletes and account switches cannot overwrite a row", () => {
  const {dialog, saved, rows: [a]} = fixture();
  dialog.edit(a);
  dialog.editor!.tabName = "new";
  const changed = {...a, name: "updated"};
  saved.rows = [changed];
  dialog.save();
  assert.deepEqual(saved.rows, [changed]);
  dialog.cancel();
  dialog.remove(changed);
  saved.rows = [a];
  dialog.confirmDelete();
  assert.deepEqual(saved.rows, [a]);
  dialog.cancel();
  dialog.remove(a);
  saved.accountEpoch++;
  dialog.confirmDelete();
  assert.deepEqual(saved.rows, [a]);
});

test("Open All retries only blocked and throwing launches with named saved origins", () => {
  const {dialog, rows: [a,b,c], saved, calls, owner} = fixture();
  assert.deepEqual(dialog.openAll(), [b,c]);
  assert.deepEqual(calls, [a,b,c].map(row => dialog.url(row)));
  calls.length = 0;
  dialog.launch(a, true);
  dialog.launch(a, false);
  const expected = owner.namedQueryUrl(InitialQuery.ofGeneralQuery("", SearchOrigin.ofZgramId(new ZgramId(42))), "A");
  assert.deepEqual(calls, ["current " + expected, expected]);
  saved.rows = [];
  assert.equal(dialog.canOpenAll, false);
  assert.deepEqual(dialog.openAll(), []);
});

test("queued syntax checks cannot send a previous account's draft", () => {
  const {dialog, saved, owner, rows: [a]} = fixture();
  let sent = 0;
  owner.performSyntaxCheck = () => { ++sent; };
  dialog.edit(a);
  assert.equal(sent, 1);
  saved.accountEpoch++;
  const editor = dialog.editor!;
  const now = Date.now();
  const original = Date.now;
  try {
    Date.now = () => now + 60000;
    editor.onQueryChanged("old private query");
  } finally {
    Date.now = original;
  }
  assert.equal(sent, 1);
});

test("This Tab dismisses the dialog and renames an identical running search without navigating", () => {
  const {dialog, owner, rows: [a,b], calls} = fixture();
  owner.tabName = a.name;
  owner.currentQuery = InitialQuery.ofGeneralQuery(a.query, a.start);
  dialog.launch(b, true);
  assert.equal(owner.tabName, b.name);
  assert.deepEqual(calls, []);
  assert.match(savedQueriesDialogComponent.template, /<button[^>]*data-bs-dismiss="modal"[^>]*>This Tab<\/button>/);
  dialog.launch({...a, start: SearchOrigin.ofEnd()}, true);
  assert.equal(calls.length, 1);
});

test("review adds Movies to the latest list without navigating", () => {
  const {dialog, saved, calls} = fixture();
  const music = createItem({name: "Music", query: "", start: SearchOrigin.ofEnd()});
  const movies = createItem({name: "Movies", query: "", start: SearchOrigin.ofTimestamp(1730622617)});
  saved.rows = [music];
  dialog.review(movies);
  assert.equal(dialog.editor!.tabName, "Movies");
  dialog.save();
  assert.deepEqual(saved.rows.map(row => row.name), ["Music", "Movies"]);
  assert.deepEqual(saved.rows[1].start, movies.start);
  assert.deepEqual(calls, []);
});

for (const rename of [false, true]) {
  test("review Politics can " + (rename ? "cancel replacement and save as Elections" : "replace the latest UUID"), () => {
    const {dialog, saved, calls} = fixture();
    const politics = createItem({name: "Politics", query: "politics or government", start: SearchOrigin.ofEnd()});
    saved.rows = [politics];
    dialog.review({...politics, query: "politics or elections"});
    const editor = dialog.editor!;
    editor.onAckSyntaxCheck(new dresponses.AckSyntaxCheck(editor.query, true, ""));
    dialog.save();
    assert.deepEqual(dialog.replacement!.destination, politics);
    assert.equal(dialog.replacement!.proposed.query, "politics or elections");
    assert.deepEqual(saved.rows, [politics]);
    if (rename) {
      dialog.replacement = undefined;
      assert.equal(editor.query, "politics or elections");
      editor.tabName = "Elections";
      dialog.save();
      assert.deepEqual(saved.rows[0], politics);
      assert.notEqual(saved.rows[1].id, politics.id);
      assert.equal(saved.rows[1].name, "Elections");
    } else {
      dialog.replace();
      assert.deepEqual(saved.rows, [{...politics, query: "politics or elections"}]);
    }
    assert.deepEqual(calls, []);
  });
}
