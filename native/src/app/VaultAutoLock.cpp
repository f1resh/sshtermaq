#include "app/VaultAutoLock.h"

#include "core/Log.h"
#include "store/Vault.h"

#include <algorithm>

namespace st {

std::chrono::milliseconds VaultAutoLock::delayFrom(const Json& settings) {
    if (!settings.is_object()) return {};
    const auto behavior = settings.find("behavior");
    if (behavior == settings.end() || !behavior->is_object()) return {};
    const auto minutes = behavior->find("lockCredentialsMinutes");
    if (minutes == behavior->end() || !minutes->is_number()) return {};
    const double m = std::clamp(minutes->get<double>(), 0.0, 24.0 * 60);
    return std::chrono::milliseconds(static_cast<long long>(m * 60'000));
}

void VaultAutoLock::setDelay(std::chrono::milliseconds delay) {
    std::lock_guard lk(mutex_);
    if (delay == delay_) return;  // another setting changed: not input
    delay_ = delay;
    armLocked();
}

void VaultAutoLock::activity() {
    std::lock_guard lk(mutex_);
    if (delay_.count() > 0) armLocked();
}

void VaultAutoLock::armLocked() {
    if (delay_.count() <= 0) {
        timer_.cancel();
        return;
    }
    timer_.schedule(delay_, [this] {
        if (vault_.status() != "unlocked") return;
        applog::info("credentials: no input for the time chosen in Settings");
        vault_.lock();
    });
}

void VaultAutoLock::systemLocked() {
    {
        std::lock_guard lk(mutex_);
        if (delay_.count() <= 0) return;
    }
    if (vault_.status() != "unlocked") return;
    applog::info("credentials: the computer was locked or goes to sleep");
    vault_.lock();
}

}  // namespace st
