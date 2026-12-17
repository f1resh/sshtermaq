// Whether the running copy came from the installer (platform/win/sys/InstalledCopy.h), against a registry key of the
// test's own.
#include "platform/win/sys/InstalledCopy.h"

#include <catch2/catch_test_macros.hpp>

#include <filesystem>
#include <string>

using namespace st::sys;
namespace fs = std::filesystem;

TEST_CASE("installed copy: only the folder the uninstall entry names", "[platform][install]") {
    const std::wstring id = std::to_wstring(GetCurrentProcessId());
    const std::wstring key = L"Software\\SSHTermaqTests-" + id;
    const fs::path base = fs::temp_directory_path() / (L"st-installed-" + id);
    fs::create_directories(base / L"Installed");
    fs::create_directories(base / L"Unpacked");
    struct Cleanup {
        std::wstring key;
        fs::path base;
        ~Cleanup() {
            RegDeleteKeyW(HKEY_CURRENT_USER, key.c_str());
            std::error_code ec;
            fs::remove_all(base, ec);
        }
    } cleanup{key, base};

    const auto setLocation = [&](const std::wstring& v) {
        REQUIRE(RegSetKeyValueW(HKEY_CURRENT_USER, key.c_str(), L"InstallLocation", REG_SZ, v.c_str(),
                                static_cast<DWORD>((v.size() + 1) * sizeof(wchar_t))) == ERROR_SUCCESS);
    };
    const auto installed = [&](const wchar_t* folder) { return installedIn(HKEY_CURRENT_USER, key.c_str(), base / folder); };

    CHECK_FALSE(installed(L"Installed"));  // never installed: no entry
    setLocation((base / L"Installed").wstring() + L"\\");  // as Inno Setup writes it
    CHECK(installed(L"Installed"));
    CHECK(installed(L"INSTALLED"));
    CHECK_FALSE(installed(L"Unpacked"));  // a zip or portable copy on a computer that also has the installed one
    setLocation((base / L"Gone").wstring());
    CHECK_FALSE(installed(L"Installed"));
    setLocation(L"");
    CHECK_FALSE(installed(L"Installed"));
}
