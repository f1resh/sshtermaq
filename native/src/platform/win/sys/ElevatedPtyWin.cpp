// Administrator terminals (ElevatedPty.h): the app's end and the helper's end of the pipe.
//
// Messages, both ways: 1 byte type, 4 bytes length (little endian, as every Windows PC has it), the payload.
//   app -> helper: Start (the options), Input (bytes), Resize (cols, rows)
//   helper -> app: Started (1 byte: elevated), Failed (why), Output (bytes), Exit (exit code)
// The app ends the terminal by closing the pipe; the helper then ends the program and everything it started.
#include "platform/win/sys/ElevatedPty.h"

#include "platform/detail/WinApi.h"
#include "platform/sys/Errors.h"
#include "platform/win/sys/WinText.h"

#include <objbase.h>
#include <sddl.h>
#include <shellapi.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstring>
#include <mutex>
#include <optional>
#include <thread>
#include <utility>
#include <vector>

namespace st::sys::pty {

namespace {

using Clock = std::chrono::steady_clock;

enum class Msg : std::uint8_t { Start = 1, Input, Resize, Started = 16, Failed, Output, Exit };

constexpr std::uint32_t kMaxMessage = 4u << 20;
constexpr std::size_t kChunk = 64 * 1024;
constexpr auto kHelperStartTimeout = std::chrono::seconds(30);

/** A kernel handle that closes itself. */
class Handle {
public:
    Handle() = default;
    explicit Handle(HANDLE h) : h_(h == INVALID_HANDLE_VALUE ? nullptr : h) {}
    ~Handle() { reset(); }
    Handle(Handle&& o) noexcept : h_(std::exchange(o.h_, nullptr)) {}
    Handle& operator=(Handle&& o) noexcept {
        if (this != &o) {
            reset();
            h_ = std::exchange(o.h_, nullptr);
        }
        return *this;
    }
    void reset() {
        if (h_) CloseHandle(h_);
        h_ = nullptr;
    }
    HANDLE get() const { return h_; }
    explicit operator bool() const { return h_ != nullptr; }

private:
    HANDLE h_ = nullptr;
};

Handle newEvent() { return Handle(CreateEventW(nullptr, TRUE, FALSE, nullptr)); }

struct Message {
    Msg type{};
    std::string data;
};

/** One end of the pipe. receive() from one thread, send() from any; stop() makes both return at once, for good. */
class Channel {
public:
    void open(Handle pipe) { pipe_ = std::move(pipe); }
    HANDLE pipe() const { return pipe_.get(); }
    HANDLE stopEvent() const { return stop_.get(); }
    void stop() { SetEvent(stop_.get()); }

    /** False when the other end is gone, after stop(), on nonsense, or when nothing came within `timeoutMs`. */
    bool receive(Message& m, DWORD timeoutMs = INFINITE) {
        unsigned char head[5];
        if (!transfer(true, head, sizeof head, readEvent_, timeoutMs)) return false;
        std::uint32_t size = 0;
        std::memcpy(&size, head + 1, sizeof size);
        if (size > kMaxMessage) return false;
        m.type = static_cast<Msg>(head[0]);
        m.data.resize(size);
        return size == 0 || transfer(true, m.data.data(), size, readEvent_, timeoutMs);
    }

    /** Sends all of `data`, in several messages when it is long. After a timeout the pipe is of no more use. */
    bool send(Msg type, std::string_view data, DWORD timeoutMs = INFINITE) {
        std::lock_guard lock(sendMutex_);
        do {
            const std::string_view part = type == Msg::Start ? data : data.substr(0, kChunk);
            data.remove_prefix(part.size());
            std::string buf(5, '\0');
            buf[0] = static_cast<char>(type);
            const auto size = static_cast<std::uint32_t>(part.size());
            std::memcpy(buf.data() + 1, &size, sizeof size);
            buf += part;
            if (!transfer(false, buf.data(), buf.size(), writeEvent_, timeoutMs)) return false;
        } while (!data.empty());
        return true;
    }

private:
    bool transfer(bool reading, void* buf, std::size_t size, const Handle& event, DWORD timeoutMs) {
        auto* p = static_cast<char*>(buf);
        while (size > 0) {
            if (WaitForSingleObject(stop_.get(), 0) == WAIT_OBJECT_0) return false;
            OVERLAPPED ov{};
            ov.hEvent = event.get();
            ResetEvent(ov.hEvent);
            const DWORD want = static_cast<DWORD>(size);
            const BOOL ok = reading ? ReadFile(pipe_.get(), p, want, nullptr, &ov) : WriteFile(pipe_.get(), p, want, nullptr, &ov);
            if (!ok && GetLastError() != ERROR_IO_PENDING) return false;
            const HANDLE waits[] = {ov.hEvent, stop_.get()};
            const bool finished = WaitForMultipleObjects(2, waits, FALSE, timeoutMs) == WAIT_OBJECT_0;
            if (!finished) CancelIoEx(pipe_.get(), &ov);
            DWORD done = 0;
            // Waits for the cancelled request too: `buf` and `ov` must not go away under it.
            if (!GetOverlappedResult(pipe_.get(), &ov, &done, TRUE) || !finished || done == 0) return false;
            p += done;
            size -= done;
        }
        return true;
    }

    Handle pipe_;
    Handle stop_ = newEvent(), readEvent_ = newEvent(), writeEvent_ = newEvent();
    std::mutex sendMutex_;
};

// ------------------------------------------------------------------------------------------------- payloads ---

void putInt(std::string& out, std::int32_t v) { out.append(reinterpret_cast<const char*>(&v), sizeof v); }
void putText(std::string& out, std::string_view s) {
    putInt(out, static_cast<std::int32_t>(s.size()));
    out += s;
}

struct Reader {
    std::string_view in;
    bool ok = true;
    std::int32_t integer() {
        std::int32_t v = 0;
        if (in.size() < sizeof v) return ok = false, 0;
        std::memcpy(&v, in.data(), sizeof v);
        in.remove_prefix(sizeof v);
        return v;
    }
    std::string text() {
        const std::int32_t n = integer();
        if (!ok || n < 0 || static_cast<std::size_t>(n) > in.size()) return ok = false, std::string();
        std::string s(in.substr(0, static_cast<std::size_t>(n)));
        in.remove_prefix(static_cast<std::size_t>(n));
        return s;
    }
};

std::string encode(const Options& o) {
    std::string out;
    putText(out, o.command);
    putText(out, o.startDir);
    putInt(out, o.cols);
    putInt(out, o.rows);
    putInt(out, static_cast<std::int32_t>(o.environment.size()));
    for (const auto& [k, v] : o.environment) {
        putText(out, k);
        putText(out, v);
    }
    return out;
}

bool decode(std::string_view data, Options& o) {
    Reader r{data};
    o.command = r.text();
    o.startDir = r.text();
    o.cols = r.integer();
    o.rows = r.integer();
    for (std::int32_t n = r.integer(); r.ok && n > 0; --n) {
        std::string k = r.text();
        o.environment.emplace_back(std::move(k), r.text());
    }
    return r.ok && r.in.empty();
}

// ------------------------------------------------------------------------------------------------- processes ---

bool thisProcessElevated() {
    HANDLE token = nullptr;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) return false;
    const Handle guard(token);
    TOKEN_ELEVATION e{};
    DWORD size = 0;
    return GetTokenInformation(token, TokenElevation, &e, sizeof e, &size) && e.TokenIsElevated;
}

std::wstring imageOf(HANDLE process) {
    std::wstring path(32768, L'\0');
    DWORD size = static_cast<DWORD>(path.size());
    if (!QueryFullProcessImageNameW(process, 0, path.data(), &size)) return {};
    path.resize(size);
    return path;
}

std::mutex launcherMutex;
HelperLauncher testLauncher;  // empty: the administrator prompt

HelperLauncher currentTestLauncher() {
    std::lock_guard lock(launcherMutex);
    return testLauncher;
}

/** Shows Windows' administrator prompt and starts this executable as the helper. Blocks until it is answered. */
void* launchThroughPrompt(const std::wstring& pipeName, std::string& error) {
    const HRESULT com = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    const std::wstring exe = imageOf(GetCurrentProcess());
    const std::wstring args = std::wstring(kAdminTerminalSwitch) + L" " + pipeName;
    SHELLEXECUTEINFOW info{};
    info.cbSize = sizeof info;
    info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI;
    // With our window as the owner the prompt comes to the front instead of blinking in the taskbar.
    const HWND front = GetForegroundWindow();
    DWORD pid = 0;
    if (front && GetWindowThreadProcessId(front, &pid) && pid == GetCurrentProcessId()) info.hwnd = front;
    info.lpVerb = L"runas";
    info.lpFile = exe.c_str();
    info.lpParameters = args.c_str();
    info.nShow = SW_HIDE;
    void* process = nullptr;
    if (exe.empty()) {
        error = "Cannot find this program's own file";
    } else if (ShellExecuteExW(&info) && info.hProcess) {
        process = info.hProcess;
    } else {
        const DWORD e = GetLastError();
        error = e == ERROR_CANCELLED ? "The administrator prompt was declined"
                                     : "Cannot start the administrator terminal: " + errorMessage(e);
    }
    if (SUCCEEDED(com)) CoUninitialize();
    return process;
}

/** The prompt's answer, for a start() that may not wait for it any more (Windows offers no way to take it back). */
struct Launch {
    std::mutex mutex;
    std::condition_variable cv;
    bool done = false;
    Handle process;
    std::string error;
};

std::wstring newPipeName() {
    GUID id{};
    wchar_t text[64] = L"";
    if (FAILED(CoCreateGuid(&id)) || !StringFromGUID2(id, text, static_cast<int>(std::size(text)))) return {};
    return std::wstring(L"\\\\.\\pipe\\SSHTermaq-admin-") + text;
}

Handle createPipe(const std::wstring& name, bool forTests) {
    // BA: administrators. A normal program of an administrator has that group for denials only, so it can't open the
    // pipe. OW, for tests: the pipe's owner, this user.
    const wchar_t* sddl = forTests ? L"D:P(A;;GRGW;;;BA)(A;;GRGW;;;OW)" : L"D:P(A;;GRGW;;;BA)";
    PSECURITY_DESCRIPTOR sd = nullptr;
    if (name.empty() || !ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, SDDL_REVISION_1, &sd, nullptr)) return {};
    SECURITY_ATTRIBUTES sa{sizeof sa, sd, FALSE};
    Handle pipe(CreateNamedPipeW(name.c_str(), PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED | FILE_FLAG_FIRST_PIPE_INSTANCE,
                                 PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS, 1,
                                 static_cast<DWORD>(kChunk), static_cast<DWORD>(kChunk), 0, &sa));
    const DWORD e = GetLastError();
    LocalFree(sd);
    SetLastError(e);
    return pipe;
}

}  // namespace

void setHelperLauncherForTests(HelperLauncher launcher) {
    std::lock_guard lock(launcherMutex);
    testLauncher = std::move(launcher);
}

void* launchHelperWithoutPrompt(const std::wstring& pipeName, std::string& error) {
    const std::wstring exe = imageOf(GetCurrentProcess());
    std::wstring cmdline = L"\"" + exe + L"\" " + kAdminTerminalSwitch + L" " + pipeName;
    STARTUPINFOW si{};
    si.cb = sizeof si;
    PROCESS_INFORMATION pi{};
    if (!CreateProcessW(exe.c_str(), cmdline.data(), nullptr, nullptr, FALSE, 0, nullptr, nullptr, &si, &pi)) {
        error = "Cannot start the helper: " + lastErrorMessage();
        return nullptr;
    }
    CloseHandle(pi.hThread);
    return pi.hProcess;
}

bool adminPipeRefusesThisUser() {
    const std::wstring name = newPipeName();
    const Handle pipe = createPipe(name, false);
    if (!pipe) return false;
    const Handle mine(CreateFileW(name.c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, 0, nullptr));
    return !mine && GetLastError() == ERROR_ACCESS_DENIED;
}

Elevation elevation() {
    static const bool elevated = thisProcessElevated();
    return elevated ? Elevation::Always : Elevation::Prompt;
}

// --------------------------------------------------------------------------------------------- the app's end ---

struct ElevatedPty::Impl {
    Channel channel;
    Handle process;
    std::string rest;  // output received but not yet read (reader thread)
    std::mutex mutex;
    std::condition_variable cv;
    std::optional<ExitStatus> exit;
    std::optional<std::pair<int, int>> newSize;  // for the resizer: resize() comes from the UI thread, which must not wait
    std::thread resizer;

    void ended(ExitStatus st) {
        std::lock_guard lock(mutex);
        if (!exit) exit = st;
        cv.notify_all();
    }
};

ElevatedPty::ElevatedPty() : impl_(std::make_unique<Impl>()) {}
ElevatedPty::~ElevatedPty() {
    kill();
    if (impl_->resizer.joinable()) impl_->resizer.join();
}

bool ElevatedPty::start(const Options& o, std::string& error) {
    const auto cancelled = [&] {
        if (!o.cancelled || !o.cancelled()) return false;
        error = "Cancelled";
        return true;
    };
    const HelperLauncher forTests = currentTestLauncher();
    const std::wstring name = newPipeName();
    Handle pipe = createPipe(name, static_cast<bool>(forTests));
    if (!pipe) {
        error = "Cannot create the administrator terminal's pipe: " + lastErrorMessage();
        return false;
    }

    auto launch = std::make_shared<Launch>();
    std::thread([launch, name, forTests] {
        std::string why;
        Handle process(static_cast<HANDLE>(forTests ? forTests(name, why) : launchThroughPrompt(name, why)));
        std::lock_guard lock(launch->mutex);
        launch->process = std::move(process);
        launch->error = why;
        launch->done = true;
        launch->cv.notify_all();
    }).detach();
    {
        std::unique_lock lock(launch->mutex);
        while (!launch->cv.wait_for(lock, std::chrono::milliseconds(100), [&] { return launch->done; }))
            if (cancelled()) return false;  // a helper started later finds no pipe and ends
        if (!launch->process) {
            error = launch->error;
            return false;
        }
        impl_->process = std::move(launch->process);
    }

    // The helper connects; nobody else is let in, and whoever is in must be it.
    OVERLAPPED ov{};
    const Handle connected = newEvent();
    ov.hEvent = connected.get();
    bool in = ConnectNamedPipe(pipe.get(), &ov) || GetLastError() == ERROR_PIPE_CONNECTED;
    if (!in && GetLastError() == ERROR_IO_PENDING) {
        const HANDLE waits[] = {connected.get(), impl_->process.get()};
        const auto deadline = Clock::now() + kHelperStartTimeout;
        DWORD r = WAIT_TIMEOUT;
        bool stopped = false;
        while (r == WAIT_TIMEOUT && Clock::now() < deadline && !(stopped = cancelled())) r = WaitForMultipleObjects(2, waits, FALSE, 100);
        in = r == WAIT_OBJECT_0;
        if (!in) {
            CancelIoEx(pipe.get(), &ov);
            DWORD n = 0;
            GetOverlappedResult(pipe.get(), &ov, &n, TRUE);
            if (!stopped) error = "The administrator terminal's helper did not answer";
            return false;
        }
    }
    ULONG client = 0;
    if (!in || !GetNamedPipeClientProcessId(pipe.get(), &client) || client != GetProcessId(impl_->process.get())) {
        error = "Something else than the administrator terminal's helper connected; nothing was started";
        return false;
    }

    impl_->channel.open(std::move(pipe));
    const auto timeout = static_cast<DWORD>(std::chrono::milliseconds(kHelperStartTimeout).count());
    Message m;
    if (!impl_->channel.send(Msg::Start, encode(o), timeout) || !impl_->channel.receive(m, timeout)) {
        error = "The administrator terminal's helper did not answer";
        return false;
    }
    if (m.type != Msg::Started) {
        error = m.type == Msg::Failed ? m.data : "The administrator terminal's helper gave an unknown answer";
        return false;
    }
    if (!forTests && m.data != "1") {
        error = "Windows started the helper without administrator rights";
        return false;
    }
    impl_->resizer = std::thread([i = impl_.get()] {
        for (;;) {
            std::string data;
            {
                std::unique_lock lock(i->mutex);
                i->cv.wait(lock, [i] { return i->newSize || i->exit; });
                if (i->exit) return;
                putInt(data, i->newSize->first);
                putInt(data, i->newSize->second);
                i->newSize.reset();
            }
            if (!i->channel.send(Msg::Resize, data)) return;
        }
    });
    return true;
}

std::size_t ElevatedPty::read(char* buf, std::size_t size) {
    while (impl_->rest.empty()) {
        Message m;
        if (!impl_->channel.receive(m)) {
            impl_->ended({-1, {}});  // closed by us, or the helper is gone
            return 0;
        }
        if (m.type == Msg::Output) impl_->rest = std::move(m.data);
        if (m.type == Msg::Exit) {
            Reader r{m.data};
            impl_->ended({r.integer(), {}});
            return 0;
        }
    }
    const std::size_t n = std::min(size, impl_->rest.size());
    std::memcpy(buf, impl_->rest.data(), n);
    impl_->rest.erase(0, n);
    return n;
}

bool ElevatedPty::write(std::string_view bytes) { return bytes.empty() || impl_->channel.send(Msg::Input, bytes); }

void ElevatedPty::resize(int cols, int rows) {
    std::lock_guard lock(impl_->mutex);
    impl_->newSize = {cols, rows};
    impl_->cv.notify_all();
}

ExitStatus ElevatedPty::wait() {
    std::unique_lock lock(impl_->mutex);
    impl_->cv.wait(lock, [this] { return impl_->exit.has_value(); });
    return *impl_->exit;
}

void ElevatedPty::kill() {
    // This process may not end an elevated one; the helper does it when the pipe breaks.
    impl_->channel.stop();
    if (impl_->channel.pipe()) DisconnectNamedPipe(impl_->channel.pipe());
    impl_->ended({-1, {}});
}

// ------------------------------------------------------------------------------------------ the helper's end ---

int runAdminTerminalHelper(const std::wstring& pipeName) {
    // Identification only: the app must not be able to act with the rights of this process.
    Handle pipe(CreateFileW(pipeName.c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING,
                            FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, nullptr));
    if (!pipe) return 2;
    ULONG server = 0;
    if (!GetNamedPipeServerProcessId(pipe.get(), &server)) return 2;
    {
        const Handle app(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, server));
        const std::wstring theirs = app ? imageOf(app.get()) : std::wstring();
        const std::wstring ours = imageOf(GetCurrentProcess());
        if (theirs.empty() || CompareStringOrdinal(theirs.c_str(), -1, ours.c_str(), -1, TRUE) != CSTR_EQUAL) return 3;
    }

    Channel channel;
    channel.open(std::move(pipe));
    Message m;
    Options o;
    if (!channel.receive(m, 30'000) || m.type != Msg::Start || !decode(m.data, o)) return 4;

    Pty pty;
    std::string error;
    if (!pty.start(o, error)) {
        channel.send(Msg::Failed, error, 5000);
        return 1;
    }
    channel.send(Msg::Started, elevation() == Elevation::Always ? "1" : "0");

    // As in LocalTransport: a writer, because writing blocks while the program does not read.
    std::mutex mutex;
    std::condition_variable cv;
    std::string input;
    bool inputClosed = false;
    std::thread writer([&] {
        for (;;) {
            std::string chunk;
            {
                std::unique_lock lock(mutex);
                cv.wait(lock, [&] { return !input.empty() || inputClosed; });
                if (input.empty()) return;
                chunk.swap(input);
            }
            if (!pty.write(chunk)) return;
        }
    });
    std::thread output([&] {
        std::vector<char> buf(kChunk);
        bool there = true;  // without the app, the output is still read to its end: the console waits for that
        while (const std::size_t n = pty.read(buf.data(), buf.size()))
            if (there) there = channel.send(Msg::Output, {buf.data(), n});
    });
    std::thread waiter([&] {
        const ExitStatus st = pty.wait();
        pty.finishOutput();
        output.join();
        std::string data;
        putInt(data, st.code);
        channel.send(Msg::Exit, data, 5000);
        channel.stop();  // ends the loop below
    });

    while (channel.receive(m)) {
        if (m.type == Msg::Input) {
            std::lock_guard lock(mutex);
            input += m.data;
            cv.notify_all();
        } else if (m.type == Msg::Resize) {
            Reader r{m.data};
            const int cols = r.integer(), rows = r.integer();
            if (r.ok) pty.resize(cols, rows);
        }
    }
    pty.kill();  // the app is gone or closed the terminal (nothing is left to end after an exit)
    waiter.join();
    {
        std::lock_guard lock(mutex);
        inputClosed = true;
        input.clear();
        cv.notify_all();
    }
    writer.join();
    return 0;
}

}  // namespace st::sys::pty
