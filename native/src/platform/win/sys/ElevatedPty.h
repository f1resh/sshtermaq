#pragma once
// A pseudo-terminal whose program runs as administrator, in an SSHTermaq that does not (platform/sys/Pty.h,
// Options::elevated). Windows elevates whole processes only, so the app starts a second copy of its executable through
// the administrator prompt ("SSHTermaq.exe --admin-terminal <pipe>"); that copy has no window, hosts the pseudo console
// and exchanges input, output, size and exit code with the app over a named pipe. One helper per terminal: it ends
// with it, and when the app goes away.
//
// What guards the pipe, since whoever writes to it types into an administrator's shell:
// - only administrators (elevated) may open it, remote computers never, and it has a single instance, ours;
// - the app talks only to the process it started through the prompt (its process id), and only if that is elevated;
// - the helper talks only to a process running the same executable, and gives it no token to impersonate.
// What nothing here can guard: programs of the same user can control the app's own window (as with any terminal that
// shows an administrator's shell in a normal window, e.g. Windows' own sudo). See docs/ARCHITECTURE.md.
#include "platform/sys/Pty.h"

#include <functional>
#include <memory>
#include <string>

namespace st::sys::pty {

/** The command line switch of the helper; the pipe's name follows. */
inline constexpr wchar_t kAdminTerminalSwitch[] = L"--admin-terminal";

/** The app's end. Threads as for Pty. */
class ElevatedPty {
public:
    ElevatedPty();
    ~ElevatedPty();
    bool start(const Options& options, std::string& error);
    std::size_t read(char* buf, std::size_t size);
    bool write(std::string_view bytes);
    void resize(int cols, int rows);
    ExitStatus wait();
    void kill();

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

/** The helper's end: runs the program the app asks for until it ends or the app goes away; the process' exit code. */
int runAdminTerminalHelper(const std::wstring& pipeName);

/** Starts the helper for a pipe: its process handle, or nullptr with `error`. */
using HelperLauncher = std::function<void*(const std::wstring& pipeName, std::string& error)>;
/** Tests (and Debug builds, see WinMain.cpp): starts the helper without the administrator prompt. The terminal is then
 *  not elevated, and the pipe is open to this user. */
void setHelperLauncherForTests(HelperLauncher launcher);
/** A launcher for the above: this executable as the helper, with the rights of this process. */
void* launchHelperWithoutPrompt(const std::wstring& pipeName, std::string& error);

/** True when a pipe made as for the real prompt can't be opened by this (normal) process. */
bool adminPipeRefusesThisUser();

}  // namespace st::sys::pty
