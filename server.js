// 青空文庫 縦書き玉モード動画: 手元のサーバー。画面を配り、ヘッドレスの Chrome / Edge で各ページを 1 回ずつ描き、
// 玉とマスクの合成はここで 1 コマずつ行い、ffmpeg に渡して MP4 にする。外部の部品は使わない。
"use strict";
const http = require("node:http"), fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const zlib = require("node:zlib"), crypto = require("node:crypto"), { spawn, spawnSync } = require("node:child_process");

const ROOT = __dirname, PUB = path.join(ROOT, "public"), OUT = path.join(ROOT, "output");
const PORT = Number(process.env.PORT) || 8787;
fs.mkdirSync(OUT, { recursive: true });

// ---- ブラウザと ffmpeg を探す ----
function findBrowser() {
  if (process.env.BROWSER_PATH && fs.existsSync(process.env.BROWSER_PATH)) return process.env.BROWSER_PATH;
  const c = [];
  if (process.platform === "win32") {
    for (const base of [process.env["PROGRAMFILES"], process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA]) if (base) {
      c.push(path.join(base, "Google/Chrome/Application/chrome.exe"), path.join(base, "Microsoft/Edge/Application/msedge.exe"));
    }
  } else if (process.platform === "darwin") {
    c.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Chromium.app/Contents/MacOS/Chromium");
  } else {
    for (const n of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "microsoft-edge-stable"]) {
      for (const d of (process.env.PATH || "").split(path.delimiter)) if (fs.existsSync(path.join(d, n))) c.push(path.join(d, n));
    }
  }
  return c.find((p) => fs.existsSync(p)) || null;
}
function findFfmpeg() {
  const names = process.platform === "win32" ? ["ffmpeg.exe"] : ["ffmpeg"];
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) return process.env.FFMPEG_PATH;
  for (const d of [path.join(ROOT, "bin"), ...(process.env.PATH || "").split(path.delimiter)]) for (const n of names) if (d && fs.existsSync(path.join(d, n))) return path.join(d, n);
  return null;
}

// ---- Chrome DevTools Protocol（Node の WebSocket を使う）----
class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.waiting = new Map(); this.events = [];
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.id && this.waiting.has(m.id)) { const { res, rej } = this.waiting.get(m.id); this.waiting.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
      else if (m.method) this.events.forEach((f) => f(m));
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((res, rej) => { this.waiting.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, method, params, sessionId })); });
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launchBrowser() {
  const exe = findBrowser();
  if (!exe) throw new Error("Chrome か Edge が見つかりません。BROWSER_PATH で場所を指定してください。");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aozora-orb-"));
  const proc = spawn(exe, ["--headless=new", "--remote-debugging-port=0", "--user-data-dir=" + dir, "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  let port = 0;
  for (let i = 0; i < 200 && !port; i++) {
    await sleep(100);
    try { port = Number(fs.readFileSync(path.join(dir, "DevToolsActivePort"), "utf8").split("\n")[0]); } catch {}
  }
  if (!port) { proc.kill(); throw new Error("ブラウザを起動できませんでした"); }
  const ver = await (await fetch("http://127.0.0.1:" + port + "/json/version")).json();
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  const cdp = new CDP(ws);
  return { cdp, close() { try { ws.close(); } catch {} proc.kill(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} } };
}

async function openPage(cdp, url, w, h) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false }, sessionId);
  await cdp.send("Page.enable", {}, sessionId);
  const loaded = new Promise((res) => cdp.events.push((m) => { if (m.sessionId === sessionId && m.method === "Page.loadEventFired") res(); }));
  await cdp.send("Page.navigate", { url }, sessionId);
  await loaded;
  return { sessionId, targetId };
}
async function evaluate(cdp, sessionId, expression) {
  const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function shot(cdp, sessionId) {
  const r = await cdp.send("Page.captureScreenshot", { format: "png" }, sessionId);
  return Buffer.from(r.data, "base64");
}
function pngToRgba(png, w, h) {
  const r = spawnSync(findFfmpeg(), ["-v", "error", "-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"], { input: png, maxBuffer: w * h * 4 + 1024 });
  if (r.status !== 0) throw new Error("PNG を読めません: " + r.stderr);
  return new Uint8ClampedArray(r.stdout.buffer, r.stdout.byteOffset, w * h * 4);
}

// ---- 書き出し ----
const jobs = new Map();

async function exportJob(job) {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error("ffmpeg が見つかりません。PATH に通すか、bin フォルダーに置いてください。");
  const cfg = job.cfg, { width: w, height: h, fps } = cfg;
  job.state = "描画の準備中";
  const browser = await launchBrowser();
  job.browser = browser;
  try {
    const { sessionId } = await openPage(browser.cdp, "http://127.0.0.1:" + PORT + "/render.html", w, h);
    const count = await evaluate(browser.cdp, sessionId, "renderLoad(" + JSON.stringify(job.text) + ", " + JSON.stringify(cfg) + ")");
    const from = Math.max(1, job.from || 1), to = Math.min(count, job.to || count);
    job.pages = count; job.total = 0; job.done = 0;
    const file = path.join(OUT, job.name);
    const ff = spawn(ffmpeg, ["-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", w + "x" + h, "-r", String(fps), "-i", "pipe:0",
      "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file], { stdio: ["pipe", "ignore", "pipe"] });
    let ffErr = ""; ff.stderr.on("data", (d) => { ffErr += d; });
    const ffDone = new Promise((res, rej) => { ff.on("close", (c) => (c === 0 ? res() : rej(new Error("ffmpeg: " + ffErr)))); ff.stdin.on("error", () => {}); });
    const write = (buf) => ff.stdin.write(buf) ? Promise.resolve() : new Promise((r) => ff.stdin.once("drain", r));
    const out = new Uint8ClampedArray(w * h * 4);
    const t0 = Date.now();
    const plans = [];
    for (let p = from; p <= to; p++) {
      const info = await evaluate(browser.cdp, sessionId, "renderPage(" + (p - 1) + ")");
      const passes = Orb.buildPasses(info, cfg);
      const end = passes.length ? passes[passes.length - 1].t0 + passes[passes.length - 1].dur + (cfg.pause + cfg.turnPause) / 1000 : 1;
      plans.push({ p, info, passes, frames: Math.max(1, Math.round(end * fps)) });
      job.total += plans[plans.length - 1].frames;
    }
    job.state = "書き出し中";
    for (const { p, info, passes, frames } of plans) {
      if (job.cancel) break;
      await evaluate(browser.cdp, sessionId, "renderPage(" + (p - 1) + ', "base")');
      const base = pngToRgba(await shot(browser.cdp, sessionId), w, h);
      await evaluate(browser.cdp, sessionId, "renderPage(" + (p - 1) + ', "ink")');
      const ink = pngToRgba(await shot(browser.cdp, sessionId), w, h);
      const page = { ...info, base, ink, w, h };
      for (let f = 0; f < frames; f++) {
        if (job.cancel) break;
        Orb.compose(page, passes, f / fps, cfg, out);
        await write(Buffer.from(out.buffer, out.byteOffset, out.length));
        job.done++;
      }
      job.page = p;
    }
    ff.stdin.end();
    await ffDone;
    job.seconds = (Date.now() - t0) / 1000;
    if (job.cancel) { fs.rmSync(file, { force: true }); job.state = "中止"; }
    else { job.state = "完了"; job.file = file; }
  } finally { browser.close(); job.browser = null; }
}

// ---- HTTP ----
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".mp4": "video/mp4" };
function json(res, code, obj) { res.writeHead(code, { "content-type": "application/json; charset=utf-8" }); res.end(JSON.stringify(obj)); }
function body(req, limit = 64 << 20) {
  return new Promise((res, rej) => { const cs = []; let n = 0; req.on("data", (c) => { n += c.length; if (n > limit) rej(new Error("大きすぎます")); cs.push(c); }); req.on("end", () => res(Buffer.concat(cs))); });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  try {
    if (url.pathname === "/api/status") return json(res, 200, { browser: findBrowser(), ffmpeg: findFfmpeg() });
    if (url.pathname === "/api/decode" && req.method === "POST") {       // zip / txt の中身を文字にする
      const buf = await body(req), name = decodeURIComponent(req.headers["x-name"] || "");
      if (/\.zip$/i.test(name) || (buf[0] === 0x50 && buf[1] === 0x4b)) {
        const r = await Aozora.unzipText(buf, async (d) => zlib.inflateRawSync(d));
        return json(res, 200, r);
      }
      return json(res, 200, { name, ...Aozora.decode(buf) });
    }
    if (url.pathname === "/api/export" && req.method === "POST") {
      const b = JSON.parse((await body(req)).toString());
      const cfg = { ...Orb.DEFAULTS, ...b.cfg };
      for (const k of ["width", "height"]) if (cfg[k] % 2) cfg[k]--;
      const id = crypto.randomBytes(6).toString("hex");
      const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
      const job = { id, cfg, text: String(b.text || ""), from: b.from, to: b.to, name: "aozora-orb-" + stamp + "-" + id + ".mp4", state: "待機", done: 0, total: 0 };
      jobs.set(id, job);
      exportJob(job).catch((e) => { job.state = "エラー"; job.error = e.message; if (job.browser) job.browser.close(); });
      return json(res, 200, { id });
    }
    const m = url.pathname.match(/^\/api\/job\/([0-9a-f]+)$/);
    if (m) {
      const job = jobs.get(m[1]);
      if (!job) return json(res, 404, { error: "ありません" });
      if (url.searchParams.get("cancel")) job.cancel = true;
      return json(res, 200, { state: job.state, done: job.done, total: job.total, pages: job.pages, page: job.page, error: job.error, seconds: job.seconds, name: job.file ? job.name : null, file: job.file || null });
    }
    const d = url.pathname.match(/^\/output\/([\w.-]+\.mp4)$/);
    if (d) {
      const f = path.join(OUT, d[1]);
      if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "content-type": "video/mp4", "content-disposition": 'attachment; filename="' + d[1] + '"' });
      return fs.createReadStream(f).pipe(res);
    }
    let p = url.pathname === "/" ? "/index.html" : url.pathname;
    p = path.normalize(p).replace(/^([\\/])+/, "");
    const file = path.join(PUB, p);
    if (!file.startsWith(PUB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(fs.readFileSync(file));
  } catch (e) { json(res, 500, { error: e.message }); }
});

require("./public/aozora.js");
require("./public/orb.js");

if (require.main === module) {
  server.listen(PORT, "127.0.0.1", () => {
    const url = "http://127.0.0.1:" + PORT + "/";
    console.log("青空文庫 縦書き玉モード動画: " + url);
    console.log("ブラウザ: " + (findBrowser() || "見つかりません") + " / ffmpeg: " + (findFfmpeg() || "見つかりません"));
    if (!process.env.NO_OPEN) {
      const cmd = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
      try { spawn(cmd[0], cmd[1], { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch {}
    }
  });
}
module.exports = { findBrowser, findFfmpeg, launchBrowser, openPage, evaluate, shot, pngToRgba };
