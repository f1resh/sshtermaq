#include "platform/Platform.h"

#include "platform/detail/WinApi.h"
#include "platform/win/sys/InstalledCopy.h"
#include "platform/win/sys/WinVersion.h"

#include <filesystem>
#include <optional>
#include <string>

namespace st::sys {

namespace {

/** RtlGetVersion tells the real version; GetVersionEx is capped by the manifest's compatibility list. */
std::optional<RTL_OSVERSIONINFOW> realVersion() {
    using RtlGetVersionFn = LONG(WINAPI*)(PRTL_OSVERSIONINFOW);
    RTL_OSVERSIONINFOW v{};
    v.dwOSVersionInfoSize = sizeof v;
    HMODULE ntdll = GetModuleHandleW(L"ntdll.dll");
    auto fn = ntdll ? reinterpret_cast<RtlGetVersionFn>(reinterpret_cast<void*>(GetProcAddress(ntdll, "RtlGetVersion"))) : nullptr;
    if (!fn || fn(&v) != 0) return std::nullopt;
    return v;
}

std::filesystem::path programFolder() {
    std::wstring path(32768, L'\0');
    const DWORD n = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
    if (!n || n >= path.size()) return {};
    path.resize(n);
    return std::filesystem::path(path).parent_path();
}

}  // namespace

const char* osName() { return "win32"; }

const char* archName() {
#if defined(_M_ARM64)
    return "arm64";
#else
    return "x64";
#endif
}

std::string osVersion() {
    const auto v = realVersion();
    if (!v) return "Windows (unknown version)";
    return "Windows " + std::to_string(v->dwMajorVersion) + "." + std::to_string(v->dwMinorVersion) + "." +
           std::to_string(v->dwBuildNumber);
}

unsigned long windowsBuild() {
    const auto v = realVersion();
    return v ? v->dwBuildNumber : 0;
}

const char* installChannel() {
    // GetCurrentPackageFullName (Windows 8+) fails with APPMODEL_ERROR_NO_PACKAGE outside an MSIX package. Looked up
    // at run time, as osVersion() does, so no SDK header for app packages is needed.
    using Fn = LONG(WINAPI*)(UINT32*, PWSTR);
    HMODULE kernel = GetModuleHandleW(L"kernel32.dll");
    auto fn = kernel ? reinterpret_cast<Fn>(reinterpret_cast<void*>(GetProcAddress(kernel, "GetCurrentPackageFullName"))) : nullptr;
    UINT32 length = 0;
    if (fn && fn(&length, nullptr) == ERROR_INSUFFICIENT_BUFFER) return "store";
    // For all users only (HKLM): the winget package is that installer, and winget does not upgrade a copy installed
    // for one user with it.
    return installedIn(HKEY_LOCAL_MACHINE, kUninstallKey, programFolder()) ? "installer" : "other";
}

}  // namespace st::sys
