// platform/win/sys/ElevatedPty.h: administrator terminals, without the administrator prompt (nobody could answer it
// here). The helper runs on a thread of this process, or as a program that isn't the helper.
#include "PtyHarness.h"
#include "Scratch.h"
#include "platform/detail/WinApi.h"
#include "platform/sys/Fs.h"
#include "platform/win/sys/ElevatedPty.h"

#include <catch2/catch_test_macros.hpp>

#include <atomic>
#include <chrono>
#include <string>
#include <thread>

using namespace st;
using namespace st::sys::pty;
using namespace std::chrono_literals;
using st::test::PtyRun;
using st::test::Scratch;

namespace {

/** Runs the helper on a thread of this process while it lives; waits for it at the end. */
struct HelperThread {
    std::thread thread;
    std::atomic<int> result{-1};
    std::wstring pipe;

    HelperThread() {
        setHelperLauncherForTests([this](const std::wstring& name, std::string&) -> void* {
            pipe = name;
            thread = std::thread([this, name] { result = runAdminTerminalHelper(name); });
            return OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, GetCurrentProcessId());
        });
    }
    ~HelperThread() {
        setHelperLauncherForTests({});
        if (thread.joinable()) thread.join();
    }
};

Options admin(const std::string& args, const Scratch& tmp) {
    Options o;
    o.command = "cmd.exe /d " + args;
    o.startDir = sys::fromPath(tmp.path());
    o.elevated = true;
    return o;
}

}  // namespace

#define SKIP_WHEN_ELEVATED() \
    if (elevation() != Elevation::Prompt) SKIP("this process is elevated: terminals need no helper")

TEST_CASE("admin terminal: output, input, size, environment, start folder and exit code", "[platform][pty][admin]") {
    SKIP_WHEN_ELEVATED();
    Scratch tmp;
    const auto dir = tmp.path() / sys::toPath("папка ünï");
    std::filesystem::create_directories(dir);
    HelperThread helper;
    Options o = admin("/q /k", tmp);
    o.startDir = sys::fromPath(dir);
    o.environment = {{"ST_PTY_TEST", "value-42"}};
    PtyRun run;
    REQUIRE(run.start(o));
    run.pty().write("echo [%ST_PTY_TEST%]\r");
    REQUIRE(run.waitFor("[value-42]"));
    run.pty().write("cd\r");
    REQUIRE(run.waitFor("папка ünï"));
    run.pty().resize(117, 31);
    std::this_thread::sleep_for(300ms);
    run.pty().write("mode con\r");
    REQUIRE(run.waitFor("117"));
    run.pty().write("exit 5\r");
    REQUIRE(run.finish().code == 5);
    REQUIRE(run.outputEnded());
    helper.thread.join();
    REQUIRE(helper.result == 0);
}

TEST_CASE("admin terminal: a lot of output arrives as from a normal terminal, whole before the end", "[platform][pty][admin]") {
    SKIP_WHEN_ELEVATED();
    Scratch tmp;
    HelperThread helper;
    for (const bool elevated : {false, true}) {
        INFO("elevated: " << elevated);
        PtyRun run;
        Options o = admin("/q /c \"(for /l %i in (1,1,3000) do @echo line-%i-of-many)& echo the-last-line& exit 7\"", tmp);
        o.elevated = elevated;
        REQUIRE(run.start(o));
        REQUIRE(run.finish().code == 7);
        REQUIRE(run.outputEnded());
        CAPTURE(run.output().substr(run.output().size() > 300 ? run.output().size() - 300 : 0));
        REQUIRE(run.output().find("line-3000-of-many") != std::string::npos);
        REQUIRE(run.output().find("the-last-line") != std::string::npos);
    }
}

TEST_CASE("admin terminal: closing it ends the program and the helper", "[platform][pty][admin]") {
    SKIP_WHEN_ELEVATED();
    Scratch tmp;
    HelperThread helper;
    PtyRun run;
    REQUIRE(run.start(admin("/c \"echo started& ping -n 60 127.0.0.1 >nul\"", tmp)));
    REQUIRE(run.waitFor("started"));
    const auto t0 = std::chrono::steady_clock::now();
    run.pty().kill();
    run.finish();
    helper.thread.join();
    REQUIRE(std::chrono::steady_clock::now() - t0 < 10s);
    REQUIRE(helper.result == 0);
}

TEST_CASE("admin terminal: a missing program or folder is a readable error", "[platform][pty][admin]") {
    SKIP_WHEN_ELEVATED();
    Scratch tmp;
    HelperThread helper;
    PtyRun run;
    Options o = admin("", tmp);
    o.command = "no-such-program-here.exe";
    REQUIRE_FALSE(run.start(o));
    REQUIRE(run.error().find("Cannot start \"no-such-program-here.exe\"") != std::string::npos);
}

TEST_CASE("admin terminal: the prompt declined, or the wait for it cancelled", "[platform][pty][admin]") {
    SKIP_WHEN_ELEVATED();
    Scratch tmp;
    setHelperLauncherForTests([](const std::wstring&, std::string& error) -> void* {
        error = "The administrator prompt was declined";
        return nullptr;
    });
    {
        PtyRun run;
        REQUIRE_FALSE(run.start(admin("/k", tmp)));
        REQUIRE(run.error() == "The administrator prompt was declined");
    }
    // Nobody answers for 3 seconds; the terminal is closed after 300 ms.
    setHelperLauncherForTests([](const std::wstring&, std::string&) -> void* {
        std::this_thread::sleep_for(3s);
        return nullptr;
    });
    {
        const auto t0 = std::chrono::steady_clock::now();
        Options o = admin("/k", tmp);
        o.cancelled = [t0] { return std::chrono::steady_clock::now() - t0 > 300ms; };
        PtyRun run;
        REQUIRE_FALSE(run.start(o));
        REQUIRE(run.error() == "Cancelled");
        REQUIRE(std::chrono::steady_clock::now() - t0 < 2s);
    }
    setHelperLauncherForTests({});
}

TEST_CASE("admin terminal: only the helper that was started is let in", "[platform][pty][admin]") {
    SKIP_WHEN_ELEVATED();
    Scratch tmp;
    // "The helper" is cmd.exe, and another process (this one) connects to the pipe before it.
    std::wstring pipe;
    HANDLE intruder = INVALID_HANDLE_VALUE;
    setHelperLauncherForTests([&](const std::wstring& name, std::string&) -> void* {
        pipe = name;
        intruder = CreateFileW(name.c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, 0, nullptr);
        wchar_t cmdline[] = L"cmd.exe /d /c ping -n 5 127.0.0.1 >nul";
        STARTUPINFOW si{};
        si.cb = sizeof si;
        PROCESS_INFORMATION pi{};
        if (!CreateProcessW(nullptr, cmdline, nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) return nullptr;
        CloseHandle(pi.hThread);
        return pi.hProcess;
    });
    PtyRun run;
    const bool started = run.start(admin("/k", tmp));
    setHelperLauncherForTests({});
    REQUIRE(intruder != INVALID_HANDLE_VALUE);
    CloseHandle(intruder);
    REQUIRE_FALSE(started);
    REQUIRE(run.error().find("Something else than") != std::string::npos);
}

TEST_CASE("admin terminal: the real pipe is closed to programs without administrator rights", "[platform][pty][admin]") {
    SKIP_WHEN_ELEVATED();
    REQUIRE(adminPipeRefusesThisUser());
}

TEST_CASE("admin terminal: the helper refuses a pipe that isn't SSHTermaq's", "[platform][pty][admin]") {
    REQUIRE(runAdminTerminalHelper(L"\\\\.\\pipe\\st-no-such-pipe") == 2);
}
