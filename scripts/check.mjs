import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import { robotsTxt, sortJobs } from "./helpers.mjs";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(root, "site.config.json"), "utf8"));
const jobs = JSON.parse(readFileSync(join(root, "data/jobs.json"), "utf8"));
const posts = JSON.parse(readFileSync(join(root, "data/posts.json"), "utf8"));
const errors = [];

function fail(message) {
  errors.push(message);
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === ".git" || name === "node_modules" || name === "content" || name === "scripts") continue;
    const file = join(dir, name);
    const stat = statSync(file);
    if (stat.isDirectory()) walk(file, out);
    else out.push(file);
  }
  return out;
}

const files = walk(root);
const htmlFiles = files.filter((file) => file.endsWith(".html"));
const banned = /\b(mock-?up|demo|preview)\b/i;
const retiredHost = "mcdecorating.wholelottasites.co.uk";

for (const file of files) {
  if (!/\.(html|css|js|json|md|xml|txt)$/.test(file)) continue;
  const text = readFileSync(file, "utf8");
  if (banned.test(text)) fail(`${file.replace(root, "")} contains mock, demo or preview wording`);
  if (/\.(html|xml|txt)$/.test(file) && text.includes(retiredHost)) {
    fail(`${file.replace(root, "")} still uses ${retiredHost}`);
  }
}

const idMap = new Map();
for (const file of htmlFiles) {
  const html = readFileSync(file, "utf8");
  const rel = file.replace(root, "");
  const robotsMeta = config.noindex ? "noindex, nofollow" : "index, follow";
  if (!html.includes(`name="robots" content="${robotsMeta}"`)) {
    fail(`${rel} robots meta is not ${robotsMeta}`);
  }
  if (!config.noindex && html.includes("noindex")) fail(`${rel} still contains noindex`);
  if (!html.includes(`href="${config.baseUrl}`) && !html.includes(`content="${config.baseUrl}`)) {
    const canonical = html.match(/rel="canonical" href="([^"]+)"/);
    if (!canonical || !canonical[1].startsWith(config.baseUrl)) fail(`${rel} canonical is not on the configured domain`);
  }
  if ((html.match(/<h1[\s>]/g) || []).length !== 1) fail(`${rel} should have exactly one h1`);
  if (!html.includes('property="og:image"')) fail(`${rel} is missing og:image`);
  if (!html.includes('name="twitter:image"')) fail(`${rel} is missing twitter:image`);
  if (!html.includes('name="twitter:card" content="summary_large_image"')) fail(`${rel} twitter card is not summary_large_image`);
  if ((html.match(/rel="preload"/g) || []).length > 1) fail(`${rel} has duplicate preload tags`);
  if (!html.includes('href="#content"')) fail(`${rel} is missing a skip link`);
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
  const seen = new Set();
  for (const id of ids) {
    if (seen.has(id)) fail(`${rel} has a duplicate id ${id}`);
    seen.add(id);
  }
  idMap.set(rel, seen);

  const refs = [...html.matchAll(/\b(?:href|src|srcset)="([^"]+)"/g)].flatMap((match) => {
    if (match[0].startsWith("srcset=")) {
      return match[1].split(",").map((part) => part.trim().split(/\s+/)[0]).filter(Boolean);
    }
    return [match[1]];
  });
  for (const ref of refs) {
    if (ref.startsWith("tel:")) {
      if (!ref.includes(config.phoneTel)) fail(`${rel} has an unexpected telephone link ${ref}`);
      continue;
    }
    if (ref.startsWith("mailto:")) {
      if (!ref.includes(config.email)) fail(`${rel} has an unexpected email link ${ref}`);
      continue;
    }
    if (ref.startsWith("https://wa.me/")) {
      if (!ref.startsWith(config.whatsapp)) fail(`${rel} has an unexpected WhatsApp link ${ref}`);
      continue;
    }
    if (ref.startsWith("http://") || ref.startsWith("https://") || ref.startsWith("data:")) continue;
    const [pathPart, hash] = ref.split("#");
    if (!pathPart) {
      if (hash && !seen.has(hash)) fail(`${rel} links to missing #${hash}`);
      continue;
    }
    const local = pathPart.startsWith("/") ? pathPart.slice(1) : null;
    if (local === null) {
      fail(`${rel} has a non-root relative link ${ref}`);
      continue;
    }
    const candidates = local === ""
      ? [join(root, "index.html")]
      : [join(root, local), join(root, local, "index.html"), join(root, `${local}.html`)];
    const target = candidates.find((candidate) => {
      try { return statSync(candidate).isFile(); } catch { return false; }
    });
    if (!target) fail(`${rel} links to missing ${ref}`);
    else if (hash) {
      const key = target.replace(root, "");
      const targetIds = idMap.get(key) || new Set([...readFileSync(target, "utf8").matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
      if (!targetIds.has(hash)) fail(`${rel} links to missing ${ref}`);
    }
  }
}

const robots = readFileSync(join(root, "robots.txt"), "utf8");
if (robots !== robotsTxt(config)) fail("robots.txt does not match site.config.json");
for (const agent of ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "PerplexityBot", "Google-Extended", "Applebot-Extended"]) {
  if (!robots.includes(`User-agent: ${agent}`)) fail(`robots.txt does not name ${agent}`);
}
const llms = readFileSync(join(root, "llms.txt"), "utf8");
if (!llms.includes("MC Decorating") || !llms.includes(config.phoneDisplay) || !llms.includes(config.email)) {
  fail("llms.txt is missing the published business facts");
}
if (!llms.includes("Omagh") || !llms.includes("Tyrone") || !llms.includes("Fermanagh")) {
  fail("llms.txt is missing the published area facts");
}
const indexKey = readFileSync(join(root, `${config.indexNowKey}.txt`), "utf8").trim();
if (indexKey !== config.indexNowKey) fail("IndexNow key file does not match site.config.json");
try { statSync(join(root, "logo.webp")); }
catch { fail("missing logo.webp"); }
const cname = readFileSync(join(root, "CNAME"), "utf8").trim();
const expectedHost = new URL(config.baseUrl).hostname;
if (cname !== expectedHost) fail(`CNAME is ${cname}, expected ${expectedHost}`);

const serviceSlugs = new Set(["interior-painting", "exterior-painting", "wallpapering", "ceiling-wall-repairs", "commercial-decorating"]);
const jobIds = new Set();
for (const job of jobs) {
  if (jobIds.has(job.id)) fail(`duplicate job id ${job.id}`);
  jobIds.add(job.id);
  for (const key of ["title", "alt", "caption", "src", "width", "height"]) {
    if (!job[key]) fail(`job ${job.id} is missing ${key}`);
  }
  if (!job.services?.length) fail(`job ${job.id} has no service`);
  for (const service of job.services) {
    if (!serviceSlugs.has(service)) fail(`job ${job.id} has unknown service ${service}`);
  }
  for (const ext of ["webp", "jpg"]) {
    try { statSync(join(root, "images/jobs", `${job.src}.${ext}`)); }
    catch { fail(`missing images/jobs/${job.src}.${ext}`); }
    for (const width of [480, 800]) {
      if (job.width > width) {
        try { statSync(join(root, "images/jobs", `${job.src}-${width}.${ext}`)); }
        catch { fail(`missing images/jobs/${job.src}-${width}.${ext}`); }
      }
    }
  }
}

for (const post of posts) {
  try { statSync(join(root, "content/posts", `${post.slug}.html`)); }
  catch { fail(`missing content for ${post.slug}`); }
  try { statSync(join(root, "blog", post.slug, "index.html")); }
  catch { fail(`missing built post ${post.slug}`); }
}

const quotePages = ["index.html", "get-a-quote/index.html", "painters-decorators-tyrone/index.html", "painters-decorators-fermanagh/index.html"].map((rel) => readFileSync(join(root, rel), "utf8"));
for (const html of quotePages) {
  if (!html.includes(`action="${config.formAction}"`)) fail("quote form action changed");
  if (!html.includes(`name="_cc" value="${config.formCc}"`)) fail("quote form cc changed");
  if (!html.includes(`name="_next" value="${config.baseUrl}`)) fail("quote form _next is not on the configured domain");
  if (!html.includes('name="_captcha" value="false"')) fail("quote form captcha flag changed");
  if (!html.includes('name="timescale"')) fail("quote form is missing timescale");
  if (!html.includes('name="town"')) fail("quote form is missing town");
  if (!html.includes('name="service"')) fail("quote form is missing job type");
  if (!html.includes('name="message"')) fail("quote form is missing message");
  const sendError = html.match(/<p class="quote-error note" role="alert"[^>]*>[\s\S]*?<\/p>/);
  if (!sendError) fail("quote form is missing the send-failure message");
  else {
    if (!/not sent/i.test(sendError[0])) fail("quote form failure message does not say the enquiry was not sent");
    if (!sendError[0].includes(`href="tel:${config.phoneTel}"`)) fail("quote form failure message is missing the phone link");
    if (!sendError[0].includes(`href="mailto:${config.email}"`)) fail("quote form failure message is missing the email link");
  }
}
const quoteJs = readFileSync(join(root, "js/quote-form.js"), "utf8");
if (quoteJs.includes("form.submit(")) fail("quote form still falls back to a native FormSubmit navigation");
if (!quoteJs.includes("AbortController") || !quoteJs.includes("setTimeout")) fail("quote form is missing a submit timeout");
if (!quoteJs.includes("showSendError")) fail("quote form does not keep failed submissions on the page");

const sitemap = readFileSync(join(root, "sitemap.xml"), "utf8");
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
if (locs.length !== 47) fail(`expected 47 sitemap urls, found ${locs.length}`);
for (const loc of locs) {
  if (!loc.startsWith(config.baseUrl)) fail(`sitemap loc off-domain ${loc}`);
  const path = loc.slice(config.baseUrl.length);
  const rel = path === "/" ? "index.html" : `${path.replace(/^\//, "").replace(/\/$/, "")}/index.html`;
  try { statSync(join(root, rel)); }
  catch { fail(`sitemap loc missing file ${rel}`); }
}
const feed = readFileSync(join(root, "feed.xml"), "utf8");
const rss = readFileSync(join(root, "rss.xml"), "utf8");
const atom = readFileSync(join(root, "atom.xml"), "utf8");
if (!feed.includes("<item>")) fail("RSS feed has no items");
if (!rss.includes("<item>")) fail("rss.xml has no items");
if ((rss.match(/<item>/g) || []).length !== posts.length) fail("rss.xml item count does not match posts");
if (!atom.includes("<entry>")) fail("Atom feed has no entries");
if ((feed.match(/<item>/g) || []).length !== posts.length) fail("RSS item count does not match posts");
const latestContentDate = posts.reduce((latest, post) => (post.date > latest ? post.date : latest), config.siteUpdated);
const expectedRssDate = new Date(`${latestContentDate}T09:00:00Z`).toUTCString();
if (!feed.includes(`<lastBuildDate>${expectedRssDate}</lastBuildDate>`)) fail(`RSS lastBuildDate is not ${expectedRssDate}`);
if (!atom.includes(`<updated>${latestContentDate}T09:00:00Z</updated>`)) fail(`Atom feed updated is not ${latestContentDate}`);
function sitemapLastmod(urlPath) {
  const marker = `<loc>${config.baseUrl}${urlPath}</loc>`;
  const at = sitemap.indexOf(marker);
  if (at === -1) return "";
  const match = sitemap.slice(at, at + 200).match(/<lastmod>([^<]+)<\/lastmod>/);
  return match ? match[1] : "";
}
if (sitemapLastmod("/") !== latestContentDate) fail("homepage sitemap lastmod is not the latest advice date");
for (const countyPath of ["/painters-decorators-tyrone/", "/painters-decorators-fermanagh/"]) {
  if (sitemapLastmod(countyPath) !== "2026-12-15") fail(`sitemap lastmod for ${countyPath} is not 2026-12-15`);
  const countyHtml = readFileSync(join(root, countyPath.slice(1), "index.html"), "utf8");
  if (!countyHtml.includes('"@type":"FAQPage"')) fail(`${countyPath} is missing FAQPage schema`);
  if (!countyHtml.includes(`rel="canonical" href="${config.baseUrl}${countyPath}"`)) fail(`${countyPath} canonical is wrong`);
}
const homeHtml = readFileSync(join(root, "index.html"), "utf8");
const ldMatch = homeHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
if (!ldMatch) fail("homepage is missing JSON-LD");
else {
  const graph = JSON.parse(ldMatch[1])["@graph"];
  const business = graph.find((node) => Array.isArray(node["@type"]) && node["@type"].includes("HousePainter"));
  if (!graph.find((node) => node["@type"] === "WebSite")) fail("homepage JSON-LD is missing WebSite");
  if (!graph.find((node) => node["@type"] === "FAQPage")) fail("homepage JSON-LD is missing FAQPage");
  if (!business) fail("homepage JSON-LD is missing HousePainter");
  else {
    if (business.telephone !== config.phoneTel) fail("business telephone changed");
    if (business.email !== config.email) fail("business email changed");
    if (business.address?.addressLocality !== config.addressLocality) fail("business locality changed");
    if (business.address?.addressRegion !== config.addressRegion) fail("business region changed");
    if (business.address?.addressCountry !== config.addressCountry) fail("business country changed");
    const served = new Set((business.areaServed || []).map((area) => `${area["@type"]}:${area.name}`));
    for (const name of ["County Tyrone", "County Fermanagh"]) {
      if (!served.has(`AdministrativeArea:${name}`)) fail(`areaServed missing AdministrativeArea ${name}`);
    }
    for (const name of ["Omagh", "Dungannon", "Cookstown", "Strabane", "Coalisland", "Fintona", "Sixmilecross", "Newtownstewart", "Castlederg", "Enniskillen", "Irvinestown", "Lisnaskea", "Kesh", "Ballinamallard", "Belleek", "Tempo", "Derrygonnelly"]) {
      if (!served.has(`City:${name}`)) fail(`areaServed missing City ${name}`);
    }
  }
}
if (sitemapLastmod("/blog/") !== latestContentDate) fail("blog index sitemap lastmod is not the latest advice date");
if ((atom.match(/<entry>/g) || []).length !== posts.length) fail("Atom entry count does not match posts");
for (const post of posts) {
  const built = readFileSync(join(root, "blog", post.slug, "index.html"), "utf8");
  if (!built.includes(`<time datetime="${post.date}">`)) fail(`built post ${post.slug} is missing date ${post.date}`);
  if (!built.includes('class="answer-first"')) fail(`built post ${post.slug} is missing an answer-first summary`);
  if (!built.includes('"@type":"FAQPage"')) fail(`built post ${post.slug} is missing FAQPage schema`);
  if (!built.includes('property="og:image"') || !built.includes('name="twitter:image"') || !built.includes('name="twitter:card" content="summary_large_image"')) {
    fail(`built post ${post.slug} is missing social image tags`);
  }
  const marker = `<loc>${config.baseUrl}/blog/${post.slug}/</loc>`;
  const at = sitemap.indexOf(marker);
  if (at === -1) fail(`sitemap missing /blog/${post.slug}/`);
  else {
    const lastmod = sitemap.slice(at, at + 240).match(/<lastmod>([^<]+)<\/lastmod>/);
    if (!lastmod || lastmod[1] !== post.date) fail(`sitemap lastmod for ${post.slug} is not ${post.date}`);
  }
  if (!feed.includes(`/blog/${post.slug}/`)) fail(`RSS feed missing /blog/${post.slug}/`);
  if (!atom.includes(`/blog/${post.slug}/`)) fail(`Atom feed missing /blog/${post.slug}/`);
}

const gallery = readFileSync(join(root, "our-work/index.html"), "utf8");
if (!gallery.includes('src="/js/gallery.js"')) fail("gallery page is missing gallery.js");
if (!readFileSync(join(root, "js/gallery.js"), "utf8").includes('fetch("/data/jobs.json")')) fail("gallery script does not fetch jobs.json");
const rendered = gallery.match(/data-rendered="([^"]+)"/);
const expected = sortJobs(jobs).map((job) => job.id).join(",");
if (!rendered || rendered[1] !== expected) fail("gallery order does not match the jobs.json sort");

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`Checked ${htmlFiles.length} HTML files, ${locs.length} sitemap URLs, ${jobs.length} jobs.`);
