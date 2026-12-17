#pragma once
// The running Windows version, for features that only newer versions have (PlatformWin.cpp).

namespace st::sys {

/** The build number: 17763 = Windows 10 1809, 22000 = Windows 11, 22621 = Windows 11 22H2; 0 when unknown. */
unsigned long windowsBuild();

}  // namespace st::sys
