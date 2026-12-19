#pragma once
// Folder paths of the sessions tree and the snippets tree ("a/b/c", normalized by normalizeFolder; "" is the root).
// Internal helpers of the store module.
#include "core/Json.h"
#include "core/Strings.h"
#include "core/Types.h"

#include <algorithm>
#include <set>
#include <string>
#include <vector>

namespace st::folderpaths {

/** True when `folder` is `root` or below it. */
inline bool inFolder(const std::string& folder, const std::string& root) {
    return folder == root || startsWith(folder, root + "/");
}

/** Re-parent: replace prefix `from` (a folder or any descendant) with `to`. */
inline std::string reparent(const std::string& folder, const std::string& from, const std::string& to) {
    if (folder == from) return to;
    if (startsWith(folder, from + "/")) return to.empty() ? folder.substr(from.size() + 1) : to + folder.substr(from.size());
    return folder;
}

inline std::string parentFolder(const std::string& folder) {
    auto pos = folder.rfind('/');
    return pos == std::string::npos ? std::string() : folder.substr(0, pos);
}

/** Adds the (normalized) folder and all its parents. */
inline void addWithParents(std::set<std::string>& out, const std::string& folder) {
    std::string f = normalizeFolder(folder);
    while (!f.empty()) {
        out.insert(f);
        f = parentFolder(f);
    }
}

/** Normalized, non-empty, unique folder strings of a JSON array (order kept). */
inline Json uniqueFolders(const Json& folders) {
    Json out = Json::array();
    std::set<std::string> seen;
    for (const auto& f : folders) {
        if (!f.is_string()) continue;
        std::string n = normalizeFolder(f.get<std::string>());
        if (!n.empty() && seen.insert(n).second) out.push_back(n);
    }
    return out;
}

/** Sorted case-insensitively (ties: case-sensitive), as the UI lists them. */
inline std::vector<std::string> sorted(const std::set<std::string>& all) {
    std::vector<std::string> out(all.begin(), all.end());
    std::sort(out.begin(), out.end(), [](const std::string& a, const std::string& b) {
        std::string la = toLower(a), lb = toLower(b);
        return la != lb ? la < lb : a < b;
    });
    return out;
}

}  // namespace st::folderpaths
