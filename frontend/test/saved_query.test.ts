import assert = require("node:assert/strict");
import {test} from "node:test";
import {createItem, decodeCollection, decodeItem, encodeItem, normalizeName, replace}
    from "../shared/protocol/saved_query";
import {SearchOrigin, ZgramId} from "../shared/protocol/zephyrgram";

const id = "00000000-0000-4000-8000-000000000001";
const secondId = "00000000-0000-4000-8000-000000000002";
const existing = {id, name: "Politics", query: "alice", start: SearchOrigin.ofZgramId(new ZgramId(0))};

test("originRoundTrip", () => {
  for (const start of [SearchOrigin.ofEnd(), SearchOrigin.ofZgramId(new ZgramId(0)),
      SearchOrigin.ofZgramId(new ZgramId(42)), ...[1730611807, 1730615407].map(SearchOrigin.ofTimestamp)]) {
    const item = {...existing, start};
    assert.deepEqual(encodeItem(item)[3], start.toJson());
    assert.deepEqual(decodeItem(JSON.parse(JSON.stringify(encodeItem(item)))), item);
  }
  for (const start of [[["end", 1]], [["zg", [-1]]], [["ts", 1.5]], [["ts", Infinity]],
      [["zg", [2 ** 53]]], [["ts", 2 ** 53]], [["unknown", []]], ["Begin"], []]) {
    assert.throws(() => decodeItem([id, "Politics", "", start]));
  }
  for (const invalid of [[id], ["bad", "Name", "", [["end", []]]], [id, "Name", 2, [["end", []]]]]) {
    assert.throws(() => decodeItem(invalid));
  }
});

test("nameRules", () => {
  assert.equal(normalizeName(" Politics "), "Politics");
  assert.notEqual(normalizeName("Politics"), normalizeName("politics"));
  assert.equal(normalizeName("　猫\t"), "猫");
  assert.throws(() => normalizeName("  \t"));
  const item = encodeItem(existing);
  assert.throws(() => decodeCollection([item, [id, "Other", "", [["end", []]]]]));
  assert.throws(() => decodeCollection([item, [secondId, " Politics ", "", [["end", []]]]]));
  assert.deepEqual(decodeCollection([[secondId, " politics ", "", [["end", []]]], item])
      .map(q => q.name), ["Politics", "politics"]);
});

test("replaceIdentity", () => {
  const draft = {name: " 猫 ", query: "", start: SearchOrigin.ofEnd()};
  assert.equal(replace(existing, draft).id, existing.id);
  assert.equal(replace(existing, draft).query, "");
  assert.deepEqual(createItem(draft, () => secondId),
      {id: secondId, name: "猫", query: "", start: SearchOrigin.ofEnd()});
});
