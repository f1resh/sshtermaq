#pragma once
// Saved snippets (commands run in a terminal from the sidebar), persisted as snippets.json:
//   { "version": 1, "snippets": [Snippet JSON...], "folders": ["a", "a/b"] }
// A snippet is stored as the UI's JSON document (fields unknown to C++ survive); known fields are repaired on load
// and save: id, name, text, folder, enter, confirm, pauseEnabled, pauseMs, note, shortcut, syntax, variables,
// sessionIds, sessionFolders, createdAt, updatedAt.
// variables: [{ "name", "value", "ask" }], what {{name}} in the text stands for; the UI fills them in.
// shortcut is a key combination as the UI writes it ("Alt+Shift+1"; "" = none). Which ones are free is the UI's
// business (it knows the commands' key bindings), so an import hands them back instead of storing them.
// Session tags (sessionIds: saved session ids; sessionFolders: session folder paths) follow the sessions: Store calls
// sessionFolderRenamed / sessionFolderDeleted / sessionsDeleted after its own change.
// Thread-safe; writes are atomic; onChanged fires outside the lock on the thread that made the change.
#include "core/Json.h"

#include <filesystem>
#include <functional>
#include <mutex>
#include <set>
#include <string>
#include <utility>
#include <vector>

namespace st {

class Snippets {
public:
    /** Pause between lines: allowed range and default (ms). */
    static constexpr int kMinPauseMs = 50;
    static constexpr int kMaxPauseMs = 10000;
    static constexpr int kDefaultPauseMs = 500;

    explicit Snippets(std::filesystem::path file);

    /** Loads snippets.json (missing => empty; corrupt => backed up and empty; duplicate ids repaired). */
    void load();

    /** { "snippets": [...], "folders": [explicit + implied by snippets, with parents, sorted] }. */
    Json listJson() const;
    std::vector<std::string> folders() const;

    /** Insert or update by id (a fresh id when empty). Sets updatedAt (and createdAt for a new one). Returns it. */
    Json save(const Json& snippet);
    /** Bulk insert / update (moves between folders). */
    void saveMany(const Json& snippets);
    void remove(const std::vector<std::string>& ids);

    void createFolder(const std::string& path);
    /** Renames a folder and re-parents its snippets and subfolders. */
    void renameFolder(const std::string& from, const std::string& to);
    /** deleteSnippets=false moves its snippets and subfolders up one level. */
    void deleteFolder(const std::string& path, bool deleteSnippets);

    /** The export file's document ("format": "sshtermaq-snippets"); all snippets when `ids` is empty. */
    Json exportDocument(const std::vector<std::string>& ids) const;

    struct ImportResult {
        int added = 0;
        int renamed = 0;  // added under "<name> (2)": the folder already had a different snippet of that name
        int skipped = 0;  // identical to one already here (same folder, name, text and variables)
        /** Shortcuts the added snippets had in the file (new id, shortcut); they are stored without one. */
        std::vector<std::pair<std::string, std::string>> shortcuts;
    };
    /**
     * Adds the snippets of an export document with new ids. Tags to session ids not in `knownSessionIds` are dropped;
     * folder tags are kept. Shortcuts come back in the result. Throws std::runtime_error when `doc` is not a snippets export.
     */
    ImportResult importDocument(const Json& doc, const std::set<std::string>& knownSessionIds);

    /* ---- session tags follow the sessions ---- */
    void sessionFolderRenamed(const std::string& from, const std::string& to);
    /** contentsDeleted=false: its subfolders moved up one level (tags follow); the folder's own tag is dropped. */
    void sessionFolderDeleted(const std::string& folder, bool contentsDeleted);
    void sessionsDeleted(const std::vector<std::string>& ids);

    /** Repairs known fields (types, ranges, folder paths) and fills defaults; a fresh id when empty (if generateId). */
    static Json normalize(const Json& doc, bool generateId = true);

    std::function<void()> onChanged;

private:
    void writeLocked() const;
    void notify();
    /** Applies `edit` to every snippet's tags under the lock; writes and notifies when anything changed. */
    void editTags(const std::function<bool(Json& snippet)>& edit);

    std::filesystem::path file_;
    mutable std::mutex mutex_;
    Json snippets_ = Json::array();
    Json folders_ = Json::array();
};

}  // namespace st
