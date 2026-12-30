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

## Saved query release checks

Use a separate VM, unused port and disposable browser profiles. Keep browsers
closed during the probe so Alice starts with no saved state on the server.
From the checkout root, with the same environment throughout, run

```sh
export Z2K_VM=z2k-saved-test Z2K_PORT=18443
./dev/z2k start  # for a new or stopped VM
./dev/z2k build && ./dev/z2k test && ./dev/z2k smoke
limactl shell "$Z2K_VM" bash -lc 'cd ~/z2k-dev/frontend && npm test'
limactl shell "$Z2K_VM" bash -c 'script="$PWD/dev/saved-queries-smoke.cjs"; cd ~/z2k-dev/frontend && node "$script"'
```

The probe signs in twice as Alice and once as Bob. Both Alice sessions must
see creation and deletion. A stale edit must leave the empty list intact
on reconnect. Bob must see no saved updates through his ping acknowledgment.
The probe only saves its unique marker. It reads all
logged and unlogged archive files before reporting success. Check the file
list and byte counts before restarting. Run `./dev/z2k build` before repeating
the probe to clear the in-memory list.

Saved names and expressions are plaintext in browser storage and visible to
the server. Existing traffic logs may contain the entire list. Running a search also exposes the expression to the usual query
URLs, validation and subscriptions. The server forgets saved queries on
restart. If all browser copies are gone too, the list is lost.

Like filters, saved queries sync as a whole list. The browser keeps one entry
per authenticated user, including the version and a pending flag for a save
that navigates away. Each accepted edit gets the server time in Unix seconds.
An older proposal receives the server list. Only the editing tab receives
`Accepted` or `Rejected`. Reads and peer broadcasts receive `Update` and leave
any pending edit alone. Equal timestamps favor the server
for a read and the incoming list for an edit. There is no merge or history.
Two edits in one second can overwrite one another. After a restart, editing
an older restored list can supersede changes on a device still offline.

### Browser acceptance

Use [the test origin](https://localhost:18443/) and independent profiles.
For each restart, close the tabs first and run `./dev/z2k stop` followed by
`./dev/z2k start`. Keep the browser storage.

1. Save as Alice in profile A. Close it, restart, then sign in as Alice in
   fresh profile B. Expect an empty list. Reopen A and verify both see the
   saved query. Close A, delete the last item in B and restart. Reconnect B
   then A and verify both stay empty.
2. Save a query in both profiles by syncing. Close A and change the query
   in B. Close B and restart. Reconnect A first and edit the old copy.
   Wait at least a second between edits so the timestamps differ.
   Reconnect B. Verify the more recently edited list from A wins on both
   devices. Repeat with more than 32 edits before reconnecting B.
3. Save with This Tab and reload immediately. Verify the list contains
   one copy of the saved query. Sign out and sign in as Bob. Check Back and reload for any Alice
   entries. Repeat with Google sign-in only on a configured test origin.
4. In desktop and mobile Safari on a trusted test origin, try Beginning,
   End, Zgram ID and Timestamp. Rename each and verify the starting point
   survives, including timestamp seconds. Beginning reopens as Zgram ID 0,
   just as it does for a running search. Check that editing and deleting
   leave running tabs, reading positions and unread counts unchanged.
   Check keyboard focus on opening and closing dialogs.
5. Try Open All with four saved queries. With pop-ups allowed, verify all
   four open once and the original tab stays put. With blocking enabled,
   check that the first new tab shows three remaining. Click Open Next in
   each new tab. The previous prompt should disappear and the count should
   decrease to two, then one, then no prompt. A blocked click should leave
   the prompt available. Also test dismissal and Retry Remaining after
   allowing pop-ups. Verify that retries don't duplicate open tabs.

Record any unavailable browser or login checks as unverified. Run
`./dev/z2k stop` when finished and retain the VM for diagnosis on failure.
