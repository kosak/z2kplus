import assert = require("node:assert/strict");
import {test} from "node:test";
import {DRequest} from "../shared/protocol/message/drequest";
import {DResponse, dresponses} from "../shared/protocol/message/dresponse";
import {decodeItem} from "../shared/protocol/saved_query";

const itemId = "00000000-0000-4000-8000-000000000001";
const marker = "private-marker-739";
const item = [itemId, "Politics", marker, [["end", []]]];

test("timestamp proposals and updates preserve IDs and redact private data", () => {
  const rows = [decodeItem(item)];
  const request = DRequest.createSavedQueriesSync(100, true, rows);
  assert.deepEqual(request.toJson(), [["SavedQueriesSync", [100, true, [item]]]]);
  assert.deepEqual(DRequest.tryParseJson(request.toJson()), request);
  assert.ok(!String(request).includes(marker));
  for (const status of Object.values(dresponses.SavedQueriesStatus)) {
    const response = DResponse.createSavedQueriesUpdate(101, status, rows);
    assert.deepEqual(response.toJson(), [["SavedQueriesUpdate", [101, status, [item]]]]);
    assert.deepEqual(DResponse.tryParseJson(response.toJson()), response);
    assert.ok(!String(response).includes(marker));
  }
  for (const status of [true, false, "Unknown", null]) {
    assert.throws(() => DResponse.tryParseJson([["SavedQueriesUpdate", [101, status, [item]]]]));
  }
});

test("reject malformed versions and duplicate rows", () => {
  for (const bad of [[-1, false, []], [1.5, false, []], [2 ** 53, false, []], [0, true, [item, item]]]) {
    assert.throws(() => DRequest.tryParseJson([["SavedQueriesSync", bad]]));
    assert.throws(() => DResponse.tryParseJson([["SavedQueriesUpdate", [bad[0], "Update", bad[2]]]]));
  }
});
