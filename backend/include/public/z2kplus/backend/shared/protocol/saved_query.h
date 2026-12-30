#pragma once
#include <cstdint>
#include <string>
#include <vector>
#include "z2kplus/backend/shared/zephyrgram.h"

namespace z2kplus::backend::shared::protocol {
struct SavedQuery {
  std::string id;
  std::string name;
  std::string query;
  SearchOrigin start;
  DECLARE_TYPICAL_JSON(SavedQuery);
  bool operator==(const SavedQuery &other) const {
    return id == other.id && name == other.name && query == other.query &&
        start.payload() == other.start.payload();
  }
};

bool validSavedQueries(uint64_t version, const std::vector<SavedQuery> &items);
}  // namespace z2kplus::backend::shared::protocol
