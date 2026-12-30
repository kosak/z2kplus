#include <chrono>
#include <sstream>
#include <ctime>
#include "z2kplus/backend/test/util/test_util.h"
#include "z2kplus/backend/test/util/fake_frontend.h"
#include "z2kplus/backend/server/server.h"
#include "z2kplus/backend/coordinator/coordinator.h"
#include "catch/catch.hpp"
#include "z2kplus/backend/shared/protocol/message/drequest.h"
#include "z2kplus/backend/shared/protocol/message/dresponse.h"

namespace {
using namespace z2kplus::backend::shared::protocol::message;
using kosak::coding::ParseContext;
using kosak::coding::FailRoot;

template<typename T>
void checkSavedMessage(const std::string &wire) {
  T message;
  FailRoot fr;
  ParseContext ctx(wire);
  REQUIRE(tryParseJson(&ctx, &message, fr));
  std::string encoded;
  REQUIRE(tryAppendJson(message, &encoded, fr));
  CHECK(encoded == wire);
  std::ostringstream diagnostic;
  diagnostic << message;
  CHECK(diagnostic.str().find("private-marker-739") == std::string::npos);
}

TEST_CASE("Saved query wire format and diagnostics") {
  const std::string item = R"(["00000000-0000-4000-8000-000000000001","Politics","private-marker-739",)";
  auto wire = [&](const std::string &start) {
    return R"([["SavedQueriesSync",[123,true,[)" + item + start + "]]]]]";
  };
  for (auto start : {R"([["end",[]]])", R"([["zg",[0]]])", R"([["ts",1730622617]])"}) {
    checkSavedMessage<DRequest>(wire(start));
    for (const auto *status : {"Update", "Accepted", "Rejected"}) {
      checkSavedMessage<DResponse>(std::string(R"([["SavedQueriesUpdate",[124,")") + status +
          R"(",[)" + item + start + "]]]]]");
    }
  }
  for (const auto &bad : {R"([["ts",9007199254740992]])", R"([["zg",[9007199254740992]]])",
      R"([["Unknown",[]]])"}) {
    auto text = wire(bad);
    ParseContext ctx(text);
    DRequest request;
    FailRoot fr(true);
    CHECK_FALSE(tryParseJson(&ctx, &request, fr));
  }
}
}

namespace z2kplus::backend::test {
namespace {
using coordinator::Coordinator;
using coordinator::Subscription;
using shared::protocol::SavedQuery;
using shared::protocol::validSavedQueries;
using shared::protocol::message::drequests::SavedQueriesSync;
using shared::protocol::message::dresponses::SavedQueriesUpdate;

TEST_CASE("Saved queries reject duplicate IDs, duplicate names and noncanonical rows") {
  SavedQuery row{"00000000-0000-4000-8000-000000000001", "One", "", {}};
  auto other = row;
  other.name = "Two";
  CHECK_FALSE(validSavedQueries(123, {row, other}));
  other.id = "00000000-0000-4000-8000-000000000002";
  CHECK(validSavedQueries(123, {row, other}));
  other.name = row.name;
  CHECK_FALSE(validSavedQueries(123, {row, other}));
  other.name = " Two";
  CHECK_FALSE(validSavedQueries(123, {other}));
  other.name = "Two";
  other.id = "bad";
  CHECK_FALSE(validSavedQueries(123, {other}));
  CHECK_FALSE(validSavedQueries(9007199254740992ULL, {row}));
}

TEST_CASE("Saved queries follow filter timestamps and route by authenticated account") {
  kosak::coding::FailRoot fr;
  std::shared_ptr<files::PathMaster> pm;
  reverse_index::index::ConsolidatedIndex ci;
  Coordinator c;
  REQUIRE(util::TestUtil::tryGetPathMaster("saved_queries", &pm, fr));
  REQUIRE(util::TestUtil::trySetupConsolidatedIndex(pm, &ci, fr));
  REQUIRE(Coordinator::tryCreate(pm, std::move(ci), &c, fr));
  auto subscribe = [&](const char *user) {
    std::shared_ptr<Subscription> sub;
    std::vector<Coordinator::response_t> responses;
    c.subscribe(std::make_shared<shared::Profile>(user, "Same Name"),
        {"", shared::SearchOrigin(kosak::coding::Unit()), 10, 25}, &responses, &sub);
    REQUIRE(sub);
    return sub;
  };
  auto alice = subscribe("Alice");
  auto other = subscribe("Alice");
  auto bob = subscribe("Bob");
  using Status = shared::protocol::message::dresponses::SavedQueriesStatus;
  using Rows = std::vector<SavedQuery>;
  auto check = [&](Subscription *sender, SavedQueriesSync req, const Rows &expected,
      std::set<Subscription *> recipients, Status result = Status::Update) {
    std::vector<Coordinator::response_t> responses;
    c.syncSavedQueries(sender, req, &responses);
    REQUIRE_FALSE(responses.empty());
    auto version = std::get<SavedQueriesUpdate>(responses.front().second.payload()).version;
    for (auto &response : responses) {
      REQUIRE(recipients.erase(response.first) == 1);
      auto &update = std::get<SavedQueriesUpdate>(response.second.payload());
      CHECK(update.version == version);
      CHECK(update.status == (response.first == sender ? result : Status::Update));
      CHECK((update.items == expected));
    }
    CHECK(recipients.empty());
    return version;
  };
  Rows a{{"00000000-0000-4000-8000-000000000001", "Search", "foo", {}}};
  auto b = a;
  b.front().query = "bar";
  auto *mac = alice.get(), *phone = other.get();
  CHECK(check(mac, {10, false, a}, a, {mac, phone}) == 10);
  CHECK(check(phone, {200, false, b}, b, {mac, phone}) == 200);
  CHECK(check(mac, {10, false, a}, b, {mac}) == 200);
  CHECK(check(mac, {10, true, a}, b, {mac}, Status::Rejected) == 200);
  CHECK(check(mac, {200, false, a}, b, {mac}) == 200);
  CHECK(check(mac, {10, true, b}, b, {mac}, Status::Rejected) == 200);
  auto before = std::time(nullptr);
  auto version = check(mac, {200, true, {}}, {}, {mac, phone}, Status::Accepted);
  CHECK(version >= static_cast<uint64_t>(before));
  CHECK(version <= static_cast<uint64_t>(std::time(nullptr)));
  CHECK(check(phone, {200, false, b}, {}, {phone}) == version);
  CHECK(check(bob.get(), {0, false, {}}, {}, {bob.get()}) == 0);
  for (int i = 0; i < 40; ++i) {
    version = check(mac, {version, true, i % 2 ? a : b}, i % 2 ? a : b, {mac, phone}, Status::Accepted);
  }
  CHECK(check(phone, {10, false, b}, a, {phone}) == version);
}

TEST_CASE("server: conflicting saved query edits preserve the first save", "[server][saved_queries]") {
  using shared::protocol::message::DRequest;
  using shared::protocol::message::DResponse;
  using shared::protocol::message::drequests::Subscribe;
  using Status = shared::protocol::message::dresponses::SavedQueriesStatus;
  using util::FakeFrontend;
  kosak::coding::FailRoot fr;
  std::shared_ptr<files::PathMaster> pm;
  reverse_index::index::ConsolidatedIndex ci;
  Coordinator coordinator;
  std::shared_ptr<server::Server> server;
  REQUIRE(util::TestUtil::tryGetPathMaster("saved_query_conflict", &pm, fr));
  REQUIRE(util::TestUtil::trySetupConsolidatedIndex(pm, &ci, fr));
  REQUIRE(Coordinator::tryCreate(pm, std::move(ci), &coordinator, fr));
  REQUIRE(server::Server::tryCreate(std::move(coordinator), 0, &server, fr));

  const auto timeout = std::chrono::seconds(15);
  FakeFrontend mac, phone;
  for (auto *client : {&mac, &phone}) {
    REQUIRE(FakeFrontend::tryCreate("localhost", server->listenPort(), "alice", "Alice", timeout, client, fr));
    REQUIRE(client->trySend(DRequest(Subscribe("cinnabon", {}, 25, 10)), fr));
    std::vector<DResponse> responses;
    REQUIRE(util::TestUtil::tryDrainZgrams(client, 1000, 1000, true, timeout, &responses, fr));
  }

  auto expect = [&](FakeFrontend &client, Status status, const SavedQuery &row) {
    // Subscription traffic can arrive separately or alongside the saved query reply.
    const auto deadline = std::chrono::steady_clock::now() + timeout;
    std::optional<uint64_t> version;
    while (!version) {
      std::vector<DResponse> responses;
      bool shutdown = false;
      auto remaining = std::chrono::duration_cast<std::chrono::milliseconds>(
          deadline - std::chrono::steady_clock::now());
      REQUIRE(remaining.count() > 0);
      client.waitForDataAndSwap(remaining, &responses, &shutdown);
      REQUIRE_FALSE(shutdown);
      REQUIRE_FALSE(responses.empty());
      for (const auto &response : responses) {
        auto *update = std::get_if<SavedQueriesUpdate>(&response.payload());
        if (!update) continue;
        REQUIRE_FALSE(version.has_value());
        REQUIRE(update->status == status);
        REQUIRE((update->items == std::vector<SavedQuery>{row}));
        version = update->version;
      }
    }
    return *version;
  };

  // Restore an older cached list so even a save in this same second advances its timestamp.
  SavedQuery original{"00000000-0000-4000-8000-000000000001", "Politics", "politics", {}};
  REQUIRE(mac.trySend(DRequest(SavedQueriesSync{100, false, {original}}), fr));
  const auto base = expect(mac, Status::Update, original);
  REQUIRE(expect(phone, Status::Update, original) == base);

  auto first = original;
  first.query = "politics or elections";
  auto second = original;
  second.query = "politics or congress";
  DRequest delayed(SavedQueriesSync{base, true, {second}});
  REQUIRE(mac.trySend(DRequest(SavedQueriesSync{base, true, {first}}), fr));
  const auto saved = expect(mac, Status::Accepted, first);
  REQUIRE(saved > base);
  REQUIRE(expect(phone, Status::Update, first) == saved);

  REQUIRE(phone.trySend(std::move(delayed), fr));
  REQUIRE(expect(phone, Status::Rejected, first) == saved);
  REQUIRE(mac.trySend(DRequest(SavedQueriesSync{0, false, {}}), fr));
  REQUIRE(expect(mac, Status::Update, first) == saved);
}
}
}
