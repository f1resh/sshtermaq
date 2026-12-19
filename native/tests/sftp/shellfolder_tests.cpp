// The terminal folder probe (sftp/ShellFolder.h): its parser on canned answers, and the real script run by a real shell
// through the test server (posixShell()) with stand-ins for ps, readlink and lsof that describe a server's processes,
// so every branch of the script runs as it would on Linux or macOS. Also: a server without a POSIX shell, a refused
// exec, no answer in time, and the connection's event log.
#include "SftpFixture.h"

#include "sftp/ShellFolder.h"

#include <catch2/catch_test_macros.hpp>

#include <chrono>

using namespace st;
using namespace st::sftpimpl;
using namespace st::test;
using namespace std::chrono_literals;
namespace fs = std::filesystem;

namespace {

const std::string kBlock = "ST-CWD-BEGIN\n";
const std::string kEnd = "ST-CWD-END\n";

ShellFolder parse(const std::string& s) { return parseShellFolder(s); }

/**
 * Stand-in tools first on the exec commands' PATH. ps prints table.txt with SSHD replaced by the probe's parent (the
 * sshd process of a real server; the prefix passes it on, as ps may run in a subshell of the probe); readlink answers /proc/<pid>/cwd from cwd-<pid>; lsof answers from lsof-<pid> in its
 * -Fn format; ps fails while ps-fails exists.
 */
struct FakeTools {
    TempDir dir;

    FakeTools() {
        tool("ps",
             "#!/bin/sh\n"
             "d=$(dirname \"$0\")\n"
             "[ -f \"$d/ps-fails\" ] && { echo 'ps: bad -o argument' >&2; exit 1; }\n"
             "sed \"s/SSHD/$ST_FAKE_SSHD/g\" \"$d/table.txt\"\n");
        tool("readlink",
             "#!/bin/sh\n"
             "d=$(dirname \"$0\")\n"
             "case \"$1\" in /proc/*/cwd) p=${1#/proc/}; p=${p%/cwd}; [ -f \"$d/cwd-$p\" ] && { cat \"$d/cwd-$p\"; echo; exit 0; } ;; esac\n"
             "exit 1\n");
        tool("lsof",
             "#!/bin/sh\n"
             "d=$(dirname \"$0\")\n"
             "[ \"$1 $2 $4 $5 $6\" = \"-a -p -d cwd -Fn\" ] || exit 2\n"
             "[ -f \"$d/lsof-$3\" ] || exit 1\n"
             "printf 'p%s\\nfcwd\\nn' \"$3\"; cat \"$d/lsof-$3\"; echo\n");
    }

    void tool(const std::string& name, const std::string& script) {
        spit(dir.path() / name, script);
        fs::permissions(dir.path() / name, fs::perms::owner_exec | fs::perms::group_exec | fs::perms::others_exec,
                        fs::perm_options::add);
    }

    /** Sets the process table; clears every folder answer and makes ps work again. */
    void processes(const std::string& table) {
        for (const auto& e : fs::directory_iterator(dir.path())) {
            const std::string n = sys::fromPath(e.path().filename());
            if (startsWith(n, "cwd-") || startsWith(n, "lsof-") || n == "ps-fails") fs::remove(e.path());
        }
        spit(dir.path() / "table.txt", table);
    }
    void cwd(int pid, const std::string& path) { spit(dir.path() / ("cwd-" + std::to_string(pid)), path); }
    void lsof(int pid, const std::string& path) { spit(dir.path() / ("lsof-" + std::to_string(pid)), path); }
    void psFails() { spit(dir.path() / "ps-fails", ""); }

    /** Exec prefix: the tools first on PATH (Git for Windows' sh wants the folder in its own form), then output the
     *  way a chatty ~/.bashrc prints it before our command, including a fake answer that must be ignored. */
    std::string prefix() const {
        return "d='" + dir.path().generic_string() + "'; command -v cygpath >/dev/null 2>&1 && d=$(cygpath -u \"$d\"); "
               "PATH=\"$d:$PATH\"; ST_FAKE_SSHD=$PPID; export PATH ST_FAKE_SSHD; echo 'Welcome back!'; echo ST-CWD:/from/bashrc; ";
    }
};

/** Processes every table has: init, the listening sshd, this connection's sshd, and its other session channels (no
 *  terminal: an exec command like the probe, the SFTP server). */
const std::string kBase =
    "    1     0    -1 systemd\n"
    "  880     1    -1 sshd\n"
    " 4100  SSHD    -1 sh\n"
    " 4101  SSHD    -1 sftp-server\n";

Json shellFolder(SftpFixture& f) { return f.h.invoke("sftp:shellFolder", Json::array({f.connId}), 20s); }

TestSshServerOptions shellServer(const FakeTools& tools) {
    TestSshServerOptions o;
    o.execShell = posixShell();
    o.execPrefix = tools.prefix();
    return o;
}

}  // namespace

TEST_CASE("shell folder: the parser takes the answer between the markers", "[shellfolder]") {
    CHECK(parse(kBlock + "ST-CWD:/var/log\n" + kEnd).path == "/var/log");
    // CRLF, and spaces kept as they are (a folder may end in one)
    CHECK(parse("ST-CWD-BEGIN\r\nST-CWD:/srv/my app /\r\nST-CWD-END\r\n").path == "/srv/my app /");
    // ~/.bashrc output before the block, even one that looks like an answer; the last block counts
    const ShellFolder noisy = parse("Welcome!\nST-CWD:/wrong\nST-CWD-END\n" + kBlock + "ST-CWD:/home/u\n" + kEnd + "bye\n");
    CHECK(noisy.path == "/home/u");
    CHECK(noisy.reason.empty());
    CHECK(parse(kBlock + "ST-CWD:/home/u/Ünïcødé\n" + kEnd).path == "/home/u/Ünïcødé");
}

TEST_CASE("shell folder: the parser gives a reason for everything else", "[shellfolder]") {
    auto reason = [](const std::string& s) {
        const ShellFolder r = parseShellFolder(s);
        CHECK(r.path.empty());
        return r.reason;
    };
    CHECK(reason("") == "the server didn't run the check (no POSIX shell?)");
    CHECK(reason("sh: command not found\n") == "the server didn't run the check (no POSIX shell?)");
    CHECK(reason(kBlock + "ST-CWD:/var/log\n") == "the check ended early");
    CHECK(reason(kBlock + kEnd) == "no answer from the check");
    CHECK(reason(kBlock + "ST-CWD-NONE:busy:mc\n" + kEnd) == "mc is running in the terminal");
    CHECK(reason(kBlock + "ST-CWD-NONE:busy:tmux: client\n" + kEnd) == "tmux: client is running in the terminal");
    CHECK(reason(kBlock + "ST-CWD-NONE:terminals:0\n" + kEnd) == "no terminal on this connection");
    CHECK(reason(kBlock + "ST-CWD-NONE:terminals:2\n" + kEnd) == "2 terminals on this connection");
    CHECK(reason(kBlock + "ST-CWD-NONE:ps\n" + kEnd) == "the server's ps can't list the terminal's processes");
    CHECK(reason(kBlock + "ST-CWD-NONE:leader\n" + kEnd) == "can't tell which program is in front of the terminal");
    CHECK(reason(kBlock + "ST-CWD-NONE:cwd\n" + kEnd) == "can't read the shell's folder");
    CHECK(reason(kBlock + "ST-CWD-NONE:what\n" + kEnd) == "unexpected answer: what");
    CHECK(reason(kBlock + "ST-CWD:/home/u/old (deleted)\n" + kEnd) == "the shell's folder was deleted");
    CHECK(reason(kBlock + "ST-CWD:home/u\n" + kEnd) == "unexpected folder: home/u");
    CHECK(reason(kBlock + "ST-CWD:/home/\xff\xfe\n" + kEnd) == "the folder's name isn't UTF-8");
}

TEST_CASE("shell folder: the command is one line for any login shell", "[shellfolder]") {
    const std::string script = shellFolderScript();
    CHECK(script.find('\n') == std::string::npos);   // csh / tcsh reject newlines inside quotes
    CHECK(script.find('\'') == std::string::npos);   // nothing for the quoting to escape
    CHECK(script.find('!') == std::string::npos);    // no csh history expansion
    CHECK(shellFolderCommand() == "exec sh -c '" + script + "'");
}

TEST_CASE("shell folder: the script reads a real shell's view of the server's processes", "[shellfolder][ssh]") {
    if (posixShell().empty()) SKIP("no POSIX shell is installed (Windows: Git for Windows)");
    FakeTools tools;
    SftpFixture f(shellServer(tools), nullptr);

    SECTION("a login shell at its prompt (Linux names it -bash): its folder, a name with spaces and non-ASCII") {
        tools.processes(kBase + " 4242  SSHD  4242 -bash\n");
        tools.cwd(4242, "/home/test/my projects/Ünï");
        CHECK(shellFolder(f) == Json{{"path", "/home/test/my projects/Ünï"}});
    }
    SECTION("a nested shell in front: the inner shell's folder") {
        tools.processes(kBase + " 4242  SSHD  4250 -bash\n 4250  4242  4250 zsh\n");
        tools.cwd(4242, "/home/test");
        tools.cwd(4250, "/tmp/inner");
        CHECK(shellFolder(f) == Json{{"path", "/tmp/inner"}});
    }
    SECTION("macOS: comm is a path, no /proc, the folder comes from lsof") {
        tools.processes(kBase + " 4242  SSHD  4242 /bin/zsh\n");
        tools.lsof(4242, "/Users/test/Mac Folder");
        CHECK(shellFolder(f) == Json{{"path", "/Users/test/Mac Folder"}});
    }
    SECTION("a program in front of the shell: mc") {
        tools.processes(kBase + " 4242  SSHD  4260 -bash\n 4260  4242  4260 mc\n");
        tools.cwd(4242, "/home/test");
        tools.cwd(4260, "/home/test/mc-folder");
        CHECK(shellFolder(f) == Json{{"reason", "mc is running in the terminal"}});
    }
    SECTION("a program in front of the shell: sudo") {
        tools.processes(kBase + " 4242  SSHD  4270 bash\n 4270  4242  4270 sudo\n 4271  4270  4270 bash\n");
        tools.cwd(4242, "/home/test");
        CHECK(shellFolder(f) == Json{{"reason", "sudo is running in the terminal"}});
    }
    SECTION("no terminal, and two terminals") {
        tools.processes(kBase);
        CHECK(shellFolder(f) == Json{{"reason", "no terminal on this connection"}});
        tools.processes(kBase + " 4242  SSHD  4242 bash\n 4243  SSHD  4243 bash\n");
        CHECK(shellFolder(f) == Json{{"reason", "2 terminals on this connection"}});
    }
    SECTION("a terminal of another connection does not count") {
        tools.processes(kBase + " 4242  SSHD  4242 bash\n 5000   880    -1 sshd-session\n 5001  5000  5001 bash\n");
        tools.cwd(4242, "/srv");
        CHECK(shellFolder(f) == Json{{"path", "/srv"}});
    }
    SECTION("the program in front is gone") {
        tools.processes(kBase + " 4242  SSHD  4999 bash\n");
        CHECK(shellFolder(f) == Json{{"reason", "can't tell which program is in front of the terminal"}});
    }
    SECTION("the folder can't be read, or was deleted") {
        tools.processes(kBase + " 4242  SSHD  4242 bash\n");
        CHECK(shellFolder(f) == Json{{"reason", "can't read the shell's folder"}});
        tools.cwd(4242, "/home/test/gone (deleted)");
        CHECK(shellFolder(f) == Json{{"reason", "the shell's folder was deleted"}});
    }
    SECTION("ps without the needed columns (BusyBox)") {
        tools.processes(kBase);
        tools.psFails();
        CHECK(shellFolder(f) == Json{{"reason", "the server's ps can't list the terminal's processes"}});
    }
}

TEST_CASE("shell folder: the connection's event log names the folder or the reason", "[shellfolder][ssh]") {
    if (posixShell().empty()) SKIP("no POSIX shell is installed (Windows: Git for Windows)");
    FakeTools tools;
    SftpFixture f(shellServer(tools), nullptr);
    tools.processes(kBase + " 4242  SSHD  4242 bash\n");
    tools.cwd(4242, "/var/www");
    CHECK(shellFolder(f) == Json{{"path", "/var/www"}});
    tools.processes(kBase + " 4242  SSHD  4260 bash\n 4260  4242  4260 vim\n");
    CHECK(shellFolder(f) == Json{{"reason", "vim is running in the terminal"}});

    const Json log = f.h.invoke("conn:eventLog", Json::array({f.connId}));
    auto has = [&](const std::string& message) {
        for (const auto& e : log)
            if (e["message"] == message) return true;
        return false;
    };
    CHECK(has("Terminal folder: /var/www"));
    CHECK(has("Terminal folder not known: vim is running in the terminal"));
}

TEST_CASE("shell folder: servers that can't answer give a reason, not an error", "[shellfolder][ssh]") {
    SECTION("no POSIX shell: the built-in exec of the test server knows no such command") {
        SftpFixture f({}, nullptr);
        CHECK(shellFolder(f) == Json{{"reason", "the server didn't run the check (no POSIX shell?)"}});
    }
    SECTION("exec refused (sftp-only accounts, ForceCommand)") {
        TestSshServerOptions o;
        o.refuseExec = true;
        SftpFixture f(o, nullptr);
        const Json r = shellFolder(f);
        REQUIRE(r.contains("reason"));
        CHECK(startsWith(r["reason"].get<std::string>(), "The server refused to run a command"));
        CHECK_FALSE(r.contains("path"));
    }
    SECTION("no answer in time (a slow ~/.bashrc): the wait ends after 2 s") {
        if (posixShell().empty()) SKIP("no POSIX shell is installed (Windows: Git for Windows)");
        TestSshServerOptions o;
        o.execShell = posixShell();
        o.execPrefix = "sleep 6; ";
        SftpFixture f(o, nullptr);
        const auto start = std::chrono::steady_clock::now();
        CHECK(shellFolder(f) == Json{{"reason", "no answer within 2 s"}});
        const auto took = std::chrono::steady_clock::now() - start;
        CHECK(took >= 1900ms);
        CHECK(took < 5s);
        // The connection still works.
        CHECK(f.h.invoke("sftp:open", Json::array({f.connId, Json::object()})).contains("sftpId"));
    }
    SECTION("an unknown connection") {
        SftpFixture f({}, nullptr);
        CHECK(f.h.invoke("sftp:shellFolder", Json::array({"no-such-conn"})) == Json{{"reason", "not connected"}});
    }
}
