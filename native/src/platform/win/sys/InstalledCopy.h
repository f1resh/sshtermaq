#pragma once
// Whether the running copy is the one the installer put there, for the advice `winget upgrade` (InstalledCopyWin.cpp).

#include "platform/detail/WinApi.h"

#include <filesystem>

namespace st::sys {

/** The uninstall entry of scripts/windows/installer.iss: its AppId with Inno Setup's "_is1". */
inline constexpr wchar_t kUninstallKey[] =
    L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{6C8B2E0B-6F5E-4C1E-9E3B-3C2E9D3A7F21}_is1";

/** The uninstall entry `key` exists under `root` and names `folder` as its install folder. */
bool installedIn(HKEY root, const wchar_t* key, const std::filesystem::path& folder);

}  // namespace st::sys
