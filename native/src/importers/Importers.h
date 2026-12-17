#pragma once
// Import / export of sessions and host keys:
//   PuTTY registry, PuTTY .reg files, ~/.ssh/config, our JSON backup, OpenSSH known_hosts.
// Candidates may reference each other as jump hosts with jumpSessionId = "import:<candidate key>"; applyImport()
// rewrites those references to the ids of the imported sessions.
#include "core/Types.h"

#include <string>
#include <vector>

namespace st {
class Store;
class Vault;
}

namespace st::importers {

ImportPreview previewPuttyRegistry(const Store& store);
/** Throws std::runtime_error when the file cannot be read or is not a .reg export. */
ImportPreview previewPuttyRegFile(const std::string& path, const Store& store);
ImportPreview previewSshConfig(const std::string& path, const Store& store);
ImportPreview previewJsonBackup(const std::string& path, const Store& store);

/** Parses OpenSSH known_hosts text; hashed / @cert-authority / @revoked / malformed lines are counted in `skipped`. */
std::vector<KnownHost> parseOpenSshKnownHosts(const std::string& content, int& skipped);

ImportResult applyImport(Store& store, const ImportRequest& req);

struct PuttyExport {
    std::string bytes;  // UTF-16LE .reg file
    int exported = 0;
    /** Names of the sessions left out: local terminals and S3, which PuTTY does not have. */
    std::vector<std::string> skipped;
    /** Names of the SSH sessions exported without their key: it is in Credentials, not in a file PuTTY could use. */
    std::vector<std::string> withoutKey;
};

/**
 * The given sessions as a PuTTY .reg file. An SSH session that signs in with a login or a key from Credentials gets what
 * the app would use: the login's user name and agent setting, and the path of a linked key file.
 */
PuttyExport exportPuttyReg(const std::vector<SessionConfig>& sessions, const Vault& vault);
/** Our JSON backup format (pretty printed). */
std::string exportJsonBackup(const Json& sessions, const std::vector<std::string>& folders);

}  // namespace st::importers
