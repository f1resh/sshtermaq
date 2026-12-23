#include "store/Snippets.h"

#include "core/Log.h"
#include "core/Strings.h"
#include "core/Types.h"
#include "core/Uuid.h"
#include "store/FolderPaths.h"
#include "store/JsonFile.h"

#include <algorithm>
#include <stdexcept>

namespace st {

namespace {

using folderpaths::addWithParents;
using folderpaths::inFolder;
using folderpaths::parentFolder;
using folderpaths::reparent;
using folderpaths::uniqueFolders;

constexpr const char* kFormat = "sshtermaq-snippets";
/** SnippetSyntax in the UI's shared/types.ts. */
constexpr const char* kSyntaxes[] = {"auto", "sh", "powershell", "cmd", "none"};

std::string str(const Json& doc, const char* key) {
    auto it = doc.find(key);
    return (it != doc.end() && it->is_string()) ? it->get<std::string>() : std::string();
}

std::string idOf(const Json& s) { return str(s, "id"); }
std::string folderOf(const Json& s) { return str(s, "folder"); }

/** Normalized folder strings of a JSON array (empty ones dropped, duplicates dropped). */
Json folderList(const Json& value) { return value.is_array() ? uniqueFolders(value) : Json::array(); }

/** Non-empty unique strings of a JSON array. */
Json idList(const Json& value) {
    Json out = Json::array();
    if (!value.is_array()) return out;
    std::set<std::string> seen;
    for (const auto& v : value)
        if (v.is_string() && !v.get_ref<const std::string&>().empty() && seen.insert(v.get<std::string>()).second) out.push_back(v);
    return out;
}

/** [{name, value, ask}] of a JSON array: nameless ones dropped, the first of a name kept. */
Json variableList(const Json& value) {
    Json out = Json::array();
    if (!value.is_array()) return out;
    std::set<std::string> seen;
    for (const auto& v : value) {
        if (!v.is_object()) continue;
        std::string name = trim(str(v, "name"));
        if (name.empty() || !seen.insert(name).second) continue;
        auto ask = v.find("ask");
        out.push_back(Json{{"name", std::move(name)}, {"value", str(v, "value")}, {"ask", ask != v.end() && ask->is_boolean() && ask->get<bool>()}});
    }
    return out;
}

/** First non-empty line of the text, cut to 40 characters (a name for a nameless snippet). */
std::string nameFromText(const std::string& text) {
    for (const auto& line : split(text, '\n')) {
        std::string t = trim(line);
        if (t.empty()) continue;
        if (t.size() > 40) {
            size_t cut = 40;
            while (cut > 0 && (static_cast<unsigned char>(t[cut]) & 0xC0) == 0x80) --cut;  // not inside a UTF-8 sequence
            t = t.substr(0, cut) + "…";
        }
        return t;
    }
    return "Snippet";
}

std::string folderKey(const std::string& folder, const std::string& name) { return toLower(folder) + "|" + toLower(name); }

}  // namespace

Snippets::Snippets(std::filesystem::path file) : file_(std::move(file)) {}

Json Snippets::normalize(const Json& in, bool generateId) {
    Json doc = in.is_object() ? in : Json::object();
    auto boolOr = [&](const char* key, bool def) {
        auto it = doc.find(key);
        doc[key] = (it != doc.end() && it->is_boolean()) ? it->get<bool>() : def;
    };
    auto int64Or = [&](const char* key) {
        auto it = doc.find(key);
        doc[key] = (it != doc.end() && it->is_number()) ? it->get<int64_t>() : int64_t{0};
    };
    for (const char* key : {"id", "name", "text", "note", "shortcut"})
        if (!doc.contains(key) || !doc[key].is_string()) doc[key] = "";
    doc["shortcut"] = trim(doc["shortcut"].get<std::string>());
    {
        const std::string syntax = str(doc, "syntax");
        const bool known = std::any_of(std::begin(kSyntaxes), std::end(kSyntaxes), [&](const char* s) { return syntax == s; });
        doc["syntax"] = known ? syntax : "auto";
    }
    doc["folder"] = normalizeFolder(str(doc, "folder"));
    doc["name"] = trim(doc["name"].get<std::string>());
    if (doc["name"].get<std::string>().empty()) doc["name"] = nameFromText(doc["text"].get<std::string>());
    boolOr("enter", true);
    boolOr("confirm", false);
    boolOr("pauseEnabled", false);
    {
        auto it = doc.find("pauseMs");
        const double ms = (it != doc.end() && it->is_number()) ? it->get<double>() : kDefaultPauseMs;
        doc["pauseMs"] = static_cast<int>(std::clamp(ms, double{kMinPauseMs}, double{kMaxPauseMs}));
    }
    doc["variables"] = variableList(doc.contains("variables") ? doc["variables"] : Json());
    doc["sessionIds"] = idList(doc.contains("sessionIds") ? doc["sessionIds"] : Json());
    doc["sessionFolders"] = folderList(doc.contains("sessionFolders") ? doc["sessionFolders"] : Json());
    int64Or("createdAt");
    int64Or("updatedAt");
    if (generateId && doc["id"].get<std::string>().empty()) doc["id"] = newUuid();
    return doc;
}

void Snippets::load() {
    Json snippets = Json::array(), folders = Json::array();
    Json root;
    if (storeio::loadJson(file_, root) == storeio::LoadStatus::Ok) {
        if (root.is_object() && root.contains("snippets") && root["snippets"].is_array()) {
            std::set<std::string> ids;
            for (const auto& item : root["snippets"]) {
                if (!item.is_object()) continue;
                Json doc = normalize(item);
                if (!ids.insert(idOf(doc)).second) {  // duplicate id: the later copy gets a fresh one
                    doc["id"] = newUuid();
                    ids.insert(idOf(doc));
                }
                snippets.push_back(std::move(doc));
            }
            if (root.contains("folders")) folders = folderList(root["folders"]);
        } else {
            storeio::backupCorrupt(file_, "unexpected document shape");
        }
    }
    const size_t count = snippets.size();
    {
        std::lock_guard lock(mutex_);
        snippets_ = std::move(snippets);
        folders_ = std::move(folders);
    }
    if (count) applog::info("Snippets: loaded " + std::to_string(count));
}

void Snippets::writeLocked() const {
    storeio::saveJson(file_, Json{{"version", 1}, {"snippets", snippets_}, {"folders", folders_}});
}

void Snippets::notify() {
    if (onChanged) onChanged();
}

std::vector<std::string> Snippets::folders() const {
    std::set<std::string> all;
    {
        std::lock_guard lock(mutex_);
        for (const auto& f : folders_)
            if (f.is_string()) addWithParents(all, f.get<std::string>());
        for (const auto& s : snippets_) addWithParents(all, folderOf(s));
    }
    return folderpaths::sorted(all);
}

Json Snippets::listJson() const {
    Json list;
    {
        std::lock_guard lock(mutex_);
        list = snippets_;
    }
    return Json{{"snippets", std::move(list)}, {"folders", folders()}};
}

Json Snippets::save(const Json& snippet) {
    if (!snippet.is_object()) throw std::invalid_argument("Snippet must be a JSON object");
    Json doc = normalize(snippet);
    const int64_t now = nowMs();
    {
        std::lock_guard lock(mutex_);
        Json previous = snippets_;
        const std::string id = idOf(doc);
        auto it = std::find_if(snippets_.begin(), snippets_.end(), [&](const Json& s) { return idOf(s) == id; });
        const int64_t created = it != snippets_.end() ? (*it)["createdAt"].get<int64_t>() : 0;
        doc["createdAt"] = created != 0 ? created : (doc["createdAt"].get<int64_t>() != 0 ? doc["createdAt"].get<int64_t>() : now);
        doc["updatedAt"] = now;
        if (it != snippets_.end())
            *it = doc;
        else
            snippets_.push_back(doc);
        try {
            writeLocked();
        } catch (...) {
            snippets_ = std::move(previous);
            throw;
        }
    }
    notify();
    return doc;
}

void Snippets::saveMany(const Json& list) {
    if (!list.is_array()) throw std::invalid_argument("Expected an array of snippets");
    const int64_t now = nowMs();
    {
        std::lock_guard lock(mutex_);
        Json previous = snippets_;
        for (const auto& item : list) {
            if (!item.is_object()) continue;
            Json doc = normalize(item);
            const std::string id = idOf(doc);
            auto it = std::find_if(snippets_.begin(), snippets_.end(), [&](const Json& s) { return idOf(s) == id; });
            if (doc["createdAt"].get<int64_t>() == 0)
                doc["createdAt"] = (it != snippets_.end() && (*it)["createdAt"].get<int64_t>() != 0) ? (*it)["createdAt"].get<int64_t>()
                                                                                                    : now;
            doc["updatedAt"] = now;
            if (it != snippets_.end())
                *it = std::move(doc);
            else
                snippets_.push_back(std::move(doc));
        }
        try {
            writeLocked();
        } catch (...) {
            snippets_ = std::move(previous);
            throw;
        }
    }
    notify();
}

void Snippets::remove(const std::vector<std::string>& ids) {
    {
        std::lock_guard lock(mutex_);
        Json kept = Json::array();
        for (const auto& s : snippets_)
            if (std::find(ids.begin(), ids.end(), idOf(s)) == ids.end()) kept.push_back(s);
        if (kept.size() == snippets_.size()) return;
        Json previous = std::move(snippets_);
        snippets_ = std::move(kept);
        try {
            writeLocked();
        } catch (...) {
            snippets_ = std::move(previous);
            throw;
        }
    }
    notify();
}

void Snippets::createFolder(const std::string& path) {
    const std::string folder = normalizeFolder(path);
    if (folder.empty()) throw std::invalid_argument("Folder name is empty");
    {
        std::lock_guard lock(mutex_);
        for (const auto& f : folders_)
            if (f.is_string() && f.get<std::string>() == folder) return;
        Json previous = folders_;
        folders_.push_back(folder);
        try {
            writeLocked();
        } catch (...) {
            folders_ = std::move(previous);
            throw;
        }
    }
    notify();
}

void Snippets::renameFolder(const std::string& fromPath, const std::string& toPath) {
    const std::string from = normalizeFolder(fromPath);
    const std::string to = normalizeFolder(toPath);
    if (from.empty()) throw std::invalid_argument("Cannot rename the root folder");
    if (to.empty()) throw std::invalid_argument("New folder name is empty");
    if (from == to) return;
    if (inFolder(to, from)) throw std::invalid_argument("A folder cannot move into itself");
    {
        std::lock_guard lock(mutex_);
        Json prevSnippets = snippets_, prevFolders = folders_;
        bool explicitFrom = false;
        Json folders = Json::array();
        for (const auto& f : folders_) {
            if (!f.is_string()) continue;
            const std::string name = f.get<std::string>();
            if (name == from) explicitFrom = true;
            folders.push_back(reparent(name, from, to));
        }
        if (explicitFrom) folders.push_back(to);
        folders_ = uniqueFolders(folders);
        for (auto& s : snippets_) {
            const std::string folder = folderOf(s);
            if (inFolder(folder, from)) s["folder"] = reparent(folder, from, to);
        }
        try {
            writeLocked();
        } catch (...) {
            snippets_ = std::move(prevSnippets);
            folders_ = std::move(prevFolders);
            throw;
        }
    }
    notify();
}

void Snippets::deleteFolder(const std::string& path, bool deleteSnippets) {
    const std::string folder = normalizeFolder(path);
    if (folder.empty()) throw std::invalid_argument("Cannot delete the root folder");
    const std::string parent = parentFolder(folder);
    {
        std::lock_guard lock(mutex_);
        Json prevSnippets = snippets_, prevFolders = folders_;
        Json folders = Json::array();
        for (const auto& f : folders_) {
            if (!f.is_string()) continue;
            const std::string name = f.get<std::string>();
            if (name == folder) continue;
            if (inFolder(name, folder)) {
                if (!deleteSnippets) folders.push_back(reparent(name, folder, parent));
                continue;
            }
            folders.push_back(name);
        }
        folders_ = uniqueFolders(folders);
        Json kept = Json::array();
        for (auto& s : snippets_) {
            const std::string f = folderOf(s);
            if (!inFolder(f, folder)) {
                kept.push_back(std::move(s));
            } else if (!deleteSnippets) {
                s["folder"] = reparent(f, folder, parent);
                kept.push_back(std::move(s));
            }
        }
        snippets_ = std::move(kept);
        try {
            writeLocked();
        } catch (...) {
            snippets_ = std::move(prevSnippets);
            folders_ = std::move(prevFolders);
            throw;
        }
    }
    notify();
}

Json Snippets::exportDocument(const std::vector<std::string>& ids) const {
    Json list = Json::array();
    std::set<std::string> folders;
    {
        std::lock_guard lock(mutex_);
        for (const auto& s : snippets_) {
            if (!ids.empty() && std::find(ids.begin(), ids.end(), idOf(s)) == ids.end()) continue;
            list.push_back(s);
            addWithParents(folders, folderOf(s));
        }
        if (ids.empty())  // everything: empty folders too
            for (const auto& f : folders_)
                if (f.is_string()) addWithParents(folders, f.get<std::string>());
    }
    return Json{{"format", kFormat}, {"version", 1}, {"exportedAt", nowMs()}, {"snippets", std::move(list)},
                {"folders", folderpaths::sorted(folders)}};
}

Snippets::ImportResult Snippets::importDocument(const Json& doc, const std::set<std::string>& knownSessionIds) {
    if (!doc.is_object() || doc.value("format", "") != kFormat || !doc.contains("snippets") || !doc["snippets"].is_array())
        throw std::runtime_error("Not an SSHTermaq snippets file");
    ImportResult r;
    const int64_t now = nowMs();
    {
        std::lock_guard lock(mutex_);
        Json prevSnippets = snippets_, prevFolders = folders_;
        std::set<std::string> taken;  // folder|name, lower case
        for (const auto& s : snippets_) taken.insert(folderKey(folderOf(s), str(s, "name")));
        for (const auto& item : doc["snippets"]) {
            if (!item.is_object()) continue;
            Json s = normalize(item, /*generateId=*/false);
            const std::string folder = folderOf(s), name = str(s, "name"), text = str(s, "text");
            const bool identical = std::any_of(snippets_.begin(), snippets_.end(), [&](const Json& e) {
                return iequals(folderOf(e), folder) && iequals(str(e, "name"), name) && str(e, "text") == text &&
                       e["variables"] == s["variables"];
            });
            if (identical) {
                ++r.skipped;
                continue;
            }
            if (taken.count(folderKey(folder, name))) {
                std::string unique = name;
                for (int n = 2; taken.count(folderKey(folder, unique)); ++n) unique = name + " (" + std::to_string(n) + ")";
                s["name"] = unique;
                ++r.renamed;
            }
            Json ids = Json::array();
            for (const auto& id : s["sessionIds"])
                if (knownSessionIds.count(id.get<std::string>())) ids.push_back(id);
            s["sessionIds"] = std::move(ids);
            s["id"] = newUuid();
            if (std::string shortcut = str(s, "shortcut"); !shortcut.empty()) {
                r.shortcuts.emplace_back(idOf(s), std::move(shortcut));
                s["shortcut"] = "";
            }
            s["createdAt"] = now;
            s["updatedAt"] = now;
            taken.insert(folderKey(folder, str(s, "name")));
            snippets_.push_back(std::move(s));
            ++r.added;
        }
        Json folders = folders_;
        if (doc.contains("folders"))
            for (const auto& f : folderList(doc["folders"])) folders.push_back(f);
        folders_ = uniqueFolders(folders);
        if (r.added == 0 && folders_ == prevFolders) return r;
        try {
            writeLocked();
        } catch (...) {
            snippets_ = std::move(prevSnippets);
            folders_ = std::move(prevFolders);
            throw;
        }
    }
    notify();
    return r;
}

/* ---- session tags ------------------------------------------------------- */

void Snippets::editTags(const std::function<bool(Json&)>& edit) {
    {
        std::lock_guard lock(mutex_);
        Json previous = snippets_;
        bool changed = false;
        for (auto& s : snippets_) changed = edit(s) || changed;
        if (!changed) return;
        try {
            writeLocked();
        } catch (const std::exception& e) {
            snippets_ = std::move(previous);
            applog::warn(std::string("Snippets: could not update session tags: ") + e.what());
            return;
        }
    }
    notify();
}

void Snippets::sessionFolderRenamed(const std::string& fromPath, const std::string& toPath) {
    const std::string from = normalizeFolder(fromPath), to = normalizeFolder(toPath);
    if (from.empty() || from == to) return;
    editTags([&](Json& s) {
        bool changed = false;
        Json folders = Json::array();
        for (const auto& f : s["sessionFolders"]) {
            const std::string name = f.get<std::string>();
            const std::string moved = inFolder(name, from) ? reparent(name, from, to) : name;
            changed = changed || moved != name;
            folders.push_back(moved);
        }
        if (changed) s["sessionFolders"] = uniqueFolders(folders);
        return changed;
    });
}

void Snippets::sessionFolderDeleted(const std::string& path, bool contentsDeleted) {
    const std::string folder = normalizeFolder(path);
    if (folder.empty()) return;
    const std::string parent = parentFolder(folder);
    editTags([&](Json& s) {
        bool changed = false;
        Json folders = Json::array();
        for (const auto& f : s["sessionFolders"]) {
            const std::string name = f.get<std::string>();
            if (!inFolder(name, folder)) {
                folders.push_back(name);
                continue;
            }
            changed = true;
            // The folder's own tag is dropped (tagging its parent would widen it); kept subfolders moved up.
            if (name != folder && !contentsDeleted) folders.push_back(reparent(name, folder, parent));
        }
        if (changed) s["sessionFolders"] = uniqueFolders(folders);
        return changed;
    });
}

void Snippets::sessionsDeleted(const std::vector<std::string>& ids) {
    if (ids.empty()) return;
    editTags([&](Json& s) {
        Json kept = Json::array();
        for (const auto& id : s["sessionIds"])
            if (std::find(ids.begin(), ids.end(), id.get<std::string>()) == ids.end()) kept.push_back(id);
        if (kept.size() == s["sessionIds"].size()) return false;
        s["sessionIds"] = std::move(kept);
        return true;
    });
}

}  // namespace st
