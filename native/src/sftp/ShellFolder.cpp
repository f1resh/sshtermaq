#include "sftp/ShellFolder.h"

#include "core/Strings.h"
#include "sftp/ExecChannel.h"
#include "sftp/ScpProtocol.h"

#include <algorithm>

namespace st::sftpimpl {

namespace {

const char* const kBegin = "ST-CWD-BEGIN";
const char* const kEnd = "ST-CWD-END";
const char* const kPath = "ST-CWD:";
const char* const kNone = "ST-CWD-NONE:";
/** Output kept from the exec channel (a chatty ~/.bashrc must not grow it without end). */
constexpr size_t kMaxOutput = 256 * 1024;

/** The probe's reason code ("busy:mc", "terminals:2", ...) as words for the event log. */
std::string reasonText(const std::string& code) {
    if (code == "ps") return "the server's ps can't list the terminal's processes";
    if (code == "leader") return "can't tell which program is in front of the terminal";
    if (code == "cwd") return "can't read the shell's folder";
    if (startsWith(code, "busy:")) return code.substr(5) + " is running in the terminal";
    if (startsWith(code, "terminals:")) {
        const std::string n = code.substr(10);
        return n == "0" ? "no terminal on this connection" : n + " terminals on this connection";
    }
    return "unexpected answer: " + code;
}

}  // namespace

std::string shellFolderScript() {
    // One line, no single quotes. $PPID is this connection's sshd process: the login shell `exec`s into sh. The
    // terminal's shell is its only child with a terminal (tpgid > 0); the leader of that terminal's foreground group must
    // be a shell (at its prompt), whose folder is read.
    // A case inside $(...) needs "(pattern)": bash 3.2, which is sh on macOS, and ksh93 take a bare "pattern)" as the end
    // of the $(...) and reject the whole script.
    return "echo ST-CWD-BEGIN; r=; g=; s=$PPID; "
           "t=$(ps -A -o pid= -o ppid= -o tpgid= -o comm= 2>/dev/null); "
           "if [ -z \"$t\" ]; then r=ps; fi; "
           "if [ -z \"$r\" ]; then "
           "k=$(echo \"$t\" | while read p pp x n; do if [ \"$pp\" = \"$s\" ] && [ \"$x\" -gt 0 ] 2>/dev/null; then echo \"$x\"; fi; done); "
           "set -- $k; if [ $# -ne 1 ]; then r=terminals:$#; else g=$1; fi; "
           "fi; "
           "if [ -z \"$r\" ]; then "
           "c=$(echo \"$t\" | while read p pp x n; do if [ \"$p\" = \"$g\" ]; then echo \"$n\"; fi; done); "
           "c=${c##*/}; c=${c#-}; "
           "case \"$c\" in bash|zsh|sh|dash|ash|ksh|ksh93|mksh|oksh|pdksh|yash|fish|tcsh|csh|nu|elvish) ;; \"\") r=leader;; *) r=busy:$c;; esac; "
           "fi; "
           "if [ -z \"$r\" ]; then "
           "d=$(readlink /proc/$g/cwd 2>/dev/null); "
           "if [ -z \"$d\" ]; then d=$(lsof -a -p $g -d cwd -Fn 2>/dev/null | while IFS= read -r l; do case \"$l\" in (n*) echo \"${l#n}\";; esac; done); fi; "
           "if [ -z \"$d\" ]; then r=cwd; fi; "
           "fi; "
           "if [ -z \"$r\" ]; then printf \"ST-CWD:%s\" \"$d\"; echo; else echo \"ST-CWD-NONE:$r\"; fi; "
           "echo ST-CWD-END";
}

std::string shellFolderCommand() { return "exec sh -c " + scp::shellQuote(shellFolderScript()); }

ShellFolder parseShellFolder(const std::string& output) {
    bool begun = false, ended = false;
    std::string path, code;
    for (std::string line : split(output, '\n')) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line == kBegin) {
            begun = true;  // the last block counts (~/.bashrc output before it is ignored)
            ended = false;
            path.clear();
            code.clear();
        } else if (!begun || ended) {
            continue;
        } else if (line == kEnd) {
            ended = true;
        } else if (startsWith(line, kNone)) {
            code = line.substr(std::char_traits<char>::length(kNone));
        } else if (startsWith(line, kPath)) {
            path = line.substr(std::char_traits<char>::length(kPath));
        }
    }
    if (!begun) return {"", "the server didn't run the check (no POSIX shell?)"};
    if (!ended) return {"", "the check ended early"};
    if (!code.empty()) return {"", reasonText(code)};
    if (path.empty()) return {"", "no answer from the check"};
    if (endsWith(path, " (deleted)")) return {"", "the shell's folder was deleted"};
    if (path[0] != '/') return {"", "unexpected folder: " + path};
    if (!isValidUtf8(path)) return {"", "the folder's name isn't UTF-8"};
    return {path, ""};
}

ShellFolder probeShellFolder(const std::weak_ptr<Transport>& transport, std::chrono::milliseconds timeout) {
    const auto deadline = Clock::now() + timeout;
    try {
        ExecChannel ch(transport);
        ch.start(shellFolderCommand());
        ch.sendEof();
        std::string out;
        for (;;) {
            std::string buf;
            const bool more = ch.readSome(buf);
            if (out.size() < kMaxOutput) out.append(buf, 0, std::min(buf.size(), kMaxOutput - out.size()));
            // The answer is complete at the end marker: no need to wait for the channel to close.
            if (!more || out.find(kEnd) != std::string::npos) break;
            if (Clock::now() >= deadline) {
                const auto ms = timeout.count();
                return {"", "no answer within " + (ms % 1000 == 0 ? std::to_string(ms / 1000) + " s" : std::to_string(ms) + " ms")};
            }
        }
        ch.close();
        return parseShellFolder(out);
    } catch (const ConnectionLost&) {
        return {"", "the connection is closed"};
    } catch (const std::exception& e) {
        return {"", e.what()};
    }
}

}  // namespace st::sftpimpl
