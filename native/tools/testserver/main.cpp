// Standalone test SSH server for manual / end-to-end testing.
// Usage: st_testserver [--port N] [--user U] [--password P] [--sftp-root DIR] [--authorized-keys FILE]
//                      [--banner TEXT] [--host-key-type ed25519|rsa|ecdsa] [--host-key-file FILE]
//                      [--sftp on|off] [--exec-shell sh|PATH] [--only-sha1-rsa] [--delay MS]
//   --host-key-file F    use the host key in F (OpenSSH private key); a missing F is created with a new key of
//                        --host-key-type, so a restarted server keeps its key
//   --sftp off           refuse the SFTP subsystem (clients fall back to SCP)
//   --exec-shell sh      run exec requests through a real shell in the SFTP root (real ls / scp): Git for Windows'
//                        sh.exe on Windows ("git" works too), /bin/sh elsewhere
//   --only-sha1-rsa      play a server older than OpenSSH 7.2: an RSA host key offered only as ssh-rsa, and only SHA-1
//                        signatures accepted from RSA user keys (implies --host-key-type rsa)
//   --delay MS           a far-away server: every SFTP answer comes MS milliseconds after its request
// Prints "LISTENING <port> <host key fingerprint>" and runs until stdin is closed or Ctrl+C. The line "events" on
// stdin prints what the server saw so far (connect, auth:password:ok, direct-tcpip:host:port, ...), then ".".
#include "TestServers.h"

#include <libssh/libssh.h>

#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>

namespace {

/** Creates `file` with a new private key of `type` ("ed25519" | "rsa" | "ecdsa") unless it exists. */
void ensureHostKeyFile(const std::filesystem::path& file, const std::string& type) {
    if (std::filesystem::exists(file)) return;
    enum ssh_keytypes_e t = SSH_KEYTYPE_ED25519;
    if (type == "rsa") t = SSH_KEYTYPE_RSA;
    else if (type == "ecdsa") t = SSH_KEYTYPE_ECDSA_P256;
    ssh_pki_ctx ctx = nullptr;
    if (t == SSH_KEYTYPE_RSA) {
        int bits = 2048;
        ctx = ssh_pki_ctx_new();
        if (ctx) ssh_pki_ctx_options_set(ctx, SSH_PKI_OPTION_RSA_KEY_SIZE, &bits);
    }
    ssh_key key = nullptr;
    const int rc = ssh_pki_generate_key(t, ctx, &key);
    ssh_pki_ctx_free(ctx);
    if (rc != SSH_OK) throw std::runtime_error("cannot generate a host key");
    const int saved = ssh_pki_export_privkey_file(key, nullptr, nullptr, nullptr, file.string().c_str());
    ssh_key_free(key);
    if (saved != SSH_OK) throw std::runtime_error("cannot write the host key to " + file.string());
}

}  // namespace

int main(int argc, char** argv) {
    st::test::TestSshServerOptions o;
    o.port = 2222;
    try {
        for (int i = 1; i < argc; ++i) {
            const std::string k = argv[i];
            auto value = [&]() -> std::string {
                if (i + 1 >= argc) throw std::invalid_argument(k + " needs a value");
                return argv[++i];
            };
            if (k == "--port") o.port = std::stoi(value());
            else if (k == "--user") o.username = value();
            else if (k == "--password") o.password = value();
            else if (k == "--sftp-root") o.sftpRoot = value();
            else if (k == "--banner") o.banner = value();
            else if (k == "--host-key-type") o.hostKeyType = value();
            else if (k == "--host-key-file") o.hostKeyFile = value();
            else if (k == "--sftp") o.enableSftp = value() != "off";
            else if (k == "--only-sha1-rsa") o.onlySha1Rsa = true;
            else if (k == "--delay") o.sftpDelayMs = std::stoi(value());
            else if (k == "--exec-shell") {
                const std::string v = value();
                o.execShell = v == "sh" || v == "git" ? st::test::posixShell() : std::filesystem::path(v);
                if (o.execShell.empty()) {
                    std::cerr << "No shell with ls and scp was found (Windows: Git for Windows)\n";
                    return 2;
                }
            } else if (k == "--authorized-keys") {
                std::ifstream f(value());
                for (std::string line; std::getline(f, line);)
                    if (!line.empty() && line[0] != '#') o.authorizedKeys.push_back(line);
            } else {
                std::cerr << "unknown option " << k << "\n";
                return 2;
            }
        }
        if (o.onlySha1Rsa) o.hostKeyType = "rsa";
        if (!o.hostKeyFile.empty()) ensureHostKeyFile(o.hostKeyFile, o.hostKeyType);
    } catch (const std::exception& e) {
        std::cerr << e.what() << "\n";
        return 2;
    }
    try {
        st::test::TestSshServer server(o);
        std::cout << "LISTENING " << server.port() << " " << server.hostKeyFingerprint() << std::endl;
        // Block until stdin closes (or the process is killed).
        for (std::string line; std::getline(std::cin, line);) {
            if (line == "events") {
                for (const auto& e : server.events()) std::cout << e << "\n";
                std::cout << "." << "\n";
            }
            std::cout.flush();
        }
    } catch (const std::exception& e) {
        std::cerr << "error: " << e.what() << "\n";
        return 1;
    }
    return 0;
}
