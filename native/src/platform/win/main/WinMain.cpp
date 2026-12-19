// Windows entry point: the UTF-16 command line as UTF-8 arguments for the portable composition root (app/App.h).
#include "app/App.h"
#include "platform/detail/WinApi.h"
#include "platform/win/sys/ElevatedPty.h"
#include "platform/win/sys/WinText.h"

#include <cstdlib>
#include <string>
#include <vector>

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
    // DLLs loaded by name from now on (by Windows components too) come from the program's folder, System32 or folders
    // added on purpose, never from the current folder or PATH (1.2.0 review item 11.6). The program's own imports:
    // /DEPENDENTLOADFLAG in CMakeLists.txt.
    SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_DEFAULT_DIRS);
    // The second copy of this program that hosts one administrator terminal: no window, no data folder, no log.
    if (__argc == 3 && wcscmp(__wargv[1], st::sys::pty::kAdminTerminalSwitch) == 0)
        return st::sys::pty::runAdminTerminalHelper(__wargv[2]);
#ifndef NDEBUG
    // Debug builds only, for ui/scripts/checks/admin-terminal.mjs: no script can answer the administrator prompt.
    if (GetEnvironmentVariableW(L"SSHTERMAQ_ADMIN_WITHOUT_PROMPT", nullptr, 0) > 0)
        st::sys::pty::setHelperLauncherForTests(st::sys::pty::launchHelperWithoutPrompt);
#endif
    std::vector<std::string> args;
    for (int i = 1; i < __argc; ++i) args.push_back(st::narrow(__wargv[i]));
    return st::runApp(args);
}
