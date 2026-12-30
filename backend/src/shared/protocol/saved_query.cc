#include "z2kplus/backend/shared/protocol/saved_query.h"
#include <set>

namespace z2kplus::backend::shared::protocol {
namespace {
bool isSavedQueryUuid(std::string_view id) {
  if (id.size() != 36) return false;
  for (size_t i = 0; i < id.size(); ++i) {
    if (i == 8 || i == 13 || i == 18 || i == 23) {
      if (id[i] != '-') return false;
    } else if (std::string_view("0123456789abcdef").find(id[i]) == std::string_view::npos) {
      return false;
    }
  }
  return true;
}

bool canonicalName(std::string_view name) {
  // Match JavaScript String.trim(), including Unicode separators and the BOM.
  if (name.empty()) return false;
  for (std::string_view space : {" ", "\t", "\n", "\v", "\f", "\r", "\u00a0", "\u1680",
      "\u2000", "\u2001", "\u2002", "\u2003", "\u2004", "\u2005", "\u2006", "\u2007",
      "\u2008", "\u2009", "\u200a", "\u2028", "\u2029", "\u202f", "\u205f", "\u3000", "\ufeff"}) {
    if (name.size() >= space.size() &&
        (name.substr(0, space.size()) == space || name.substr(name.size() - space.size()) == space)) {
      return false;
    }
  }
  return true;
}

}  // namespace

DEFINE_TYPICAL_JSON(SavedQuery, id, name, query, start);

bool validSavedQueries(uint64_t version, const std::vector<SavedQuery> &items) {
  constexpr uint64_t maxSafeInteger = 9007199254740991ULL;
  if (version > maxSafeInteger) return false;
  std::set<std::string_view> ids, names;
  for (const auto &item : items) {
    if (!isSavedQueryUuid(item.id) || !canonicalName(item.name) ||
        !ids.insert(item.id).second || !names.insert(item.name).second) return false;
    // Both numeric SearchOrigin alternatives must round-trip through JavaScript.
    const auto &origin = item.start.payload();
    const auto *timestamp = std::get_if<uint64_t>(&origin);
    const auto *zgramId = std::get_if<ZgramId>(&origin);
    if ((timestamp && *timestamp > maxSafeInteger) || (zgramId && zgramId->raw() > maxSafeInteger)) return false;
  }
  return true;
}
}  // namespace z2kplus::backend::shared::protocol
