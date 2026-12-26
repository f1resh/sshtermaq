#pragma once
// Locks Credentials (store/Vault.h) by itself, when the user chose a time in Settings › Credentials
// (settings.behavior.lockCredentialsMinutes; 0 = never, the default): after that long without input in SSHTermaq, and
// at once when the computer is locked or goes to sleep. Without a master password there is nothing to lock.
// The page reports input (vault:activity, at most every few seconds); the clock runs here, as a page's timers are slowed
// down while its window is hidden. Thread-safe.
#include "core/Json.h"
#include "core/Threading.h"

#include <chrono>
#include <mutex>

namespace st {

class Vault;

class VaultAutoLock {
public:
    explicit VaultAutoLock(Vault& vault) : vault_(vault) {}

    /** settings.behavior.lockCredentialsMinutes as a time; 0 when missing, not a number or not positive. */
    static std::chrono::milliseconds delayFrom(const Json& settings);
    /** Lock after this long without input; 0 = never. A changed time starts to run now, the same one runs on. */
    void setDelay(std::chrono::milliseconds delay);
    /** The user did something in SSHTermaq: the time starts again. */
    void activity();
    /** The computer was locked or goes to sleep: locks now, unless the time is "never". */
    void systemLocked();

private:
    void armLocked();  // mutex_ held
    Vault& vault_;
    std::mutex mutex_;
    std::chrono::milliseconds delay_{0};
    Debouncer timer_;  // last member: its thread ends before the others go
};

}  // namespace st
