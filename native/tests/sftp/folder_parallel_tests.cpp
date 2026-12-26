// Folders with several files at once (RemoteFs::parallel, SftpPipe): the same result as one after another, how many
// files are under way, the gain on a far-away server, questions, errors, cancelling, and servers that allow no second
// channel.
#include "SftpFixture.h"

#include "sftp/SftpPipe.h"
#include "sftp/SftpUtil.h"

#include <catch2/catch_test_macros.hpp>

#include <iterator>
#include <map>
#include <thread>

using namespace st;
using namespace st::test;
using namespace std::chrono_literals;
namespace fs = std::filesystem;

namespace {

std::string content(size_t n, unsigned seed) {
    std::string s(n, '\0');
    for (size_t i = 0; i < n; ++i) s[i] = static_cast<char>((i * 131 + i / 251 + seed) & 0xff);
    return s;
}

Json filesAtOnce(int n) { return Json{{"filesAtOnce", n}}; }

TestSshServerOptions farAway(int ms) {
    TestSshServerOptions o;
    o.sftpDelayMs = ms;
    return o;
}

/** Relative path -> content of every file below `dir` (and "path/" for every folder). */
std::map<std::string, std::string> tree(const fs::path& dir) {
    std::map<std::string, std::string> out;
    for (const auto& e : fs::recursive_directory_iterator(dir)) {
        const std::string rel = u8(fs::relative(e.path(), dir));
        if (e.is_directory()) out[rel + "/"];
        else out[rel] = slurp(e.path());
    }
    return out;
}

/** Folders in three levels, empty files and folders, sizes around one request, one file of several requests. */
void makeTree(const fs::path& dir) {
    fs::create_directories(dir / "a" / "b" / "c");
    fs::create_directories(dir / "empty folder");
    unsigned seed = 0;
    for (const fs::path& d : {dir, dir / "a", dir / "a" / "b", dir / "a" / "b" / "c"}) {
        for (size_t size : {size_t{0}, size_t{1}, size_t{1000}, size_t{32767}, size_t{32768}, size_t{32769}, size_t{200000}})
            spit(d / ("f" + std::to_string(size) + ".bin"), content(size, ++seed));
    }
    spit(dir / "a" / "several requests.bin", content(3 * 1024 * 1024 + 5, 99));
}

size_t partials(const fs::path& dir) {
    size_t n = 0;
    for (const auto& [name, text] : tree(dir)) n += name.find(".st-partial") != std::string::npos ? 1 : 0;
    return n;
}

}  // namespace

TEST_CASE("folder, several files at once: the same files as one after another", "[sftp][transfer][parallel]") {
    for (int n : {1, 4, 8}) {
        SECTION(std::to_string(n) + " at once") {
            SftpFixture f({}, filesAtOnce(n));
            const fs::path r = f.remoteRoot.path(), l = f.local.path();
            makeTree(r / "tree");
            setMtime(r / "tree" / "a" / "f1000.bin", 1700000000);

            Json p = f.waitDone(f.download("/tree", l));
            CHECK(p["state"] == "done");
            CHECK(p["filesDone"] == 29);
            CHECK(p["filesTotal"] == 29);
            CHECK(p["transferred"] == p["total"]);
            CHECK(tree(l / "tree") == tree(r / "tree"));
            CHECK(mtimeOf(l / "tree" / "a" / "f1000.bin") == 1700000000);

            fs::rename(l / "tree", l / "back");
            p = f.waitDone(f.upload(l / "back", "/"));
            CHECK(p["state"] == "done");
            CHECK(p["filesDone"] == 29);
            CHECK(p["transferred"] == p["total"]);
            CHECK(tree(r / "back") == tree(r / "tree"));
            CHECK(mtimeOf(r / "back" / "a" / "f1000.bin") == 1700000000);

            p = f.waitDone(f.download("/tree", l / "moved", Json{{"move", true}}));
            CHECK(p["state"] == "done");
            CHECK(tree(l / "moved" / "tree") == tree(r / "back"));
            CHECK_FALSE(fs::exists(r / "tree"));

            const auto subsystems = f.server->events();
            CHECK(std::count(subsystems.begin(), subsystems.end(), "subsystem:sftp") == (n == 1 ? 1 : 2));
        }
    }
}

TEST_CASE("folder, several files at once: how many, and the gain on a far-away server", "[sftp][transfer][parallel]") {
    constexpr int kFiles = 60;
    auto run = [&](int n, bool upload) {
        SftpFixture f(farAway(25), filesAtOnce(n));
        const fs::path dir = (upload ? f.local.path() : f.remoteRoot.path()) / "many";
        fs::create_directories(dir);
        for (int i = 0; i < kFiles; ++i) spit(dir / (std::to_string(i) + ".txt"), "file " + std::to_string(i));
        const auto start = std::chrono::steady_clock::now();
        const Json p = f.waitDone(upload ? f.upload(dir, "/") : f.download("/many", f.local.path()));
        const auto took = std::chrono::steady_clock::now() - start;
        CHECK(p["state"] == "done");
        CHECK(p["filesDone"] == kFiles);
        CHECK(tree(f.remoteRoot.path() / "many") == tree(f.local.path() / "many"));
        CHECK(f.server->peakOpenFiles() <= static_cast<size_t>(n));
        if (n > 1) CHECK(f.server->peakOpenFiles() > 1);
        const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(took).count();
        WARN((upload ? "upload, " : "download, ") << n << " at once, 25 ms away: " << ms << " ms for " << kFiles << " files");
        return ms;
    };
    for (bool upload : {false, true}) {
        const auto one = run(1, upload);
        const auto four = run(4, upload);
        CHECK(four * 3 < one);
    }
}

TEST_CASE("folder, several files at once: the server's answers", "[sftp][transfer][parallel]") {
    SECTION("no second channel: one after another on the first") {
        TestSshServerOptions so;
        so.maxSftpChannels = 1;
        SftpFixture f(so, filesAtOnce(4));
        makeTree(f.remoteRoot.path() / "tree");
        CHECK(f.waitDone(f.download("/tree", f.local.path()))["state"] == "done");
        CHECK(tree(f.local.path() / "tree") == tree(f.remoteRoot.path() / "tree"));
        CHECK(f.server->peakOpenFiles() == 1);
    }
    SECTION("reads that return less than asked for") {
        TestSshServerOptions so;
        so.sftpMaxRead = 10000;
        SftpFixture f(so, filesAtOnce(4));
        makeTree(f.remoteRoot.path() / "tree");
        CHECK(f.waitDone(f.download("/tree", f.local.path()))["state"] == "done");
        CHECK(tree(f.local.path() / "tree") == tree(f.remoteRoot.path() / "tree"));
    }
    SECTION("the connection goes away: an error soon") {
        SftpFixture f(farAway(40), filesAtOnce(4));
        fs::create_directories(f.remoteRoot.path() / "many");
        for (int i = 0; i < 200; ++i) spit(f.remoteRoot.path() / "many" / std::to_string(i), "x");
        const std::string tid = f.download("/many", f.local.path());
        REQUIRE(f.h.waitEvent([&](const Json& e) { return e["ch"] == "sftp:onProgress" && e["args"][0].value("filesDone", 0) > 3; }));
        f.server->stop();
        const std::string state = f.waitDone(tid, 20s)["state"];
        CHECK((state == "error" || state == "cancelled"));
    }
}

TEST_CASE("folder, several files at once: OpenSSH's own sftp-server", "[sftp][transfer][parallel][openssh]") {
    TestSshServerOptions so;
    so.execShell = posixShell();
    if (so.execShell.empty()) SKIP("no shell (Windows: Git for Windows)");
    // Git for Windows, macOS, Linux; exit 97 when it is in none of them.
    so.sftpCommand = "for p in /usr/lib/ssh /usr/libexec /usr/lib/openssh; do [ -x $p/sftp-server ] && exec $p/sftp-server; done; exit 97";
    SftpFixture f(so, filesAtOnce(4));
    const fs::path r = f.remoteRoot.path(), l = f.local.path();
    const std::string home = f.opened["home"];
    makeTree(r / "tree");
    spit(r / "tree" / "имя с пробелом.txt", "name");
    setMtime(r / "tree" / "a" / "f1000.bin", 1700000000);

    Json p = f.waitDone(f.download(home + "/tree", l));
    INFO(p.dump());
    CHECK(p["state"] == "done");
    CHECK(tree(l / "tree") == tree(r / "tree"));
    CHECK(mtimeOf(l / "tree" / "a" / "f1000.bin") == 1700000000);

    fs::rename(l / "tree", l / "back");
    CHECK(f.waitDone(f.upload(l / "back", home))["state"] == "done");
    CHECK(tree(r / "back") == tree(r / "tree"));
    CHECK(mtimeOf(r / "back" / "a" / "f1000.bin") == 1700000000);
    // Over files that exist, and moved away again.
    CHECK(f.waitDone(f.upload(l / "back", home, Json{{"conflict", "overwrite"}}))["filesDone"] == 30);
    CHECK(f.waitDone(f.download(home + "/back", l / "moved", Json{{"move", true}}))["state"] == "done");
    CHECK(tree(l / "moved" / "back") == tree(r / "tree"));
    CHECK_FALSE(fs::exists(r / "back"));
    const auto events = f.server->events();
    CHECK(std::count(events.begin(), events.end(), "subsystem:sftp") == 2);  // the second channel was in use
}

TEST_CASE("folder, several files at once: files that exist", "[sftp][transfer][parallel]") {
    SftpFixture f(farAway(5), filesAtOnce(4));
    const fs::path r = f.remoteRoot.path(), l = f.local.path();
    fs::create_directories(r / "dir");
    fs::create_directories(l / "dir");
    for (int i = 0; i < 12; ++i) spit(r / "dir" / ("f" + std::to_string(i)), "new " + std::to_string(i));

    SECTION("one question at a time, while the other files go on") {
        spit(l / "dir" / "f0", "old");
        spit(l / "dir" / "f1", "old");
        const std::string tid = f.download("/dir", l);
        const Json first = f.waitConflict(1);
        REQUIRE(f.h.waitEvent([&](const Json& e) { return e["ch"] == "sftp:onProgress" && e["args"][0].value("filesDone", 0) >= 5; }));
        std::this_thread::sleep_for(300ms);
        CHECK(f.h.eventsOn("sftp:onConflict").size() == 1);
        f.resolve(first, "skip");
        f.resolve(f.waitConflict(2), "overwrite");
        const Json p = f.waitDone(tid);
        CHECK(p["state"] == "done");
        CHECK(p["skipped"] == 1);
        CHECK(p["filesDone"] == 12);
        const bool firstSkipped = first["name"] == "f0";
        CHECK(slurp(l / "dir" / "f0") == (firstSkipped ? "old" : "new 0"));
        CHECK(slurp(l / "dir" / "f1") == (firstSkipped ? "new 1" : "old"));
    }
    SECTION("\"for all\" answers the files that wait, too") {
        for (int i = 0; i < 12; ++i) spit(l / "dir" / ("f" + std::to_string(i)), "old");
        const std::string tid = f.download("/dir", l);
        f.resolve(f.waitConflict(), "overwrite", true);
        CHECK(f.waitDone(tid)["state"] == "done");
        CHECK(f.h.eventsOn("sftp:onConflict").size() == 1);
        CHECK(tree(l / "dir") == tree(r / "dir"));
    }
    SECTION("a new name never hits another file of the folder") {
        // "f (1)" is in the folder itself: "f" must not be renamed to it, whichever comes first.
        spit(r / "dir" / "f", "plain");
        spit(r / "dir" / "f (1)", "numbered");
        spit(l / "dir" / "f", "mine");
        CHECK(f.waitDone(f.download("/dir", l, Json{{"conflict", "rename"}}))["state"] == "done");
        CHECK(slurp(l / "dir" / "f") == "mine");
        CHECK(slurp(l / "dir" / "f (1)") == "numbered");
        CHECK(slurp(l / "dir" / "f (2)") == "plain");

        spit(l / "dir" / "f (2)", "plain");
        fs::rename(r / "dir", r / "other");
        fs::create_directories(r / "dir");
        spit(r / "dir" / "f", "server's");
        CHECK(f.waitDone(f.upload(l / "dir", "/", Json{{"conflict", "rename"}}))["state"] == "done");
        CHECK(slurp(r / "dir" / "f") == "server's");
        CHECK(slurp(r / "dir" / "f (1)") == "numbered");
        CHECK(slurp(r / "dir" / "f (2)") == "plain");
        CHECK(slurp(r / "dir" / "f (3)") == "mine");
    }
}

TEST_CASE("folder, several files at once: errors and cancelling", "[sftp][transfer][parallel]") {
    SftpFixture f(farAway(20), filesAtOnce(4));
    const fs::path r = f.remoteRoot.path(), l = f.local.path();
    fs::create_directories(r / "dir");
    for (int i = 0; i < 100; ++i) spit(r / "dir" / ("f" + std::to_string(1000 + i)), content(50000, static_cast<unsigned>(i)));

    SECTION("the first error stops the folder, with nothing half done") {
        // A folder where the 11th file should go. The server lists the folder in the file system's order, which is by name
        // on NTFS but not on APFS.
        fs::create_directories(l / "dir" / std::next(fs::directory_iterator(r / "dir"), 10)->path().filename());
        const Json p = f.waitDone(f.download("/dir", l));
        CHECK(p["state"] == "error");
        CHECK(p["error"].get<std::string>().find("is a folder") != std::string::npos);
        CHECK(p["filesDone"] < 30);
        CHECK(partials(l) == 0);
    }
    SECTION("cancelling a download: whole files only") {
        const std::string tid = f.download("/dir", l);
        REQUIRE(f.h.waitEvent([&](const Json& e) { return e["ch"] == "sftp:onProgress" && e["args"][0].value("filesDone", 0) > 5; }));
        f.h.send("sftp:cancelTransfer", Json::array({tid}));
        CHECK(f.waitDone(tid, 5s)["state"] == "cancelled");
        const auto got = tree(l / "dir"), all = tree(r / "dir");
        CHECK(got.size() < all.size());
        for (const auto& [name, text] : got) CHECK(text == all.at(name));
    }
    SECTION("cancelling an upload: whole files only, and the next one works") {
        fs::copy(r / "dir", l / "up");
        const std::string tid = f.upload(l / "up", "/");
        REQUIRE(f.h.waitEvent([&](const Json& e) { return e["ch"] == "sftp:onProgress" && e["args"][0].value("filesDone", 0) > 5; }));
        f.h.send("sftp:cancelTransfer", Json::array({tid}));
        CHECK(f.waitDone(tid, 5s)["state"] == "cancelled");
        const auto got = tree(r / "up"), all = tree(l / "up");
        CHECK(got.size() < all.size());
        for (const auto& [name, text] : got) CHECK(text == all.at(name));

        CHECK(f.waitDone(f.upload(l / "up", "/", Json{{"conflict", "overwrite"}}))["state"] == "done");
        CHECK(tree(r / "up") == all);
    }
    SECTION("closing the session while a folder is under way") {
        const std::string tid = f.download("/dir", l);
        REQUIRE(f.h.waitEvent([&](const Json& e) { return e["ch"] == "sftp:onProgress" && e["args"][0].value("filesDone", 0) > 5; }));
        f.h.send("sftp:close", Json::array({f.id}));
        f.id.clear();
        CHECK(f.waitDone(tid, 5s)["state"] == "cancelled");
        CHECK(partials(l) == 0);
    }
}

TEST_CASE("the second channel closed while its connection goes away", "[sftp][transfer][parallel]") {
    // The pipe's last owner lets go on one thread while the connection thread ends: at every moment of it, by the delay.
    for (int i = 0; i < 40; ++i) {
        SftpFixture f({}, Json(nullptr));
        std::weak_ptr<Transport> transport = f.sessions->transport(f.connId);
        auto pipe = sftpimpl::openSftpPipe(transport);
        CHECK(sftpimpl::pipeAlive(*pipe));
        std::thread closer([&] { f.sessions->close(f.connId); });
        std::this_thread::sleep_for(std::chrono::microseconds(i % 20 * 50));
        sftpimpl::closePipe(*pipe);
        if (i >= 20) {  // let go exactly when nobody can reach the connection any more
            const auto until = std::chrono::steady_clock::now() + 5s;
            while (!transport.expired() && std::chrono::steady_clock::now() < until) std::this_thread::yield();
        }
        pipe.reset();
        closer.join();
    }
}
