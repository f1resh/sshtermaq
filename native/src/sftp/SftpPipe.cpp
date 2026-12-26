#include "sftp/SftpPipe.h"

#include "core/Log.h"
#include "sftp/SftpSupport.h"
#include "sftp/SftpUtil.h"

#include <libssh/callbacks.h>

#include <algorithm>
#include <deque>
#include <mutex>
#include <string_view>
#include <unordered_map>

namespace st::sftpimpl {

namespace {

/** Bytes of one read or write: every SFTP server takes packets this big (draft-ietf-secsh-filexfer-02, 3). */
constexpr uint32_t kPipeChunk = 32 * 1024;
/** Requests under way per file (kPipeChunk * kPipeInflight bytes, as RemoteFile). */
constexpr size_t kPipeInflight = 32;
/** A server answers no request of ours with more than this. */
constexpr uint32_t kMaxReply = 1024 * 1024;
/** How long a wait sleeps before it looks whether the connection is still there (and the caller, whether to stop). */
constexpr std::chrono::milliseconds kTick{100};
constexpr std::chrono::seconds kStartTimeout{20};

enum : uint8_t {
    FXP_INIT = 1,
    FXP_VERSION = 2,
    FXP_OPEN = 3,
    FXP_CLOSE = 4,
    FXP_READ = 5,
    FXP_WRITE = 6,
    FXP_FSTAT = 8,
    FXP_SETSTAT = 9,
    FXP_REMOVE = 13,
    FXP_MKDIR = 14,
    FXP_STAT = 17,
    FXP_LSTAT = 7,
    FXP_STATUS = 101,
    FXP_HANDLE = 102,
    FXP_DATA = 103,
    FXP_ATTRS = 105
};
enum : uint32_t { PF_READ = 1, PF_WRITE = 2, PF_CREAT = 8, PF_TRUNC = 16 };
enum : uint32_t { ATTR_SIZE = 1, ATTR_UIDGID = 2, ATTR_PERMISSIONS = 4, ATTR_ACMODTIME = 8 };

void putU32(std::string& s, uint32_t v) {
    for (int shift = 24; shift >= 0; shift -= 8) s.push_back(static_cast<char>((v >> shift) & 0xFF));
}
void putU64(std::string& s, uint64_t v) {
    putU32(s, static_cast<uint32_t>(v >> 32));
    putU32(s, static_cast<uint32_t>(v));
}
void putStr(std::string& s, std::string_view v) {
    putU32(s, static_cast<uint32_t>(v.size()));
    s.append(v);
}

uint32_t readU32(const char* p) {
    const auto* b = reinterpret_cast<const unsigned char*>(p);
    return (uint32_t{b[0]} << 24) | (uint32_t{b[1]} << 16) | (uint32_t{b[2]} << 8) | b[3];
}

/** Reads the fields of a reply; throws SftpError where the reply is too short. */
class Fields {
public:
    explicit Fields(std::string_view d) : d_(d) {}
    uint32_t u32() { return readU32(take(4).data()); }
    uint64_t u64() {
        const uint64_t hi = u32();
        return (hi << 32) | u32();
    }
    std::string_view str() { return take(u32()); }
    size_t left() const { return d_.size(); }

private:
    std::string_view take(size_t n) {
        if (d_.size() < n) throw SftpError("The server sent a broken SFTP reply");
        const std::string_view r = d_.substr(0, n);
        d_.remove_prefix(n);
        return r;
    }
    std::string_view d_;
};

struct Reply {
    uint8_t type = 0;  // 0 = none will come: the channel is gone
    std::string body;  // after the request id
};

struct Attrs {
    uint32_t flags = 0;
    uint64_t size = 0;
    uint32_t uid = 0, gid = 0, mode = 0, mtime = 0;
};

Attrs parseAttrs(std::string_view body) {
    Fields f(body);
    Attrs a;
    a.flags = f.u32();
    if (a.flags & ATTR_SIZE) a.size = f.u64();
    if (a.flags & ATTR_UIDGID) {
        a.uid = f.u32();
        a.gid = f.u32();
    }
    if (a.flags & ATTR_PERMISSIONS) a.mode = f.u32();
    if (a.flags & ATTR_ACMODTIME) {
        f.u32();  // access time
        a.mtime = f.u32();
    }
    return a;
}

/** "<what>: <reason>" of a STATUS reply (as sftpErrorText). */
[[noreturn]] void throwStatus(const Reply& r, const std::string& what) {
    if (r.type != FXP_STATUS) throw SftpError(what + ": the server sent an unexpected reply");
    Fields f(r.body);
    const int code = static_cast<int>(f.u32());
    std::string reason;
    if ((code == SSH_FX_FAILURE || code == SSH_FX_BAD_MESSAGE) && f.left() >= 4) reason = std::string(f.str());
    if (reason.empty() || reason == "Success") reason = sftputil::statusText(code == SSH_FX_OK ? SSH_FX_FAILURE : code);
    throw SftpError(what + ": " + reason);
}

int statusCode(const Reply& r) {
    return r.type == FXP_STATUS ? static_cast<int>(Fields(r.body).u32()) : -1;
}

void checkOk(const Reply& r, const std::string& what) {
    if (statusCode(r) != SSH_FX_OK) throwStatus(r, what);
}

/** What the connection thread and the asking threads share. The connection keeps it until the channel is
 *  freed (SshTransport::keep), as the channel's callbacks point here. */
struct PipeState : std::enable_shared_from_this<PipeState> {
    std::weak_ptr<Transport> transport;

    // Connection thread only.
    SshTransport* ssh = nullptr;  // `transport`; never locked here: the last reference would end the thread on itself
    ssh_channel channel = nullptr;
    ssh_channel_callbacks_struct cb{};
    std::string in;       // received, not a whole packet yet
    std::string sending;  // being written
    size_t sent = 0;      // bytes of `sending` written

    std::mutex m;
    std::string out;                                         // to be written
    bool flushPosted = false;
    bool blocked = false;                                    // data waits for the server's window
    bool dead = false;                                       // no more replies
    std::string why;                                         // when dead: the message ("" = the connection is gone)
    uint32_t nextId = 1;
    std::unordered_map<uint32_t, std::promise<Reply>> waiting;
    std::promise<uint32_t> version;
    bool versionKnown = false;

    void die(const std::string& reason) {
        std::unordered_map<uint32_t, std::promise<Reply>> failed;
        bool failVersion = false;
        {
            std::lock_guard lk(m);
            if (!dead) {
                dead = true;
                why = reason;
            }
            failed.swap(waiting);
            out.clear();
            if (!versionKnown) failVersion = versionKnown = true;
        }
        for (auto& [id, p] : failed) p.set_value(Reply{});
        if (failVersion) version.set_value(0);
    }

    [[noreturn]] void throwDead() {
        std::lock_guard lk(m);
        if (why.empty()) throw ConnectionLost();
        throw SftpError(why);
    }

    /** Connection thread: a received packet (without its length). */
    void handle(std::string_view packet) {
        const uint8_t type = static_cast<uint8_t>(packet[0]);
        const uint32_t id = readU32(packet.data() + 1);  // VERSION: the version
        if (type == FXP_VERSION) {
            {
                std::lock_guard lk(m);
                if (versionKnown) return;
                versionKnown = true;
            }
            version.set_value(id);
            return;
        }
        std::promise<Reply> p;
        {
            std::lock_guard lk(m);
            auto it = waiting.find(id);
            if (it == waiting.end()) return;  // nobody waits for it (given up)
            p = std::move(it->second);
            waiting.erase(it);
        }
        p.set_value(Reply{type, std::string(packet.substr(5))});
    }

    /** Connection thread: bytes from the channel. */
    void received(std::string_view data) {
        in.append(data);
        size_t pos = 0;
        while (in.size() - pos >= 4) {
            const uint32_t len = readU32(in.data() + pos);
            if (len < 5 || len > kMaxReply) {
                in.clear();
                die("The server sent a broken SFTP reply");
                return;
            }
            if (in.size() - pos - 4 < len) break;
            handle(std::string_view(in).substr(pos + 4, len));
            pos += 4 + size_t{len};
        }
        if (pos) in.erase(0, pos);
    }

    /** Connection thread: writes what the server's window has room for. */
    void flush() {
        for (;;) {
            if (sent == sending.size()) {
                sending.clear();
                sent = 0;
                std::lock_guard lk(m);
                if (out.empty() || dead) {
                    blocked = false;
                    return;
                }
                sending.swap(out);
            }
            if (!channel || ssh_channel_is_closed(channel)) return die("The SFTP channel was closed");
            const uint32_t window = ssh_channel_window_size(channel);
            if (window == 0) {
                std::lock_guard lk(m);
                blocked = true;  // onWindow, or a waiting thread's tick, goes on
                return;
            }
            const auto len = static_cast<uint32_t>(std::min<size_t>({sending.size() - sent, window, 32768}));
            const int n = ssh_channel_write(channel, sending.data() + sent, len);
            if (n == SSH_ERROR) return die("The SFTP channel failed while writing");
            if (n <= 0) {  // cannot happen with room in the window; never spin on it
                std::lock_guard lk(m);
                blocked = true;
                return;
            }
            sent += static_cast<size_t>(n);
        }
    }
};
using StatePtr = std::shared_ptr<PipeState>;

int onData(ssh_session, ssh_channel, void* data, uint32_t len, int isStderr, void* ud) {
    if (!isStderr) static_cast<PipeState*>(ud)->received(std::string_view(static_cast<const char*>(data), len));
    return static_cast<int>(len);
}
void onEnd(ssh_session, ssh_channel, void* ud) { static_cast<PipeState*>(ud)->die("The SFTP channel was closed"); }

void postFlushTo(SshTransport& ssh, const StatePtr& st) {
    ssh.post([st](ssh_session session) {
        {
            std::lock_guard lk(st->m);
            st->flushPosted = false;
        }
        if (session) st->flush();
        else st->die("");
    });
}

/** Runs flush() on the connection thread; from any other thread, without the state's lock. */
void postFlush(const StatePtr& st) {
    const auto t = st->transport.lock();
    if (SshTransport* ssh = t ? t->asSsh() : nullptr) postFlushTo(*ssh, st);
    else st->die("");
}

int onWindow(ssh_session, ssh_channel, uint32_t, void* ud) {
    auto* s = static_cast<PipeState*>(ud);
    {
        std::lock_guard lk(s->m);
        if (!s->blocked || s->flushPosted) return 0;
        s->blocked = false;
        s->flushPosted = true;
    }
    postFlushTo(*s->ssh, s->shared_from_this());  // not here: libssh is in the middle of a packet
    return 0;
}

}  // namespace

class SftpPipe {
public:
    explicit SftpPipe(StatePtr st) : st_(std::move(st)) {}
    ~SftpPipe() { close(); }
    SftpPipe(const SftpPipe&) = delete;
    SftpPipe& operator=(const SftpPipe&) = delete;

    using Answer = std::future<Reply>;

    /** Sends a request; its answer can be waited for, or (wanted = false) never comes to anybody. */
    Answer send(uint8_t type, const std::string& fields, bool wanted = true) {
        Answer answer;
        bool post = false;
        {
            std::lock_guard lk(st_->m);
            if (!st_->dead) {
                const uint32_t id = st_->nextId++;
                if (wanted) answer = st_->waiting[id].get_future();
                putU32(st_->out, static_cast<uint32_t>(fields.size() + 5));
                st_->out.push_back(static_cast<char>(type));
                putU32(st_->out, id);
                st_->out += fields;
                post = !st_->flushPosted;
                st_->flushPosted = true;
            }
        }
        if (wanted && !answer.valid()) st_->throwDead();
        if (post) postFlush(st_);
        return answer;
    }

    /** Waits up to one tick; false = not there yet. Throws when no answer will come. */
    bool ready(Answer& a) {
        if (a.wait_for(kTick) == std::future_status::ready) return true;
        checkConnection();
        return false;
    }
    static bool isReady(Answer& a) { return a.wait_for(std::chrono::seconds(0)) == std::future_status::ready; }
    /** Takes an answer that is there. */
    Reply take(Answer& a) {
        Reply r = a.get();
        if (r.type == 0) st_->throwDead();
        return r;
    }
    Reply wait(Answer a) {
        while (!ready(a)) {
        }
        return take(a);
    }
    Reply call(uint8_t type, const std::string& fields) { return wait(send(type, fields)); }

    bool alive() const {
        std::lock_guard lk(st_->m);
        return !st_->dead;
    }

    void close() noexcept {
        try {
            st_->die("SFTP session is closed");
            const auto t = st_->transport.lock();
            SshTransport* ssh = t ? t->asSsh() : nullptr;
            if (!ssh) return;  // the connection ends, or has: it frees the channel, then lets go of the state
            ssh->post([st = st_](ssh_session session) {
                if (!session || !st->channel) return;  // freed with the session, or closed before
                ssh_remove_channel_callbacks(st->channel, &st->cb);
                if (!ssh_channel_is_closed(st->channel)) ssh_channel_close(st->channel);
                ssh_channel_free(st->channel);
                st->channel = nullptr;
                st->ssh->dropKept(st.get());
            });
        } catch (...) {
        }
    }

private:
    void checkConnection() {
        const auto t = st_->transport.lock();
        SshTransport* ssh = t ? t->asSsh() : nullptr;
        if (!ssh || !ssh->isConnected()) {
            st_->die("");
            return;
        }
        bool post = false;
        {
            std::lock_guard lk(st_->m);
            post = st_->blocked && !st_->flushPosted;
            if (post) st_->flushPosted = true;
        }
        if (post) postFlush(st_);
    }

    StatePtr st_;
};

namespace {

class PipeReader final : public RemoteReader {
public:
    PipeReader(std::shared_ptr<SftpPipe> pipe, const std::string& path, uint64_t offset)
        : pipe_(std::move(pipe)), path_(path), next_(offset) {
        std::string f;
        putStr(f, path);
        putU32(f, PF_READ);
        putU32(f, 0);
        const Reply r = pipe_->call(FXP_OPEN, f);
        if (r.type != FXP_HANDLE) throwStatus(r, "Cannot open " + quotePath(path));
        handle_ = std::string(Fields(r.body).str());
        std::string h;
        putStr(h, handle_);
        stat_ = pipe_->send(FXP_FSTAT, h);
        request(next_, kPipeChunk);  // a small file arrives together with its size
        next_ += kPipeChunk;
    }
    ~PipeReader() override { closeHandle(); }

    uint64_t size() const override { return size_; }
    int64_t mtime() const override { return mtime_; }

    std::shared_ptr<std::string> read(bool& done) override {
        auto data = std::make_shared<std::string>();
        done = false;
        if (stat_.valid()) {
            if (!pipe_->ready(stat_)) return data;
            const Reply r = pipe_->take(stat_);
            if (r.type == FXP_ATTRS) {
                const Attrs a = parseAttrs(r.body);
                size_ = a.size;
                mtime_ = a.mtime;
            }
        }
        issue();
        while (!inflight_.empty() && data->size() < kStepBytes) {
            if (!SftpPipe::isReady(inflight_.front().answer)) {
                if (!data->empty() || !pipe_->ready(inflight_.front().answer)) break;
            }
            Pending p = std::move(inflight_.front());
            inflight_.pop_front();
            const Reply r = pipe_->take(p.answer);
            if (r.type == FXP_DATA) {
                const std::string_view d = Fields(r.body).str();
                if (d.size() > p.len) throw SftpError("Read failed for " + quotePath(path_) + ": too much data");
                data->append(d);
                sawData_ = sawData_ || !d.empty();
                const uint64_t end = p.offset + d.size();
                if (d.empty()) {
                    finished();
                } else if (d.size() < p.len && (size_ == 0 || end < size_)) {
                    // Less than asked for, but not the end: ask for the rest before anything behind it.
                    chunk_ = std::max<uint32_t>(1024, std::min(chunk_, static_cast<uint32_t>(d.size())));
                    inflight_.push_front(make(end, p.len - static_cast<uint32_t>(d.size())));
                }
            } else if (statusCode(r) == SSH_FX_EOF) {
                finished();
            } else {
                throwStatus(r, "Read failed for " + quotePath(path_));
            }
            issue();
        }
        done = inflight_.empty() && !stat_.valid();
        return data;
    }

    /** The answer to the close is not waited for: nothing can be lost any more. */
    void close() override { closeHandle(); }
    void abort() noexcept override { closeHandle(); }

private:
    struct Pending {
        SftpPipe::Answer answer;
        uint64_t offset = 0;
        uint32_t len = 0;
    };

    Pending make(uint64_t offset, uint32_t len) {
        std::string f;
        putStr(f, handle_);
        putU64(f, offset);
        putU32(f, len);
        return Pending{pipe_->send(FXP_READ, f), offset, len};
    }
    void request(uint64_t offset, uint32_t len) { inflight_.push_back(make(offset, len)); }
    /** Size 0 counts as unknown (pseudo files report 0): read to the end instead. */
    void issue() {
        while (!eof_ && inflight_.size() < kPipeInflight && (size_ == 0 || next_ < size_)) {
            // A file that says it is empty usually is: ask on only once the first answer had data.
            if (size_ == 0 && !inflight_.empty() && !sawData_) break;
            const uint32_t len = size_ ? static_cast<uint32_t>(std::min<uint64_t>(chunk_, size_ - next_)) : chunk_;
            request(next_, len);
            next_ += len;
        }
    }
    void finished() {
        eof_ = true;
        inflight_.clear();  // behind the end: their answers are ignored
    }
    void closeHandle() noexcept {
        if (handle_.empty()) return;
        try {
            std::string f;
            putStr(f, handle_);
            handle_.clear();
            inflight_.clear();
            pipe_->send(FXP_CLOSE, f, false);
        } catch (...) {
        }
    }

    std::shared_ptr<SftpPipe> pipe_;
    std::string path_, handle_;
    SftpPipe::Answer stat_;
    std::deque<Pending> inflight_;
    uint64_t next_ = 0;
    uint64_t size_ = 0;
    int64_t mtime_ = 0;
    uint32_t chunk_ = kPipeChunk;
    bool eof_ = false;
    bool sawData_ = false;
};

class PipeWriter final : public RemoteWriter {
public:
    PipeWriter(std::shared_ptr<SftpPipe> pipe, const std::string& path, const WriteSpec& spec)
        : pipe_(std::move(pipe)), path_(path), next_(spec.offset) {
        std::string f;
        putStr(f, path);
        putU32(f, PF_WRITE | PF_CREAT | (spec.offset > 0 ? 0u : uint32_t{PF_TRUNC}));
        putU32(f, ATTR_PERMISSIONS);
        putU32(f, spec.mode);
        const Reply r = pipe_->call(FXP_OPEN, f);
        if (r.type != FXP_HANDLE) throwStatus(r, (spec.offset > 0 ? "Cannot open " : "Cannot create ") + quotePath(path));
        handle_ = std::string(Fields(r.body).str());
    }
    ~PipeWriter() override { abort(); }

    void write(const std::shared_ptr<std::string>& data, const ProgressFn& progress) override {
        for (size_t pos = 0; pos < data->size();) {
            reap(kPipeInflight - 1, progress);
            const size_t len = std::min<size_t>(kPipeChunk, data->size() - pos);
            std::string f;
            f.reserve(handle_.size() + 16 + len);
            putStr(f, handle_);
            putU64(f, next_);
            putStr(f, std::string_view(*data).substr(pos, len));
            inflight_.push_back(Pending{pipe_->send(FXP_WRITE, f), len});
            next_ += len;
            pos += len;
        }
        reap(kPipeInflight, progress);
    }

    /** Close and the time go out with the last data, so a small file needs one round trip for all of it. */
    void finish(int64_t mtime, const ProgressFn& progress) override {
        std::string h;
        putStr(h, handle_);
        handle_.clear();
        SftpPipe::Answer closed = pipe_->send(FXP_CLOSE, h);
        SftpPipe::Answer timeSet;
        if (mtime > 0) {
            std::string f;
            putStr(f, path_);
            putU32(f, ATTR_ACMODTIME);
            putU32(f, static_cast<uint32_t>(mtime));
            putU32(f, static_cast<uint32_t>(mtime));
            timeSet = pipe_->send(FXP_SETSTAT, f);
        }
        reap(0, progress);
        while (!pipe_->ready(closed)) progress(0);
        checkOk(pipe_->take(closed), "Closing " + quotePath(path_) + " failed");
        if (timeSet.valid()) {
            while (!pipe_->ready(timeSet)) progress(0);
            pipe_->take(timeSet);  // best effort: a server may refuse it
        }
    }

    void abort() noexcept override {
        if (handle_.empty()) return;
        try {
            std::string f;
            putStr(f, handle_);
            handle_.clear();
            pipe_->send(FXP_CLOSE, f, false);
        } catch (...) {
        }
    }

private:
    struct Pending {
        SftpPipe::Answer answer;
        size_t len = 0;
    };
    /** Takes the answers that are there, and waits until at most `limit` are missing. */
    void reap(size_t limit, const ProgressFn& progress) {
        uint64_t acked = 0;
        while (!inflight_.empty()) {
            if (!SftpPipe::isReady(inflight_.front().answer)) {
                if (inflight_.size() <= limit) break;
                if (!pipe_->ready(inflight_.front().answer)) {
                    progress(acked);  // may throw Cancelled
                    acked = 0;
                    continue;
                }
            }
            Pending p = std::move(inflight_.front());
            inflight_.pop_front();
            checkOk(pipe_->take(p.answer), "Write failed for " + quotePath(path_));
            acked += p.len;
        }
        progress(acked);
    }

    std::shared_ptr<SftpPipe> pipe_;
    std::string path_, handle_;
    std::deque<Pending> inflight_;
    uint64_t next_ = 0;
};

class PipeFs final : public RemoteFs {
public:
    PipeFs(std::shared_ptr<RemoteFs> base, std::shared_ptr<SftpPipe> pipe) : base_(std::move(base)), pipe_(std::move(pipe)) {}

    std::optional<SftpEntry> stat(const std::string& path, bool follow) override {
        const Reply r = pipe_->call(follow ? FXP_STAT : FXP_LSTAT, pathField(path));
        if (r.type != FXP_ATTRS) {
            const int code = statusCode(r);
            if (code == SSH_FX_NO_SUCH_FILE || code == SSH_FX_NO_SUCH_PATH) return std::nullopt;
            throwStatus(r, "Cannot access " + quotePath(path));
        }
        const Attrs a = parseAttrs(r.body);
        SftpEntry e;
        e.name = sftputil::remoteBaseName(path);
        e.path = path;
        e.mode = a.mode;
        e.type = sftputil::entryType(0, a.mode);
        e.size = static_cast<double>(a.size);
        e.mtime = int64_t{a.mtime} * 1000;
        e.permissions = sftputil::permissionsString(a.mode);
        e.uid = a.uid;
        e.gid = a.gid;
        return e;
    }
    void mkdir(const std::string& path, uint32_t mode) override {
        std::string f = pathField(path);
        putU32(f, ATTR_PERMISSIONS);
        putU32(f, mode);
        checkOk(pipe_->call(FXP_MKDIR, f), "Cannot create folder " + quotePath(path));
    }
    void unlink(const std::string& path) override {
        checkOk(pipe_->call(FXP_REMOVE, pathField(path)), "Cannot delete " + quotePath(path));
    }
    std::unique_ptr<RemoteReader> openRead(const std::string& path, uint64_t offset) override {
        return std::make_unique<PipeReader>(pipe_, path, offset);
    }
    std::unique_ptr<RemoteWriter> openWrite(const std::string& path, const WriteSpec& spec) override {
        return std::make_unique<PipeWriter>(pipe_, path, spec);
    }

    std::string protocol() const override { return base_->protocol(); }
    RemoteCapabilities capabilities() const override { return base_->capabilities(); }
    bool lost() const override { return base_->lost(); }
    std::string home() override { return base_->home(); }
    std::string realpath(const std::string& path) override { return base_->realpath(path); }
    std::vector<RemoteEntry> list(const std::string& path, bool statLinks, const std::atomic<bool>* cancel) override {
        return base_->list(path, statLinks, cancel);
    }
    void rename(const std::string& from, const std::string& to) override { base_->rename(from, to); }
    void rmdir(const std::string& path) override { base_->rmdir(path); }
    void removeTree(const std::string& path, const std::atomic<bool>* cancel) override { base_->removeTree(path, cancel); }
    void chmod(const std::string& path, uint32_t mode) override { base_->chmod(path, mode); }
    void setMtime(const std::string& path, int64_t mtime) override { base_->setMtime(path, mtime); }
    void close() override {}

private:
    static std::string pathField(const std::string& path) {
        std::string f;
        putStr(f, path);
        return f;
    }
    std::shared_ptr<RemoteFs> base_;
    std::shared_ptr<SftpPipe> pipe_;
};

}  // namespace

std::shared_ptr<SftpPipe> openSftpPipe(const std::weak_ptr<Transport>& transport) {
    auto st = std::make_shared<PipeState>();
    st->transport = transport;
    std::future<uint32_t> version = st->version.get_future();
    SshTransport* ssh = nullptr;
    if (const auto t = transport.lock()) ssh = t->asSsh();
    if (!ssh) throw ConnectionLost();
    runOnSsh(transport, [st, ssh](ssh_session session) {  // runs on `ssh` itself, so it is there
        ssh_channel ch = ssh_channel_new(session);
        if (!ch) throw SftpError(std::string("Cannot open a channel: ") + ssh_get_error(session));
        if (ssh_channel_open_session(ch) != SSH_OK || ssh_channel_request_sftp(ch) != SSH_OK) {
            const std::string msg = std::string("Cannot open another SFTP channel: ") + ssh_get_error(session);
            ssh_channel_free(ch);
            throw SftpError(msg);
        }
        try {
            ssh->keep(st);
        } catch (...) {
            ssh_channel_free(ch);
            throw;
        }
        st->ssh = ssh;
        st->channel = ch;
        ssh_callbacks_init(&st->cb);
        st->cb.userdata = st.get();
        st->cb.channel_data_function = onData;
        st->cb.channel_eof_function = onEnd;
        st->cb.channel_close_function = onEnd;
        st->cb.channel_write_wontblock_function = onWindow;
        ssh_set_channel_callbacks(ch, &st->cb);
        putU32(st->sending, 5);
        st->sending.push_back(static_cast<char>(FXP_INIT));
        putU32(st->sending, 3);
        st->flush();
    });
    auto pipe = std::make_shared<SftpPipe>(st);  // closes the channel if this fails
    const auto until = Clock::now() + kStartTimeout;
    while (version.wait_for(kTick) != std::future_status::ready) {
        const auto t = transport.lock();
        if (!t || !t->asSsh() || !t->asSsh()->isConnected()) throw ConnectionLost();
        if (Clock::now() > until) throw SftpError("The server did not start another SFTP session");
    }
    const uint32_t v = version.get();
    if (v == 0) st->throwDead();
    if (v < 3) throw SftpError("The server speaks SFTP version " + std::to_string(v));
    return pipe;
}

bool pipeAlive(const SftpPipe& pipe) { return pipe.alive(); }
void closePipe(SftpPipe& pipe) noexcept { pipe.close(); }

std::shared_ptr<RemoteFs> makePipeFs(std::shared_ptr<RemoteFs> base, std::shared_ptr<SftpPipe> pipe) {
    return std::make_shared<PipeFs>(std::move(base), std::move(pipe));
}

}  // namespace st::sftpimpl
