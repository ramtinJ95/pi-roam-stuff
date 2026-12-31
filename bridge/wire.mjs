// Trusted local, private Unix sockets. One request per connection. Streams
// begin with a snapshot; clients re-subscribe instead of replaying commands.
import { createConnection, createServer } from "node:net";
import { once } from "node:events";
import { lstat, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

export function problem(code, message) {
  return Object.assign(new Error(message), { code });
}

export function lines(socket, consume) {
  let pending = "";
  socket.setEncoding("utf8").on("data", chunk => {
    pending += chunk;
    let at;
    while ((at = pending.indexOf("\n")) !== -1) {
      const row = pending.slice(0, at);
      pending = pending.slice(at + 1);
      try { consume(JSON.parse(row)); } catch (error) { socket.destroy(error); return; }
    }
    if (pending.length > 4 * 1024 * 1024) socket.destroy(Error("Oversize RPC frame"));
  });
}

export function rpc(socketPath, method, params, timeout = 15000) {
  return request(socketPath, method, params, timeout, false);
}

export function hold(socketPath, method, params) {
  return request(socketPath, method, params, 5000, true);
}

function request(socketPath, method, params, timeout, keep) {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const s = createConnection(socketPath);
    s.once("error", reject);
    s.once("close", () => reject(problem("closed", "Disconnected before reply")));
    s.setTimeout(timeout, () => s.destroy(problem("timeout", "Timed out: " + method)));
    s.once("connect", () => s.write(JSON.stringify({ id, method, params }) + "\n"));
    lines(s, frame => {
      if (frame.id !== id) throw Error("Unexpected RPC id");
      if (keep && !frame.error) {
        s.setTimeout(0);
        return resolve(s);
      }
      s.destroy();
      if (frame.error) reject(problem(frame.error.code, frame.error.message));
      else resolve(frame.result);
    });
  });
}

export async function listen(path, handle) {
  if (Buffer.byteLength(path) > 102) throw Error("Unix socket path too long: " + path);
  const dir = await lstat(dirname(path));
  if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o077))
    throw Error("Expected private socket directory: " + dirname(path));
  const conns = new Set();
  const server = createServer(socket => {
    conns.add(socket);
    socket.on("close", () => conns.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.setTimeout(8000, () => socket.destroy());
    let accepted = false;
    lines(socket, frame => {
      if (accepted) throw Error("One request per socket");
      accepted = true;
      socket.setTimeout(0);
      const { id, method, params } = frame;
      const send = obj => {
        if (socket.destroyed) return;
        if (socket.writableLength > 4 * 1024 * 1024) return socket.destroy();
        socket.write(JSON.stringify(obj) + "\n");
      };
      // Register listeners in the same synchronous step as sending a snapshot.
      const channel = { send, socket, result: result => send({ id, result }) };
      Promise.resolve().then(() => handle(method, params, channel)).then(result => {
        if (result !== STREAM) {
          channel.result(result);
          socket.end();
        }
      }, error => {
        send({ id, error: { code: error.code || "failed", message: error.message } });
        socket.end();
      });
    });
  });
  const bind = async () => {
    const ready = once(server, "listening");
    server.listen(path);
    await ready;
  };
  try { await bind(); }
  catch (e) {
    if (e.code !== "EADDRINUSE" || !(await lstat(path)).isSocket()) throw e;
    // Never unlink a listening service.
    const probe = createConnection(path);
    try { await once(probe, "connect"); throw e; }
    catch (err) { if (err.code !== "ECONNREFUSED") throw err; }
    finally { probe.destroy(); }
    await unlink(path);
    await bind();
  }
  return () => {
    for (const s of conns) s.destroy();
    server.close();
  };
}
export const STREAM = Symbol("stream");
