import {SearchOrigin, ZgramId} from "../shared/protocol/zephyrgram";
import {test} from "node:test";
import assert = require("node:assert/strict");
import {QueryViewModel, StartAt} from "../client/viewmodels/query_viewmodel";
import {queryDialogComponent} from "../client/components/query_dialog_component";
import {SavedQueriesViewModel} from "../client/viewmodels/saved_queries_viewmodel";
import {InitialQuery} from "../client/InitialQuery";
import {createItem, SavedQuery} from "../shared/protocol/saved_query";
import {dresponses} from "../shared/protocol/message/dresponse";

function fixture() {
  const events: string[] = [];
  const saved = new SavedQueriesViewModel();
  Object.defineProperty(saved, "canEdit", {value: true});
  let items: SavedQuery[] = [];
  saved.commit = rows => { events.push("persist"); items = rows; return true; };
  const vm = new QueryViewModel({
    tabName: "original", savedQueriesViewModel: saved,
    performSyntaxCheck() {}, renameTab() { events.push("rename"); },
    openCurrentQuery() { events.push("navigate"); }, openNewQuery() { events.push("new"); }
  });
  vm.resetToIq(InitialQuery.ofDefault(SearchOrigin.ofEnd()));
  return {vm, saved, events, items: () => items};
}

test("opening initializes before animation, shown focuses without losing input, Clear resets save", () => {
  const {vm} = fixture();
  const modal = new EventTarget();
  let focused = false;
  const fields = {focus() { focused = true; }};
  queryDialogComponent.mounted.call({self: vm, $refs: {modal, fields}});
  vm.saveQuery = true;
  modal.dispatchEvent(new Event("show.bs.modal"));
  assert.equal(vm.saveQuery, false);
  vm.tabName = "typed";
  vm.saveQuery = true;
  modal.dispatchEvent(new Event("shown.bs.modal"));
  assert.ok(focused);
  assert.equal(vm.tabName, "typed");
  assert.ok(vm.saveQuery);
  vm.reset();
  assert.ok(!vm.saveQuery);
});

test("blank name, invalid syntax and malformed ID prevent save, unnamed ordinary run succeeds", () => {
  const {vm, events} = fixture();
  vm.onShow();
  vm.saveQuery = true;
  vm.tabName = " ";
  assert.ok(!vm.performQuery("new"));
  vm.tabName = "A";
  vm.query = "(";
  vm.onAckSyntaxCheck(new dresponses.AckSyntaxCheck("(", false, "bad"));
  assert.ok(!vm.performQuery("new"));
  vm.reset();
  vm.saveQuery = true;
  vm.tabName = "A";
  vm.startAt = StartAt.ZgramId;
  vm.specifiedZgramId = "2x";
  assert.ok(!vm.performQuery("new"));
  vm.reset();
  vm.performQuery("new");
  assert.deepEqual(events, ["new"]);
});

test("empty expression journals before navigating, unchanged definition only renames", () => {
  const {vm, saved, events, items} = fixture();
  vm.onShow();
  vm.saveQuery = true;
  vm.tabName = " A ";
  vm.startAt = StartAt.Begin;
  assert.ok(vm.performQuery("current"));
  assert.ok(events.includes("persist") && events.includes("navigate"));
  assert.ok(events.indexOf("persist") < events.indexOf("navigate"));
  assert.equal(items()[0].name, "A");
  assert.deepEqual(items()[0].start, SearchOrigin.ofZgramId(new ZgramId(0)));
  vm.resetToSaved(items()[0]);
  assert.equal(vm.startAt, StartAt.ZgramId);
  assert.equal(vm.specifiedZgramId, "0");
  vm.saveQuery = true;
  vm.startAt = StartAt.End;
  saved.rows = [{...items()[0], start: SearchOrigin.ofEnd()}];
  vm.performQuery("current");
  assert.deepEqual(events, ["persist", "navigate", "rename"]);
});

test("Cancel retains draft, stale Replace stops, fresh Replace preserves destination ID", () => {
  const {vm, saved, events, items} = fixture();
  vm.onShow();
  vm.saveQuery = true;
  vm.tabName = "typed";
  vm.query = "sender:alice";
  vm.onAckSyntaxCheck(new dresponses.AckSyntaxCheck(vm.query, true, ""));
  const old = createItem({name: vm.tabName, query: "old", start: SearchOrigin.ofEnd()});
  saved.rows = [old];
  assert.ok(!vm.performQuery("new"));
  assert.ok(vm.confirmation);
  vm.cancelReplace();
  assert.equal(vm.tabName, "typed");
  assert.equal(vm.query, "sender:alice");
  assert.deepEqual(events, []);
  vm.performQuery("new");
  saved.rows = [{...old, query: "changed"}];
  assert.ok(!vm.replaceAndRun());
  assert.deepEqual(events, []);
  vm.performQuery("new");
  assert.ok(vm.replaceAndRun());
  assert.deepEqual(events, ["persist", "new"]);
  assert.deepEqual(items(), [{...old, query: "sender:alice"}]);
});

test("rename collision removes source atomically, even with equivalent definitions", () => {
  const {saved, items} = fixture();
  const a = createItem({name: "A", query: "", start: SearchOrigin.ofEnd()});
  const b = {...a, name: "B", id: crypto.randomUUID()};
  saved.rows = [a, b];
  const plan = saved.prepareSave(b, a.id);
  assert.equal(plan.kind, "confirm");
  assert.ok(saved.commitSave(plan, saved.accountEpoch, true));
  assert.deepEqual(items(), [b]);
});

test("storage failure blocks navigation until unchecked", () => {
  const {vm, saved, events} = fixture();
  vm.onShow();
  saved.commit = () => false;
  vm.saveQuery = true;
  assert.ok(!vm.performQuery("new"));
  vm.saveQuery = false;
  vm.performQuery("new");
  assert.deepEqual(events, ["new"]);
});

test("saved and running queries restore the same origin, including repeated local times", () => {
  const {vm} = fixture();
  for (const start of [SearchOrigin.ofZgramId(new ZgramId(0)), SearchOrigin.ofEnd(),
      SearchOrigin.ofTimestamp(1730622617), SearchOrigin.ofTimestamp(1730626217)]) {
    vm.resetToSaved({name: "A", query: "", start});
    vm.tabName = "B";
    assert.deepEqual(vm.toDraft()?.start, start);
    vm.resetToIq(InitialQuery.ofDefault(start));
    vm.tabName = "B";
    assert.deepEqual(vm.toDraft()?.start, start);
  }
});
