#pragma once
// A second SFTP channel whose requests overlap, for folders of many files.
//
// libssh's own SFTP calls (open, stat, close, set times) each wait for the server's answer on the connection thread, so
// only one of them is under way at a time and every small file costs several round trips. Here a request is written to
// the channel and the connection thread goes on; the answer arrives through the channel's data callback and wakes the
// thread that asked. N threads therefore have N files under way, and the terminal never waits for any of them.
//
// The client speaks SFTP version 3 and only what a transfer needs per file: stat, open, read, write, close, set times,
// delete and create a folder. Everything else goes to the session's normal RemoteFs.
//
// Threading: as RemoteFs (any background thread). The channel itself is touched on the connection thread only.
#include "sftp/RemoteFs.h"
#include "transport/Transport.h"

#include <memory>

namespace st::sftpimpl {

class SftpPipe;

/** Opens the channel (blocking, a few round trips). Throws SftpError when the server refuses it, e.g. because of
 *  its limit of channels per connection (OpenSSH: MaxSessions), and ConnectionLost. */
std::shared_ptr<SftpPipe> openSftpPipe(const std::weak_ptr<Transport>& transport);
/** The channel still works. */
bool pipeAlive(const SftpPipe& pipe);
/** Closes the channel; requests still waiting fail. Never throws. */
void closePipe(SftpPipe& pipe) noexcept;

/** `base` with the per-file calls going through `pipe`. close() does nothing: both belong to the caller. */
std::shared_ptr<RemoteFs> makePipeFs(std::shared_ptr<RemoteFs> base, std::shared_ptr<SftpPipe> pipe);

}  // namespace st::sftpimpl
