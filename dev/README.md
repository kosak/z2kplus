# Local Z2K on Apple Silicon

Use a Mac with Homebrew and Apple virtualization support. The Ubuntu 22.04
ARM64 VM uses four virtual CPUs, 6 GiB of memory and a 24 GiB sparse disk.
The first build needs internet access and takes several minutes. It installs
Node.js 22.24.0 and ANTLR 4.11.1 in the guest and seeds two sample messages.
No production credentials or chat archive are required.

From the repository root, run

```sh
brew install lima
./dev/z2k start
```

Open [local Z2K](https://localhost:8443/) and accept the self-signed
certificate for this local site only. Use the password form with **alice**
or **bob** and password **z2k-local**. Use a private browser window for the
second account. Google login is unconfigured. The page loads some assets
from CDNs.

Keep the VM on Lima's default private network. These credentials are public
test values. Use a dedicated VM because the installer writes to system
directories inside the guest. Lima mounts this checkout read-only. Keep it
in the same location while using this VM.

## Development commands

| Command | Effect |
| --- | --- |
| `./dev/z2k build` | Copy current frontend sources, rebuild both services and restart them. Refresh the browser afterward. |
| `./dev/z2k status` | Check the sessions, backend port and guest and host HTTPS endpoints. |
| `./dev/z2k test` | Build and run the full C++ test suite inside the running VM. |
| `./dev/z2k smoke` | Sign in, post one message as Alice and search for it as Bob over HTTPS and WebSockets. The message stays in the test archive. |
| `./dev/z2k stop` | Shut down the VM, retaining data. |
| `./dev/z2k start` | Start the VM, rebuild and launch the services. |

## Troubleshooting

- If installation is interrupted, rerun `./dev/z2k start`. Incomplete
  dependency installs are retried. Only one install, build or test can run
  at a time in a VM. The lock releases when the command exits.
- Startup repairs missing test accounts and renews the local certificate
  when it expires within a day or its key is missing. Your browser may
  ask you to accept the replacement localhost certificate.
- If a download fails checksum verification, check the connection and
  retry. Do not skip the check.
- If the name `z2k` or port 8443 is taken, run
  `export Z2K_VM=z2k-alt Z2K_PORT=18443` before the first start. Use the same
  variables for subsequent commands and open https://localhost:18443/.
  Lima sets the port and checkout mount when creating the VM.
- Run `limactl list` to check VM status. Use `limactl shell z2k` to inspect
  the guest, substituting your VM name if necessary. Check
  `~/z2k-dev/backend.log` and `~/z2k-dev/web.log` for startup failures.
- Messages, media and the index live in `~/z2k-dev/data` inside the VM.
  Deleting the VM deletes these files.
