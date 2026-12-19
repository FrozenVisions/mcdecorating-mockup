import { readdirSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const jobsDir = join(root, "images/jobs");
const widths = [480, 800];

let sharp;
try {
  sharp = (await import("sharp")).default;
} catch {
  console.error("sharp is not installed. From the site folder run: npm install --no-save sharp");
  process.exit(1);
}

const sources = readdirSync(jobsDir).filter((name) => name.endsWith(".jpg") && !/-\d+\.jpg$/.test(name));

for (const name of sources) {
  const src = name.replace(/\.jpg$/, "");
  const input = join(jobsDir, name);
  const meta = await sharp(input).metadata();
  for (const width of widths) {
    if (!meta.width || meta.width <= width) continue;
    const pipeline = sharp(input).rotate().resize({ width, withoutEnlargement: true });
    await pipeline.clone().webp({ quality: 74, effort: 5 }).toFile(join(jobsDir, `${src}-${width}.webp`));
    await pipeline.clone().jpeg({ quality: 78, mozjpeg: true }).toFile(join(jobsDir, `${src}-${width}.jpg`));
  }
}

await sharp(join(root, "logo.png")).webp({ quality: 82, effort: 5 }).toFile(join(root, "logo.webp"));
console.log(`Wrote responsive variants for ${sources.length} photographs, plus logo.webp.`);
