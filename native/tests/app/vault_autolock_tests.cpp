// VaultAutoLock (app/VaultAutoLock.h): Credentials lock after a time without input, and with the computer.
#include "app/VaultAutoLock.h"
#include "store/Store.h"

#include "TestServers.h"

#include <catch2/catch_test_macros.hpp>

#include <chrono>
#include <thread>

using namespace st;
using namespace st::test;
using namespace std::chrono_literals;

namespace {

struct Fixture {
    TempDir data;
    Store store{data.path()};
    VaultAutoLock autoLock{store.vault()};

    Fixture() {
        store.load();
        Vault::setKdfCost(64, 1);
        store.vault().setMaster("correct horse");  // leaves it unlocked
    }
    std::string status() { return store.vault().status(); }
    bool locksWithin(std::chrono::milliseconds limit) {
        const auto until = std::chrono::steady_clock::now() + limit;
        while (std::chrono::steady_clock::now() < until) {
            if (status() == "locked") return true;
            std::this_thread::sleep_for(5ms);
        }
        return status() == "locked";
    }
};

}  // namespace

TEST_CASE("autolock: the time comes from the settings; anything odd is never", "[app][vault][autolock]") {
    auto delay = [](const Json& minutes) { return VaultAutoLock::delayFrom({{"behavior", {{"lockCredentialsMinutes", minutes}}}}); };
    CHECK(delay(5) == 5min);
    CHECK(delay(60) == 60min);
    CHECK(delay(0) == 0ms);
    CHECK(delay(-5) == 0ms);
    CHECK(delay("15") == 0ms);
    CHECK(delay(1e300) == 24h);
    CHECK(VaultAutoLock::delayFrom(Json::object()) == 0ms);
    CHECK(VaultAutoLock::delayFrom({{"behavior", 1}}) == 0ms);
    CHECK(VaultAutoLock::delayFrom(nullptr) == 0ms);
}

TEST_CASE("autolock: locks after the time without input; input starts it again", "[app][vault][autolock]") {
    Fixture f;
    f.autoLock.activity();  // "never": nothing starts
    f.autoLock.setDelay(1500ms);
    const auto start = std::chrono::steady_clock::now();
    while (std::chrono::steady_clock::now() - start < 2500ms) {  // longer than the time, with input all along
        f.autoLock.activity();
        std::this_thread::sleep_for(50ms);
    }
    CHECK(f.status() == "unlocked");
    CHECK(f.locksWithin(10s));

    // Unlocked again: the typing is input, so the time runs again.
    REQUIRE(f.store.vault().unlock("correct horse"));
    f.autoLock.activity();
    CHECK(f.locksWithin(10s));
}

TEST_CASE("autolock: another setting does not restart the time; \"never\" stops it", "[app][vault][autolock]") {
    Fixture f;
    f.autoLock.setDelay(600ms);
    const auto start = std::chrono::steady_clock::now();
    while (f.status() == "unlocked" && std::chrono::steady_clock::now() - start < 10s) {
        f.autoLock.setDelay(600ms);  // what every saved setting does
        std::this_thread::sleep_for(20ms);
    }
    CHECK(f.status() == "locked");

    REQUIRE(f.store.vault().unlock("correct horse"));
    f.autoLock.activity();
    f.autoLock.setDelay(0ms);
    std::this_thread::sleep_for(900ms);
    CHECK(f.status() == "unlocked");
}

TEST_CASE("autolock: locking the computer locks Credentials too, unless the time is never", "[app][vault][autolock]") {
    Fixture f;
    f.autoLock.systemLocked();
    CHECK(f.status() == "unlocked");
    f.autoLock.setDelay(1h);
    int changes = 0;
    f.store.vault().onChanged = [&changes] { ++changes; };
    f.autoLock.systemLocked();
    CHECK(f.status() == "locked");
    CHECK(changes == 1);  // the page is told once
    f.autoLock.systemLocked();
    CHECK(changes == 1);
    f.store.vault().onChanged = nullptr;
}

TEST_CASE("autolock: without a master password nothing happens", "[app][vault][autolock]") {
    TempDir data;
    Store store(data.path());
    store.load();
    VaultAutoLock autoLock(store.vault());
    autoLock.setDelay(20ms);
    std::this_thread::sleep_for(150ms);
    autoLock.systemLocked();
    CHECK(store.vault().status() == "none");
}
