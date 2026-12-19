#pragma once
// The folder an SSH terminal's shell is in, asked of the server when SFTP opens from that terminal (the side panel,
// or a file manager linked to it). Typed text can't tell the folder (completion, aliases, `cd -`, scripts), so one short
// exec channel on the terminal's own connection looks at the server's processes:
//   - the terminal's shell is the one process with a terminal under this connection's sshd process (the parent of
//     the exec command, as `exec sh -c` replaces the login shell);
//   - the folder is used only when the program in front on that terminal (its foreground process group's leader) is a
//     known shell, i.e. the shell sits at its prompt: a nested shell counts, mc / tmux / vim / su / a running command
//     don't;
//   - the folder comes from /proc/<pid>/cwd (Linux), else lsof (macOS, BSD).
// The answer is printed between marker lines, as bash runs ~/.bashrc for exec commands and may print other things.
// Anything uncertain gives a reason instead of a path, and the caller opens its default folder.
#include <chrono>
#include <memory>
#include <string>

namespace st {
class Transport;
}

namespace st::sftpimpl {

struct ShellFolder {
    /** The shell's folder (absolute), or "" with a reason. */
    std::string path;
    /** Why the folder is not known, for the event log (e.g. "mc is running in the terminal"). */
    std::string reason;
};

/** The POSIX sh script of the probe (one line: csh / tcsh login shells reject newlines inside quotes). */
std::string shellFolderScript();
/** The exec command: `exec sh -c '<script>'`, whatever the login shell is. */
std::string shellFolderCommand();
/** Reads the probe's output (anything around the markers is ignored). */
ShellFolder parseShellFolder(const std::string& output);

/**
 * Runs the probe on `transport` (a connected SSH transport) and waits up to `timeout` for its answer. Never throws for
 * the server's sake (a refused exec, no answer, a lost connection): those give a reason. Background thread only.
 */
ShellFolder probeShellFolder(const std::weak_ptr<Transport>& transport,
                             std::chrono::milliseconds timeout = std::chrono::milliseconds(2000));

}  // namespace st::sftpimpl
