#include "sftp/ExecChannel.h"

#include "core/Strings.h"

#include <algorithm>

namespace st::sftpimpl {

namespace {
constexpr size_t kMaxStderr = 64 * 1024;
}  // namespace

std::string firstLine(std::string s) {
    s = trim(s);
    const size_t nl = s.find('\n');
    if (nl != std::string::npos) s.resize(nl);
    return trim(s);
}

ExecChannel::ExecChannel(std::weak_ptr<Transport> transport)
    : transport_(std::move(transport)), st_(std::make_shared<State>()) {}

ExecChannel::~ExecChannel() { close(); }

void ExecChannel::start(const std::string& command) {
    call([st = st_, command](ssh_session session) {
        st->ch = ssh_channel_new(session);
        if (!st->ch) throw SftpError(std::string("Cannot open a channel: ") + ssh_get_error(session));
        if (ssh_channel_open_session(st->ch) != SSH_OK) {
            std::string msg = std::string("Cannot open a channel: ") + ssh_get_error(session);
            ssh_channel_free(st->ch);
            st->ch = nullptr;
            throw SftpError(msg);
        }
        if (ssh_channel_request_exec(st->ch, command.c_str()) != SSH_OK) {
            std::string msg = std::string("The server refused to run a command: ") + ssh_get_error(session);
            ssh_channel_free(st->ch);
            st->ch = nullptr;
            throw SftpError(msg);
        }
    });
}

bool ExecChannel::readSome(std::string& buf) {
    auto chunk = std::make_shared<std::string>();
    const bool open = call([st = st_, chunk](ssh_session) {
        if (!st->ch) return false;
        const auto start = Clock::now();
        char tmp[32768];
        for (;;) {
            const int n = ssh_channel_read_nonblocking(st->ch, tmp, sizeof tmp, 0);
            if (n == SSH_ERROR) throw SftpError("The channel failed while reading");
            if (n > 0) {
                chunk->append(tmp, static_cast<size_t>(n));
                if (chunk->size() >= kStepBytes) return true;
                continue;
            }
            drainStderr(*st);
            if (ssh_channel_is_eof(st->ch) || ssh_channel_is_closed(st->ch)) return false;
            if (!chunk->empty() || Clock::now() - start >= kStepBudget) return true;
            const int rc = ssh_channel_poll_timeout(st->ch, kPollMs, 0);
            if (rc == SSH_ERROR) throw SftpError("The channel failed while reading");
        }
    });
    buf += *chunk;
    return open || !chunk->empty();
}

void ExecChannel::write(const std::shared_ptr<const std::string>& data, const ProgressFn& progress) {
    size_t pos = 0;
    while (pos < data->size()) {
        const size_t next = call([st = st_, data, pos](ssh_session) {
            if (!st->ch) throw SftpError("The channel is closed");
            const auto start = Clock::now();
            size_t p = pos;
            while (p < data->size()) {
                if (ssh_channel_is_closed(st->ch) || ssh_channel_is_eof(st->ch)) {
                    drainStderr(*st);
                    const std::string why = firstLine(st->err);
                    throw SftpError("The server closed the channel" + (why.empty() ? std::string() : ": " + why));
                }
                const uint32_t window = ssh_channel_window_size(st->ch);
                if (window == 0) {
                    if (Clock::now() - start >= kStepBudget) break;
                    if (ssh_channel_poll_timeout(st->ch, kPollMs, 0) == SSH_ERROR) {
                        throw SftpError("The channel failed while writing");
                    }
                    continue;
                }
                const uint32_t len = static_cast<uint32_t>(std::min<size_t>({data->size() - p, window, 32768}));
                const int n = ssh_channel_write(st->ch, data->data() + p, len);
                if (n == SSH_ERROR) throw SftpError("The channel failed while writing");
                p += static_cast<size_t>(n);
                if (Clock::now() - start >= kStepBudget) break;
            }
            return p;
        });
        if (progress) progress(next - pos);
        pos = next;
    }
}

void ExecChannel::write(const std::string& data) { write(std::make_shared<const std::string>(data)); }

void ExecChannel::sendEof() {
    call([st = st_](ssh_session) {
        if (st->ch && !ssh_channel_is_closed(st->ch)) ssh_channel_send_eof(st->ch);
    });
}

void ExecChannel::readToEnd(std::string& out, size_t maxOut) {
    std::string buf;
    for (;;) {
        const bool more = readSome(buf);
        if (out.size() < maxOut) out.append(buf, 0, std::min(buf.size(), maxOut - out.size()));
        buf.clear();
        if (!more) break;
    }
}

std::string ExecChannel::stderrText() const { return st_->err; }

void ExecChannel::close() noexcept {
    if (!st_->ch || lost_) return;
    try {
        call([st = st_](ssh_session) {
            if (!st->ch) return;
            if (!ssh_channel_is_closed(st->ch)) ssh_channel_close(st->ch);
            ssh_channel_free(st->ch);
            st->ch = nullptr;
        });
    } catch (...) {
    }
}

void ExecChannel::drainStderr(State& st) {
    char tmp[4096];
    for (;;) {
        const int n = ssh_channel_read_nonblocking(st.ch, tmp, sizeof tmp, 1);
        if (n <= 0) break;
        if (st.err.size() < kMaxStderr) st.err.append(tmp, static_cast<size_t>(n));
    }
}

}  // namespace st::sftpimpl
