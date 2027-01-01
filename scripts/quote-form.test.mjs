import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, statSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(root, "site.config.json"), "utf8"));
const quotePages = [
  { path: "/", formId: "home-quote-form", prefix: "home" },
  { path: "/get-a-quote/", formId: "quote-quote-form", prefix: "quote" },
  { path: "/painters-decorators-tyrone/", formId: "tyrone-quote-form", prefix: "tyrone" },
  { path: "/painters-decorators-fermanagh/", formId: "fermanagh-quote-form", prefix: "fermanagh" }
];

const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8"
};

function startStaticServer() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith("/")) rel += "index.html";
    const file = join(root, rel.replace(/^\//, ""));
    if (!file.startsWith(root)) {
      res.writeHead(403);
      res.end();
      return;
    }
    try {
      const stat = statSync(file);
      const target = stat.isDirectory() ? join(file, "index.html") : file;
      const body = readFileSync(target);
      res.writeHead(200, { "content-type": mime[extname(target)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end("not found");
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, origin: `http://127.0.0.1:${port}` });
    });
  });
}

function chromeBinary() {
  return process.env.CHROME_PATH || "google-chrome";
}

async function waitForJson(url, attempts = 50) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return response.json();
    } catch {
      // Chrome is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpPage {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
        return;
      }
      const handlers = this.listeners.get(message.method) || [];
      for (const handler of handlers) handler(message.params || {});
    });
  }

  send(method, params = {}) {
    const id = ++this.nextId;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
  }

  on(method, handler) {
    const handlers = this.listeners.get(method) || [];
    handlers.push(handler);
    this.listeners.set(method, handlers);
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || "Evaluation failed");
    }
    return result.result?.value;
  }
}

async function connectPage(port) {
  const pages = await waitForJson(`http://127.0.0.1:${port}/json/list`);
  const pageInfo = pages.find((entry) => entry.type === "page") || pages[0];
  const ws = new WebSocket(pageInfo.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  const page = new CdpPage(ws);
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("Fetch.enable", {
    patterns: [{ urlPattern: "*formsubmit.co*", requestStage: "Request" }]
  });
  return page;
}

function fillAndSubmitScript(prefix, formId) {
  return `(() => {
    const form = document.getElementById(${JSON.stringify(formId)});
    form.querySelector("[name='name']").value = "Test Visitor";
    form.querySelector("[name='phone']").value = "07900000000";
    form.querySelector("[name='email']").value = "visitor@example.com";
    form.querySelector("[name='service']").value = "Interior painting";
    form.querySelector("[name='town']").value = "Omagh";
    form.querySelector("[name='timescale']").value = "Within a month";
    form.querySelector("[name='message']").value = "Please quote for the living room.";
    form.setAttribute("data-submit-timeout", "400");
    form.requestSubmit();
    return true;
  })()`;
}

function pageStateScript(formId) {
  return `(() => {
    const form = document.getElementById(${JSON.stringify(formId)});
    const error = form.querySelector(".quote-error");
    const thanks = form.parentElement.querySelector(".quote-thanks");
    const phone = error && error.querySelector("a[href='tel:${config.phoneTel}']");
    const email = error && error.querySelector("a[href='mailto:${config.email}']");
    return {
      href: location.href,
      formHidden: form.hidden,
      thanksHidden: thanks ? thanks.hidden : true,
      errorHidden: error ? error.hidden : true,
      errorText: error ? error.textContent : "",
      hasPhoneLink: Boolean(phone),
      hasEmailLink: Boolean(email),
      name: form.querySelector("[name='name']").value,
      phone: form.querySelector("[name='phone']").value,
      email: form.querySelector("[name='email']").value,
      town: form.querySelector("[name='town']").value,
      message: form.querySelector("[name='message']").value,
      service: form.querySelector("[name='service']").value,
      timescale: form.querySelector("[name='timescale']").value,
      submitDisabled: form.querySelector("button[type='submit']").disabled
    };
  })()`;
}

describe("enquiry form delivery", () => {
  let origin;
  let server;
  let chrome;
  let userDataDir;
  let page;
  let formSubmitMode = "success";
  let intercepted = [];

  before(async () => {
    ({ server, origin } = await startStaticServer());
    userDataDir = mkdtempSync(join(tmpdir(), "quote-form-chrome-"));
    const debugPort = 9223;
    chrome = spawn(chromeBinary(), [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      "about:blank"
    ], { stdio: "ignore" });
    page = await connectPage(debugPort);
    const corsHeaders = [
      { name: "Access-Control-Allow-Origin", value: "*" },
      { name: "Access-Control-Allow-Headers", value: "*" },
      { name: "Access-Control-Allow-Methods", value: "POST, OPTIONS" }
    ];
    page.on("Fetch.requestPaused", async (params) => {
      const requestId = params.requestId;
      try {
        if (params.request.method === "OPTIONS") {
          await page.send("Fetch.fulfillRequest", {
            requestId,
            responseCode: 204,
            responseHeaders: corsHeaders
          });
          return;
        }
        intercepted.push({
          url: params.request.url,
          method: params.request.method
        });
        if (formSubmitMode === "network") {
          await page.send("Fetch.failRequest", { requestId, errorReason: "Failed" });
          return;
        }
        if (formSubmitMode === "tls") {
          await page.send("Fetch.failRequest", { requestId, errorReason: "ConnectionFailed" });
          return;
        }
        if (formSubmitMode === "timeout") {
          return;
        }
        if (formSubmitMode === "http-error") {
          await page.send("Fetch.fulfillRequest", {
            requestId,
            responseCode: 503,
            responseHeaders: [{ name: "Content-Type", value: "application/json" }, ...corsHeaders],
            body: Buffer.from(JSON.stringify({ success: "false", message: "unavailable" })).toString("base64")
          });
          return;
        }
        if (formSubmitMode === "unconfirmed") {
          await page.send("Fetch.fulfillRequest", {
            requestId,
            responseCode: 200,
            responseHeaders: [{ name: "Content-Type", value: "application/json" }, ...corsHeaders],
            body: Buffer.from(JSON.stringify({ success: "false" })).toString("base64")
          });
          return;
        }
        await page.send("Fetch.fulfillRequest", {
          requestId,
          responseCode: 200,
          responseHeaders: [{ name: "Content-Type", value: "application/json" }, ...corsHeaders],
          body: Buffer.from(JSON.stringify({ success: "true", message: "ok" })).toString("base64")
        });
      } catch (error) {
        console.error(error);
      }
    });
  });

  after(async () => {
    try { page?.ws.close(); } catch {}
    if (chrome) chrome.kill("SIGKILL");
    if (server) server.close();
    if (userDataDir) rmSync(userDataDir, { recursive: true, force: true });
  });

  async function openForm(path) {
    intercepted = [];
    await page.send("Page.navigate", { url: origin + path });
    const start = Date.now();
    while (Date.now() - start < 5000) {
      const ready = await page.evaluate(`location.pathname === ${JSON.stringify(path)} && document.readyState === "complete" && Boolean(document.querySelector("form.quote-form"))`);
      if (ready) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Timed out loading ${path}`);
  }

  async function submit(form) {
    await page.evaluate(fillAndSubmitScript(form.prefix, form.formId));
  }

  async function waitFor(form, predicate, timeoutMs = 3000) {
    const start = Date.now();
    let state;
    while (Date.now() - start < timeoutMs) {
      state = await page.evaluate(pageStateScript(form.formId));
      if (predicate(state)) return state;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return state;
  }

  function assertStayedOnSite(state, originPath) {
    assert.equal(state.href.startsWith(origin), true, `left the site: ${state.href}`);
    assert.equal(new URL(state.href).pathname, originPath);
    assert.equal(state.formHidden, false);
    assert.equal(state.thanksHidden, true);
    assert.equal(state.errorHidden, false);
    assert.match(state.errorText, /not sent/i);
    assert.equal(state.hasPhoneLink, true);
    assert.equal(state.hasEmailLink, true);
    assert.equal(state.name, "Test Visitor");
    assert.equal(state.phone, "07900000000");
    assert.equal(state.email, "visitor@example.com");
    assert.equal(state.town, "Omagh");
    assert.equal(state.message, "Please quote for the living room.");
    assert.equal(state.service, "Interior painting");
    assert.equal(state.timescale, "Within a month");
    assert.equal(state.submitDisabled, false);
  }

  for (const form of quotePages) {
    test(`${form.path} keeps the visitor on the site after a network error`, async () => {
      formSubmitMode = "network";
      await openForm(form.path);
      await submit(form);
      const state = await waitFor(form, (current) => current && current.errorHidden === false);
      assert.equal(intercepted.length, 1);
      assert.match(intercepted[0].url, /formsubmit\.co\/ajax\/chris@wholelottasites\.co\.uk/);
      assertStayedOnSite(state, form.path);
    });
  }

  test("a TLS failure keeps the visitor on the quote page with their details", async () => {
    const form = quotePages[1];
    formSubmitMode = "tls";
    await openForm(form.path);
    await submit(form);
    const state = await waitFor(form, (current) => current && current.errorHidden === false);
    assertStayedOnSite(state, form.path);
  });

  test("a non-2xx FormSubmit response does not report success", async () => {
    const form = quotePages[0];
    formSubmitMode = "http-error";
    await openForm(form.path);
    await submit(form);
    const state = await waitFor(form, (current) => current && current.errorHidden === false);
    assertStayedOnSite(state, form.path);
  });

  test("an unconfirmed 2xx response does not report success", async () => {
    const form = quotePages[2];
    formSubmitMode = "unconfirmed";
    await openForm(form.path);
    await submit(form);
    const state = await waitFor(form, (current) => current && current.errorHidden === false);
    assertStayedOnSite(state, form.path);
  });

  test("a timed-out submission stays on the page", async () => {
    const form = quotePages[3];
    formSubmitMode = "timeout";
    await openForm(form.path);
    await submit(form);
    const state = await waitFor(form, (current) => current && current.errorHidden === false, 2000);
    assert.equal(intercepted.length, 1);
    assertStayedOnSite(state, form.path);
  });

  test("success is shown only after FormSubmit confirms delivery", async () => {
    const form = quotePages[1];
    formSubmitMode = "success";
    await openForm(form.path);
    await submit(form);
    const state = await waitFor(form, (current) => current && current.thanksHidden === false);
    assert.equal(intercepted.length, 1);
    assert.match(intercepted[0].url, /formsubmit\.co\/ajax\/chris@wholelottasites\.co\.uk/);
    assert.equal(state.href.startsWith(origin), true);
    assert.equal(state.formHidden, true);
    assert.equal(state.thanksHidden, false);
    assert.equal(state.errorHidden, true);
  });
});
