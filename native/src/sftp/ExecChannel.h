#pragma once
// One remote command on its own SSH exec channel, shared by the SCP backend (ScpFs) and the terminal folder probe
// (ShellFolder). Every libssh call runs on the connection thread in bounded steps (runOnSsh), so the terminal sharing
// the connection stays responsive. Use from a background thread only (see SftpSupport.h).
#include "sftp/SftpSupport.h"

#include <memory>
#include <string>

namespace st::sftpimpl {

/** The first line of s, trimmed ("" when empty). */
std::string firstLine(std::string s);

class ExecChannel {
public:
    explicit ExecChannel(std::weak_ptr<Transport> transport);
    ~ExecChannel();
    ExecChannel(const ExecChannel&) = delete;
    ExecChannel& operator=(const ExecChannel&) = delete;

    /** Opens the channel and runs `command`. Throws SftpError when the server refuses, ConnectionLost when it is gone. */
    void start(const std::string& command);
    /** Appends available stdout to buf (waits up to one step). Returns false once the remote side sent EOF. */
    bool readSome(std::string& buf);
    /** Sends all of data (window-limited steps); progress(n) after each step. */
    void write(const std::shared_ptr<const std::string>& data, const ProgressFn& progress = {});
    void write(const std::string& data);
    void sendEof();
    /** Reads stdout until the remote side sends EOF (appending to out, at most maxOut bytes kept). */
    void readToEnd(std::string& out, size_t maxOut);
    std::string stderrText() const;
    /** Closes and frees the channel (best effort, never throws). */
    void close() noexcept;
    bool lost() const { return lost_; }

private:
    struct State {
        ssh_channel ch = nullptr;  // SSH thread only
        std::string err;
    };

    static void drainStderr(State& st);

    template <class F>
    auto call(F fn) -> std::invoke_result_t<F&, ssh_session> {
        try {
            return runOnSsh(transport_, std::move(fn));
        } catch (const ConnectionLost&) {
            lost_ = true;  // the channel died with the session: never touch it again
            throw;
        }
    }

    std::weak_ptr<Transport> transport_;
    std::shared_ptr<State> st_;
    bool lost_ = false;
};

}  // namespace st::sftpimpl
