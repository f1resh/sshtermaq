#include "platform/win/sys/InstalledCopy.h"

#include <string>
#include <system_error>

namespace st::sys {

bool installedIn(HKEY root, const wchar_t* key, const std::filesystem::path& folder) {
    DWORD bytes = 0;
    if (RegGetValueW(root, key, L"InstallLocation", RRF_RT_REG_SZ, nullptr, nullptr, &bytes) != ERROR_SUCCESS) return false;
    std::wstring location(bytes / sizeof(wchar_t), L'\0');
    if (RegGetValueW(root, key, L"InstallLocation", RRF_RT_REG_SZ, nullptr, location.data(), &bytes) != ERROR_SUCCESS) return false;
    location.resize(wcsnlen(location.c_str(), location.size()));
    if (location.empty() || folder.empty()) return false;
    std::error_code ec;  // the same folder, however it is written (letter case, a trailing backslash, short names)
    return std::filesystem::equivalent(location, folder, ec) && !ec;
}

}  // namespace st::sys
