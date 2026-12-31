# Rex bridge transport

`await forward({ binary, server, local, remote, label, onExit })` starts one foreground
`rex forward new -L local:remote` and returns an async cleanup function.

- Pass trusted **operator configuration**, not values supplied by an agent. `binary` is
  an absolute path. `server` is an explicit `unix:///absolute/path` to the isolated Rex
  server's private, user-owned socket. No default, focus, named host or autostart.
- `label` is the nonsecret label or full ID of an **existing Rex session** on that
  server. The tunnel is a block there. No session or terminal is created.
- Use short, absolute paths without colons. `local` must not exist, even as a stale
  socket. Its directory must be private (0700) and owned by you. `remote` is the
  bridge socket as seen by the Rex server. Reserve one local path per forward.

Startup checks the active tunnel via `forward ls --json`, **not** RPC readiness.
Connect RPC to `local`. Rex may reconnect without exiting; handle dropped RPC streams
as disconnections and reconcile existing assignments. `onExit(error)` reports an
unexpected CLI exit once, even when closing the tunnel block externally returns code 0.
Startup failures reject instead. In `finally` and on shutdown, await cleanup to interrupt
Rex and remove the tunnel. A forced kill can leave an orphaned block or stale socket.

## Isolated test

```sh
TRIAL_REX_BINARY=/absolute/path/to/rex node --test transport/forward.test.mjs
```

Without the variable only validation runs. Tested with Rex 1.1.0-preview.4 on macOS,
using a disposable Unix-only server, private HOME/config/state, no restore or fs block,
a sleep session and a socket stub. No network or second machine tested.

## Optional execution station

Live Studio assignments are local only. Remote live dispatch needs a verified Roam machine and folder mapping; this transport alone does not grant one.

The default `second` demonstration uses two Unix-only servers on this Mac.
The following is a separate operator setup. It requires two **trusted** hosts
in the **same** trust domain and an independently authenticated Rex connection.
Don't share a socket, deployment or gateway between work and home.

1. On the execution host, use a separate source copy (not `.lab`, caches, keys
   or profiles). Include the sibling `../rex-stuff/src/rex-client.mjs`.
   The station doesn't start Roam or need Igor/pstack staging. Use absolute
   `LAB_NODE` and `LAB_REX_BIN` paths if the Mac defaults don't apply.
   Run `./lab station peer-studio`. This starts its own local Rex and prints
   the absolute path ending in `.lab/peer-studio/fleet.sock`. Keep paths short.
2. On the stopped controller run `./lab status` to initialize its private
   `.lab/links` directory. Using your separate approved Rex connection,
   forward **only** that fleet socket to `$PWD/.lab/links/peer-studio.sock`.
   For example, with the appropriate isolated Rex client configuration:

   ```sh
   umask 077
   rex --server "$APPROVED_SERVER" --autostart=false forward new --session "$LINK_SESSION" \
     -L "$PWD/.lab/links/peer-studio.sock:$REMOTE_FLEET_SOCKET"
   ```

   Keep the forward alive. The target socket must be reachable by the Rex
   server's account. The fleet socket **is controller authority**: no public
   listener, general-purpose proxy, shared account, or remote forwarding of
   `worker.sock`, `control.sock` or `operator.sock`.
3. In a second terminal on the controller, `./lab up --peer peer-studio`.
   Check for the station in `./lab status` and the Rex worker picker.
   For operator access use `./lab peek ID` or `./lab takeover ID` **on the
   execution host**. To stop: controller `./lab down`, end the forward, station
   `./lab down`. Do not copy project checkouts back implicitly.

Verified with independent controller and station directories, a real Rex
Unix forward, question, answer and artifact on one Mac. Not verified on
another OS, a real remote host or a phone. Network connections and trust
configuration are intentionally outside the launcher.
