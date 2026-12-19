import { readFileSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(root, "site.config.json"), "utf8"));
const host = new URL(config.baseUrl).hostname;
const key = config.indexNowKey;
const keyLocation = `${config.baseUrl}/${key}.txt`;
const endpoints = [
  "https://api.indexnow.org/indexnow",
  "https://www.bing.com/indexnow"
];

function sitemapUrls() {
  const xml = readFileSync(join(root, "sitemap.xml"), "utf8");
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
}

function usage() {
  console.error("Usage: node scripts/indexnow.mjs [--dry-run] [url ...]");
  console.error("With no URLs, every loc in sitemap.xml is submitted.");
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) usage();
const dryRun = args.includes("--dry-run");
const given = args.filter((arg) => arg !== "--dry-run");
const urlList = (given.length ? given : sitemapUrls()).map((value) => {
  if (value.startsWith("http://") || value.startsWith("https://")) return value;
  return config.baseUrl + (value.startsWith("/") ? value : `/${value}`);
});

if (!key || !urlList.length) usage();
for (const url of urlList) {
  if (!url.startsWith(config.baseUrl)) {
    console.error(`Refusing off-site URL ${url}`);
    process.exit(1);
  }
}

const payload = { host, key, keyLocation, urlList };
if (dryRun) {
  console.log(JSON.stringify(payload, null, 2));
  process.exit(0);
}

let failed = false;
for (const endpoint of endpoints) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload)
  });
  const body = await response.text();
  console.log(`${endpoint} ${response.status}${body ? ` ${body}` : ""}`);
  if (!response.ok && response.status !== 202) failed = true;
}
if (failed) process.exit(1);
