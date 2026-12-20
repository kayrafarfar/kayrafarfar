import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import * as simpleIcons from "simple-icons";
import subsetFont from "subset-font";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const config = JSON.parse(fs.readFileSync(path.join(here, "config.json"), "utf8"));
const cardsDir = path.join(here, "cards");
const fontBuffer = fs.readFileSync(path.join(here, "fonts", "JetBrainsMono-Regular.ttf"));
const cycle = 12;

fs.mkdirSync(cardsDir, { recursive: true });

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const GLYPHS = {
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
};

const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const fmt = (value) => new Intl.NumberFormat("en-US").format(Number(value) || 0);

const compact = (value) => {
  const n = Number(value) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(".0", "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(".0", "")}k`;
  return String(n);
};

const shortHash = (text) => crypto.createHash("sha1").update(text).digest("hex").slice(0, 7);
const isoDate = (date) => date.toISOString().slice(0, 10);
const parseDate = (value) => new Date(`${value}T00:00:00Z`);
const slugify = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function formatDate(value) {
  if (!value) return "no dates yet";
  const date = parseDate(value);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

function formatRange(start, end) {
  if (!start && !end) return "no dates yet";
  if (!end || start === end) return formatDate(start);
  const a = parseDate(start);
  const b = parseDate(end);
  if (a.getUTCFullYear() === b.getUTCFullYear()) {
    return `${MONTHS[a.getUTCMonth()]} ${a.getUTCDate()} - ${MONTHS[b.getUTCMonth()]} ${b.getUTCDate()}, ${b.getUTCFullYear()}`;
  }
  return `${formatDate(start)} - ${formatDate(end)}`;
}

function wrapText(text, maxChars) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length <= maxChars) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function truncate(text, maxChars) {
  const value = String(text);
  return value.length <= maxChars ? value : `${value.slice(0, Math.max(1, maxChars - 3))}...`;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function computeStreaks(days, today) {
  const sorted = days
    .filter((day) => day.date <= today)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));

  let longest = { length: 0, start: null, end: null };
  let run = null;

  for (const day of sorted) {
    if (day.count > 0) {
      if (!run) run = { length: 0, start: day.date, end: day.date };
      run.length += 1;
      run.end = day.date;
      if (run.length > longest.length) longest = { ...run };
    } else {
      run = null;
    }
  }

  let current = { length: 0, start: null, end: null };
  let index = sorted.length - 1;

  if (index >= 0 && sorted[index].date === today && sorted[index].count === 0) {
    index -= 1;
  }

  while (index >= 0 && sorted[index].count > 0) {
    if (!current.end) current.end = sorted[index].date;
    current.start = sorted[index].date;
    current.length += 1;
    index -= 1;
  }

  return { current, longest };
}

function buildSampleData() {
  const random = mulberry32(20261220);
  const today = new Date();
  const todayKey = isoDate(today);
  const weekday = today.getUTCDay();
  const end = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - weekday + 6),
  );
  const start = new Date(end);
  start.setUTCDate(end.getUTCDate() - 370);

  const days = [];
  for (let index = 0; index < 371; index += 1) {
    const date = new Date(start);
    date.setUTCDate(start.getUTCDate() + index);
    const key = isoDate(date);
    let count = 0;
    if (key <= todayKey) {
      const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
      if (random() > 0.42) count = 1 + Math.floor(random() * (weekend ? 4 : 8));
    }
    days.push({ date: key, count });
  }

  for (let index = 0; index < 6; index += 1) {
    const date = new Date(today);
    date.setUTCDate(today.getUTCDate() - index);
    const entry = days.find((day) => day.date === isoDate(date));
    if (entry) entry.count = 3 + Math.floor(random() * 4);
  }

  const streakStart = new Date(today);
  streakStart.setUTCDate(today.getUTCDate() - 120);
  for (let index = 0; index < 21; index += 1) {
    const date = new Date(streakStart);
    date.setUTCDate(streakStart.getUTCDate() + index);
    const entry = days.find((day) => day.date === isoDate(date));
    if (entry) entry.count = 4 + Math.floor(random() * 6);
  }

  const weeks = [];
  for (let week = 0; week < 53; week += 1) {
    weeks.push({ days: days.slice(week * 7, week * 7 + 7) });
  }

  const totalContributions = days.reduce((sum, day) => sum + day.count, 0);

  return {
    fetchedAt: null,
    source: "sample",
    user: { login: config.username, name: config.name, followers: 7 },
    stats: {
      commits: 186,
      pullRequests: 21,
      issues: 9,
      stars: 34,
      repos: 11,
      followers: 7,
    },
    calendar: { totalContributions, weeks },
    languages: [
      { name: "Python", color: "#3776AB", size: 420000 },
      { name: "TypeScript", color: "#3178C6", size: 310000 },
      { name: "JavaScript", color: "#F7DF1E", size: 220000 },
      { name: "HTML", color: "#E34F26", size: 150000 },
      { name: "CSS", color: "#663399", size: 90000 },
      { name: "PowerShell", color: "#5391FE", size: 60000 },
      { name: "Markdown", color: "#083FA1", size: 30000 },
      { name: "SQLite", color: "#003B57", size: 20000 },
    ],
    streaks: computeStreaks(days, todayKey),
  };
}

let view = null;
let isSample = true;

try {
  const saved = JSON.parse(fs.readFileSync(path.join(here, "data", "github.json"), "utf8"));
  if (saved?.calendar?.weeks?.length && saved?.stats) {
    view = saved;
    isSample = false;
  }
} catch {
  // No fetched data yet.
}

if (!view) {
  view = buildSampleData();
  isSample = true;
}

const calendarDays = view.calendar.weeks.flatMap((week) => week.days);
const streaks = view.streaks ?? computeStreaks(calendarDays, isoDate(new Date()));

class AnimSet {
  constructor(prefix, kind) {
    this.prefix = prefix;
    this.kind = kind;
    this.map = new Map();
    this.delays = [];
  }

  add(milliseconds) {
    const quantized = Math.max(0, Math.min(3400, Math.round(milliseconds / 30) * 30));
    if (!this.map.has(quantized)) {
      this.map.set(quantized, `${this.prefix}${this.delays.length}`);
      this.delays.push(quantized);
    }
    return this.map.get(quantized);
  }

  css() {
    const shapes = {
      pop: ["scale(.2)", "scale(1.08)"],
      grow: ["scale(.4)", "scale(1.12)"],
      fill: ["scale(0)", "scale(1.1)"],
      glow: ["scale(.7)", "scale(1.18)"],
      flip: ["scaleX(0)", "scaleX(1.06)"],
      drop: ["translateY(-28px)", "translateY(3px)"],
      fade: ["translateY(8px)", "translateY(-1px)"],
    };
    const [from, mid] = shapes[this.kind] ?? shapes.pop;

    return this.delays
      .map((milliseconds, index) => {
        const name = `${this.prefix}${index}`;
        const start = ((milliseconds / 1000 / cycle) * 100).toFixed(3);
        const bump = (((milliseconds / 1000 + 0.18) / cycle) * 100).toFixed(3);
        const settle = (((milliseconds / 1000 + 0.32) / cycle) * 100).toFixed(3);
        return [
          `@keyframes ${name}{`,
          `0%{opacity:0;transform:${from}}`,
          Number(start) > 0 ? `${start}%{opacity:0;transform:${from}}` : "",
          `${bump}%{opacity:1;transform:${mid}}`,
          `${settle}%{opacity:1;transform:none}`,
          `100%{opacity:1;transform:none}}`,
          `.${name}{animation:${name} ${cycle}s linear infinite;transform-box:fill-box;transform-origin:center}`,
        ].join("");
      })
      .join("\n");
  }
}

function groupByClass(items) {
  const groups = new Map();
  for (const item of items) {
    const key = item.cls ?? "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item.svg);
  }
  return [...groups.entries()]
    .map(([key, svgs]) => (key ? `<g class="${key}">${svgs.join("")}</g>` : svgs.join("")))
    .join("");
}

async function fontCss(texts) {
  const characters = [...new Set(texts.join(""))].join("") || " ";
  const subset = await subsetFont(fontBuffer, characters, { targetFormat: "woff2" });
  return `@font-face{font-family:'JBM';src:url(data:font/woff2;base64,${subset.toString("base64")}) format('woff2');font-weight:400;font-style:normal}`;
}

function sampleBadge(width, theme) {
  if (!isSample) return "";
  const badgeWidth = 116;
  const x = width - badgeWidth - 28;
  return `<g><rect x="${x}" y="26" width="${badgeWidth}" height="24" rx="6" fill="none" stroke="${theme.border}"/><text x="${x + badgeWidth / 2}" y="42" text-anchor="middle" font-size="10" letter-spacing="1.4" class="sec">SAMPLE DATA</text></g>`;
}

function titleBlock(theme, width, label, right, options = {}) {
  const rightX = options.rightX ?? width - 32;
  return `<g><rect x="32" y="34" width="10" height="10" rx="2" fill="${theme.squares[4]}"/><text x="50" y="45" font-size="13" letter-spacing="2.6" class="sec">${esc(label)}</text>${
    right
      ? `<text x="${rightX}" y="45" text-anchor="end" font-size="11" letter-spacing=".8" class="sec">${esc(right)}</text>`
      : ""
  }</g>`;
}

async function svgCard({ width, height, theme, title, texts, body, css = "", defs = "", badge = "" }) {
  const font = await fontCss(texts);
  const style = [
    font,
    `text{font-family:'JBM',ui-monospace,SFMono-Regular,Menlo,monospace;fill:${theme.text}}`,
    `.sec{fill:${theme.secondary}}`,
    `.acc{fill:${theme.squares[4]}}`,
    `.cycle{animation:clear ${cycle}s linear infinite}`,
    `@keyframes clear{0%,86%{opacity:1}91%,100%{opacity:0}}`,
    `@media (prefers-reduced-motion: reduce){*{animation:none!important}}`,
    css,
  ].join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}"><title>${esc(title)}</title><defs>${defs}</defs><style type="text/css"><![CDATA[${style}]]></style><rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="22" fill="${theme.card}" stroke="${theme.border}" stroke-width="2"/>${badge}<g class="cycle">${body}</g></svg>\n`;
}

const ICON_SLUGS = {
  HTML: "html5",
  "Node.js": "nodedotjs",
  Python: "python",
  JavaScript: "javascript",
  TypeScript: "typescript",
  CSS: "css",
  React: "react",
  Git: "git",
  GitHub: "github",
  SQLite: "sqlite",
  Unity: "unity",
  "Tailwind CSS": "tailwindcss",
  Linux: "linux",
  Markdown: "markdown",
};

const simpleIconBySlug = new Map(
  Object.values(simpleIcons)
    .filter((icon) => icon?.slug)
    .map((icon) => [icon.slug, icon]),
);

function lineIcon(name, cx, cy, size, color) {
  const x = cx - size / 2;
  const y = cy - size / 2;
  const scale = size / 24;
  if (name === "VS Code") {
    return `<g transform="translate(${x} ${y}) scale(${scale})"><rect x="1" y="1" width="22" height="22" rx="4" fill="none" stroke="${color}" stroke-width="1.7"/><path d="M9 7 L5 12 L9 17 M15 7 L19 12 L15 17" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  }
  if (name === "PowerShell") {
    return `<g transform="translate(${x} ${y}) scale(${scale})"><rect x="1" y="1" width="22" height="22" rx="4" fill="none" stroke="${color}" stroke-width="1.7"/><path d="M6 8 L11 12 L6 16" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M13 17 H19" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round"/></g>`;
  }
  return `<g transform="translate(${x} ${y}) scale(${scale})"><rect x="1" y="1" width="22" height="22" rx="4" fill="none" stroke="${color}" stroke-width="1.7"/><rect x="8" y="8" width="8" height="8" rx="1" fill="${color}"/></g>`;
}

function iconBySlug(slug, cx, cy, size, color) {
  const icon = simpleIconBySlug.get(slug);
  if (!icon) return lineIcon(slug, cx, cy, size, color);
  return `<g transform="translate(${cx - size / 2} ${cy - size / 2}) scale(${size / 24})"><path d="${icon.path}" fill="${color}"/></g>`;
}

function stackIcon(name, cx, cy, size, color) {
  const slug = ICON_SLUGS[name];
  return slug ? iconBySlug(slug, cx, cy, size, color) : lineIcon(name, cx, cy, size, color);
}

async function buildMascotModel() {
  const { data, info } = await sharp(path.join(root, config.mascot))
    .resize(40, 40, { fit: "cover" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixel = (x, y) => {
    const index = (y * info.width + x) * 3;
    return [data[index], data[index + 1], data[index + 2]];
  };

  const corners = [pixel(0, 0), pixel(39, 0), pixel(0, 20), pixel(39, 20)];
  const background = [0, 1, 2].map((channel) =>
    Math.round(corners.reduce((sum, color) => sum + color[channel], 0) / corners.length),
  );

  const cells = [];
  const luminances = [];

  for (let y = 0; y < 40; y += 1) {
    for (let x = 0; x < 40; x += 1) {
      const [r, g, b] = pixel(x, y);
      const distance = Math.hypot(r - background[0], g - background[1], b - background[2]);
      const neutral = Math.max(r, g, b) - Math.min(r, g, b) < 22 && Math.max(r, g, b) > 165;
      const empty = distance < 42 || neutral;
      const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      cells.push({ x, y, empty, luminance });
      if (!empty) luminances.push(luminance);
    }
  }

  luminances.sort((a, b) => a - b);
  const cuts = [1, 2, 3, 4, 5, 6].map(
    (part) => luminances[Math.floor((luminances.length * part) / 7)] ?? 128,
  );

  for (const cell of cells) {
    if (cell.empty) {
      cell.shade = -1;
      continue;
    }
    let shade = 0;
    while (shade < 6 && cell.luminance >= cuts[shade]) shade += 1;
    cell.shade = shade;
  }

  return cells;
}

function headerCard(theme, mode, mascot) {
  const width = 1280;
  const height = 420;
  const pops = new AnimSet("hp", "pop");
  const fades = new AnimSet("hf", "fade");
  const texts = [config.name, config.role, config.location];

  const mascotItems = [];
  const cell = 7;
  const gap = 2;
  const x0 = 32;
  const y0 = 31;

  for (const item of mascot) {
    const delay = ((item.x + item.y) / 78) * 1500 + ((item.x * 7 + item.y * 13) % 9) * 8;
    const fill =
      item.shade < 0
        ? theme.squares[0]
        : mode === "dark"
          ? theme.mascot[6 - item.shade]
          : theme.mascot[item.shade];
    mascotItems.push({
      cls: pops.add(delay),
      svg: `<rect x="${x0 + item.x * (cell + gap)}" y="${y0 + item.y * (cell + gap)}" width="${cell}" height="${cell}" rx="1.8" fill="${fill}" fill-opacity="${item.shade < 0 ? 0.55 : 1}"/>`,
    });
  }

  const nameCell = 14;
  const nameGap = 3;
  const nameX = 568;
  const nameY = 58;
  const cols = 31;
  const rows = 9;
  const random = mulberry32(4242);
  const randomItems = [];

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const roll = random();
      const level = roll < 0.66 ? 0 : roll < 0.88 ? 1 : 2;
      randomItems.push({
        cls: pops.add(((col + row) / 78) * 1000 + random() * 40),
        svg: `<rect x="${nameX + col * (nameCell + nameGap)}" y="${nameY + row * (nameCell + nameGap)}" width="${nameCell}" height="${nameCell}" rx="3" fill="${theme.squares[level]}" fill-opacity="${level === 0 ? 0.3 : 0.42}"/>`,
      });
    }
  }

  const nameItems = [];
  for (let letter = 0; letter < config.name.length; letter += 1) {
    const glyph = GLYPHS[config.name[letter]];
    if (!glyph) continue;
    for (let row = 0; row < 7; row += 1) {
      for (let col = 0; col < 5; col += 1) {
        if (glyph[row][col] !== "1") continue;
        const gridCol = 1 + letter * 6 + col;
        const gridRow = 1 + row;
        nameItems.push({
          cls: pops.add(900 + gridCol * 30 + gridRow * 8),
          svg: `<rect x="${nameX + gridCol * (nameCell + nameGap)}" y="${nameY + gridRow * (nameCell + nameGap)}" width="${nameCell}" height="${nameCell}" rx="3" fill="${theme.squares[4]}" stroke="${theme.card}" stroke-width="1"/>`,
        });
      }
    }
  }

  const roleClass = fades.add(2100);
  const locationClass = fades.add(2220);
  const gridWidth = cols * (nameCell + nameGap) + 3;
  const gridHeight = rows * (nameCell + nameGap) + 3;

  const defs = `<linearGradient id="sweepGrad" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffffff" stop-opacity="0"/><stop offset=".5" stop-color="#ffffff" stop-opacity=".55"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient><clipPath id="nameClip"><rect x="${nameX - 4}" y="${nameY - 4}" width="${gridWidth}" height="${gridHeight}" rx="10"/></clipPath>`;

  const body = [
    groupByClass(mascotItems),
    groupByClass(randomItems),
    groupByClass(nameItems),
    `<g clip-path="url(#nameClip)"><rect class="sweep" x="${nameX - 190}" y="${nameY - 10}" width="180" height="${gridHeight + 12}" fill="url(#sweepGrad)"/></g>`,
    `<g class="${roleClass}"><text x="830" y="270" text-anchor="middle" font-size="19" letter-spacing=".6">${esc(config.role)}</text></g>`,
    `<g class="${locationClass}"><text x="830" y="304" text-anchor="middle" font-size="14" class="sec">${esc(config.location)}</text></g>`,
  ].join("");

  const css = [
    pops.css(),
    fades.css(),
    `.sweep{opacity:0;animation:sweep ${cycle}s linear infinite}`,
    `@keyframes sweep{0%,16%{opacity:0;transform:translateX(0)}18%{opacity:.65}25%{opacity:.65;transform:translateX(760px)}28%,100%{opacity:0;transform:translateX(760px)}}`,
  ].join("\n");

  return {
    width,
    height,
    title: `${config.name} - ${config.role} in ${config.location}`,
    texts,
    body,
    css,
    defs,
  };
}

function aboutCard(theme) {
  const width = 1280;
  const height = 300;
  const fades = new AnimSet("af", "fade");
  const pops = new AnimSet("ap", "pop");
  const rows = config.about;
  const texts = ["ABOUT", "git log --graph --oneline", "HEAD -> main"];
  const items = [];
  const dots = [];

  const line = `<path d="M56 92 V252" fill="none" stroke="${theme.squares[4]}" stroke-opacity=".55" stroke-width="2" stroke-linecap="round" pathLength="1" stroke-dasharray="1" class="drawline"/>`;

  rows.forEach((row, index) => {
    const baseline = 104 + index * 40;
    const hash = shortHash(row.message);
    const isHead = index === 0;
    const messageX = isHead ? 300 : 190;
    texts.push(hash, row.message, row.date);
    dots.push({
      cls: pops.add(60 + index * 170),
      svg: `<circle cx="56" cy="${baseline - 4}" r="4" fill="${theme.card}" stroke="${theme.squares[4]}" stroke-width="2"/>`,
    });
    if (isHead) {
      items.push(
        `<rect x="184" y="${baseline - 18}" width="104" height="22" rx="4" fill="${theme.squares[4]}" fill-opacity=".14"/>`,
        `<text x="236" y="${baseline - 2}" text-anchor="middle" font-size="11" class="acc">HEAD -&gt; main</text>`,
      );
    }
    items.push(
      `<g class="${fades.add(80 + index * 170)}"><text x="88" y="${baseline}" font-size="13" class="acc">${hash}</text><text x="${messageX}" y="${baseline}" font-size="15">${esc(row.message)}</text><text x="1240" y="${baseline}" text-anchor="end" font-size="12" class="sec">${esc(row.date)}</text></g>`,
    );
  });

  const css = [
    fades.css(),
    pops.css(),
    `.drawline{stroke-dashoffset:0;animation:drawline ${cycle}s linear infinite}`,
    `@keyframes drawline{0%{stroke-dashoffset:1}6%{stroke-dashoffset:0}100%{stroke-dashoffset:0}}`,
  ].join("\n");

  return {
    width,
    height,
    title: "About Kayra - recent work as a git log",
    texts,
    body: `${line}${groupByClass(dots)}${items.join("")}${titleBlock(theme, width, "ABOUT", "git log --graph --oneline")}`,
    css,
    defs: "",
  };
}

function stackCard(theme) {
  const width = 1280;
  const height = 320;
  const flips = new AnimSet("sf", "flip");
  const fades = new AnimSet("sff", "fade");
  const tileWidth = 138;
  const tileHeight = 90;
  const gap = 16;
  const x0 = 32;
  const y0 = 88;
  const texts = ["STACK", "tools I build with", ...config.stack];
  const tiles = [];

  config.stack.forEach((name, index) => {
    const col = index % 8;
    const row = Math.floor(index / 8);
    const x = x0 + col * (tileWidth + gap);
    const y = y0 + row * (tileHeight + gap);
    const icon = stackIcon(name, x + tileWidth / 2, y + 33, 26, theme.squares[4]);
    tiles.push(
      `<g class="${flips.add(100 + index * 70)}"><rect x="${x}" y="${y}" width="${tileWidth}" height="${tileHeight}" rx="12" fill="${theme.squares[0]}" fill-opacity=".35" stroke="${theme.border}"/>${icon}<text x="${x + tileWidth / 2}" y="${y + 70}" text-anchor="middle" font-size="${name.length > 11 ? 11.5 : 13}">${esc(name)}</text></g>`,
    );
  });

  return {
    width,
    height,
    title: "Stack - HTML, Node.js, Python, JavaScript, TypeScript, CSS, React, Git, GitHub, VS Code, SQLite, Unity, PowerShell, Tailwind CSS, Linux, Markdown",
    texts,
    body: `${titleBlock(theme, width, "STACK", "tools I build with")}${tiles.join("")}`,
    css: `${flips.css()}\n${fades.css()}`,
    defs: "",
  };
}

function statsCard(theme) {
  const width = 630;
  const height = 360;
  const drops = new AnimSet("sd", "drop");
  const fades = new AnimSet("sdf", "fade");
  const labels = ["COMMITS", "PRS", "ISSUES", "STARS", "REPOS"];
  const values = [
    view.stats.commits,
    view.stats.pullRequests,
    view.stats.issues,
    view.stats.stars,
    view.stats.repos,
  ].map((value) => Math.max(0, Number(value) || 0));
  const max = Math.max(...values, 1);
  const baseY = 300;
  const blockHeight = 15;
  const blockGap = 3;
  const towerWidth = 54;
  const left = 48;
  const column = (width - left * 2) / 5;
  const items = [];
  const texts = ["STATS", "public GitHub activity", ...labels, ...values.map((value) => compact(value))];
  if (isSample) texts.push("SAMPLE DATA");

  values.forEach((value, index) => {
    const cx = left + column * (index + 0.5);
    const blocks =
      value === 0
        ? 0
        : Math.max(1, Math.round((Math.log10(value + 1) / Math.log10(max + 1)) * 10));

    if (blocks === 0) {
      items.push({
        cls: fades.add(100 + index * 30),
        svg: `<rect x="${cx - towerWidth / 2}" y="${baseY - blockHeight}" width="${towerWidth}" height="${blockHeight}" rx="3" fill="${theme.squares[0]}" fill-opacity=".55"/>`,
      });
    }

    for (let block = 0; block < blocks; block += 1) {
      const y = baseY - (block + 1) * (blockHeight + blockGap);
      const shade = 1 + Math.min(3, Math.floor((block / Math.max(1, blocks - 1)) * 4));
      items.push({
        cls: drops.add(100 + block * 55 + index * 25),
        svg: `<rect x="${cx - towerWidth / 2}" y="${y}" width="${towerWidth}" height="${blockHeight}" rx="3" fill="${theme.squares[shade]}"/>`,
      });
    }

    const top = baseY - blocks * (blockHeight + blockGap);
    items.push({
      cls: fades.add(100 + blocks * 55 + index * 25 + 100),
      svg: `<text x="${cx}" y="${top - 10}" text-anchor="middle" font-size="20">${compact(value)}</text>`,
    });
    items.push({
      cls: fades.add(350 + index * 60),
      svg: `<text x="${cx}" y="326" text-anchor="middle" font-size="10" letter-spacing="1.3" class="sec">${labels[index]}</text>`,
    });
  });

  const followers = Math.max(0, Number(view.stats.followers) || 0);
  texts.push(`${followers} follower${followers === 1 ? "" : "s"}`);

  return {
    width,
    height,
    title: `GitHub stats - ${values[0]} commits, ${values[1]} pull requests, ${values[2]} issues, ${values[3]} stars, ${values[4]} repositories`,
    texts,
    body: [
      titleBlock(theme, width, "STATS", "public GitHub activity", { rightX: isSample ? width - 168 : width - 32 }),
      `<line x1="32" y1="302" x2="598" y2="302" stroke="${theme.border}" stroke-width="1"/>`,
      groupByClass(items),
      `<g class="${fades.add(760)}"><text x="598" y="346" text-anchor="end" font-size="11" class="sec">${followers} follower${followers === 1 ? "" : "s"}</text></g>`,
    ].join(""),
    css: `${drops.css()}\n${fades.css()}`,
    defs: "",
    badge: sampleBadge(width, theme),
  };
}

function languagesCard(theme) {
  const width = 630;
  const height = 360;
  const fills = new AnimSet("lf", "fill");
  const fades = new AnimSet("lff", "fade");
  const texts = ["LANGUAGES", "by bytes across public repos", "1 square = 1%"];
  if (isSample) texts.push("SAMPLE DATA");

  const source = (view.languages ?? []).filter((language) => Number(language.size) > 0);
  const totalSize = source.reduce((sum, language) => sum + Number(language.size), 0);
  let items = [];

  if (totalSize > 0) {
    const top = source.slice(0, 9);
    const topSize = top.reduce((sum, language) => sum + Number(language.size), 0);
    if (totalSize - topSize > 0) {
      top.push({ name: "Other", size: totalSize - topSize });
    }
    items = top;
  }

  const counts = [];
  if (items.length > 0) {
    const total = items.reduce((sum, language) => sum + Number(language.size), 0);
    const exact = items.map((language) => (Number(language.size) / total) * 100);
    for (const value of exact) counts.push(Math.floor(value));
    let remaining = 100 - counts.reduce((sum, value) => sum + value, 0);
    const order = exact
      .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
      .sort((a, b) => b.fraction - a.fraction);
    let cursor = 0;
    while (remaining > 0) {
      counts[order[cursor % order.length].index] += 1;
      cursor += 1;
      remaining -= 1;
    }
  }

  const active = items
    .map((language, index) => ({ language, count: counts[index] }))
    .filter((entry) => entry.count > 0);
  const colors = [];
  active.forEach(({ language, count }, index) => {
    texts.push(language.name, `${count}%`);
    for (let square = 0; square < count; square += 1) {
      colors.push(theme.languages[index % theme.languages.length]);
    }
  });

  if (colors.length === 0) texts.push("No public language data");
  while (colors.length < 100) colors.push(theme.squares[0]);

  const grid = colors.slice(0, 100).map((fill, index) => {
    const col = index % 10;
    const row = Math.floor(index / 10);
    return {
      cls: fills.add(100 + index * 13),
      svg: `<rect x="${32 + col * 24}" y="${82 + row * 24}" width="21" height="21" rx="4" fill="${fill}"${fill === theme.squares[0] ? ' fill-opacity=".45"' : ""}/>`,
    };
  });

  const legend = active.map(({ language, count }, index) => {
    const y = 100 + index * 24;
    return {
      cls: fades.add(300 + index * 50),
      svg: `<g><rect x="306" y="${y - 9}" width="9" height="9" rx="2" fill="${theme.languages[index % theme.languages.length]}"/><text x="324" y="${y}" font-size="12">${esc(truncate(language.name, 16))}</text><text x="598" y="${y}" text-anchor="end" font-size="12" class="sec">${count}%</text></g>`,
    };
  });

  if (active.length === 0) {
    legend.push({
      cls: fades.add(300),
      svg: `<text x="306" y="100" font-size="12" class="sec">No public language data</text>`,
    });
  }

  return {
    width,
    height,
    title: "Languages - share of public code by bytes",
    texts,
    body: [
      titleBlock(theme, width, "LANGUAGES", "by bytes across public repos", {
        rightX: isSample ? width - 168 : width - 32,
      }),
      groupByClass(grid),
      groupByClass(legend),
      `<g class="${fades.add(700)}"><text x="32" y="346" font-size="10" letter-spacing=".8" class="sec">1 square = 1%</text></g>`,
    ].join(""),
    css: `${fills.css()}\n${fades.css()}`,
    defs: "",
    badge: sampleBadge(width, theme),
  };
}

function streakCard(theme) {
  const width = 1280;
  const height = 360;
  const grows = new AnimSet("cg", "grow");
  const glows = new AnimSet("cw", "glow");
  const fades = new AnimSet("cf", "fade");
  const cell = 13;
  const gap = 3;
  const x0 = 40;
  const y0 = 100;
  const texts = ["CONTRIBUTIONS", "last 12 months", "LESS", "MORE", "longest streak highlighted", ...MONTHS];
  if (isSample) texts.push("SAMPLE DATA");

  const baseItems = [];
  const dayPositions = new Map();
  const monthItems = [];
  let previousMonth = -1;

  view.calendar.weeks.forEach((week, weekIndex) => {
    const first = week.days[0];
    if (first) {
      const month = parseDate(first.date).getUTCMonth();
      if (month !== previousMonth) {
        previousMonth = month;
        monthItems.push(
          `<text x="${x0 + weekIndex * (cell + gap)}" y="88" font-size="10" class="sec">${MONTHS[month]}</text>`,
        );
      }
    }

    week.days.forEach((day, dayIndex) => {
      const level =
        day.count === 0 ? 0 : day.count <= 1 ? 1 : day.count <= 3 ? 2 : day.count <= 6 ? 3 : 4;
      const x = x0 + weekIndex * (cell + gap);
      const y = y0 + dayIndex * (cell + gap);
      dayPositions.set(day.date, { x, y });
      baseItems.push({
        cls: grows.add(80 + (weekIndex * 7 + dayIndex) * 2.5),
        svg: `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="3" fill="${theme.squares[level]}"${level === 0 ? ' fill-opacity=".55"' : ""}/>`,
      });
    });
  });

  const longest = streaks.longest;
  const streakDays = [];
  if (longest.length > 0) {
    const cursor = parseDate(longest.start);
    const end = parseDate(longest.end);
    while (cursor <= end) {
      streakDays.push(isoDate(cursor));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }

  const overlays = [];
  streakDays.forEach((date, index) => {
    const position = dayPositions.get(date);
    if (!position) return;
    const delay = 1000 + (streakDays.length > 1 ? index / (streakDays.length - 1) : 0) * 1600;
    overlays.push({
      cls: glows.add(delay),
      svg: `<rect x="${position.x}" y="${position.y}" width="${cell}" height="${cell}" rx="3" fill="#FFFFFF" stroke="${theme.squares[4]}" stroke-width="2.5"/>`,
    });
  });

  const total = Math.max(0, Number(view.calendar.totalContributions) || 0);
  const current = streaks.current;
  const currentLength = current?.length ?? 0;
  const longestLength = longest?.length ?? 0;
  texts.push(
    "TOTAL CONTRIBUTIONS",
    "in the last 12 months",
    fmt(total),
    "CURRENT STREAK",
    "LONGEST STREAK",
    String(currentLength),
    String(longestLength),
    "days",
    formatRange(current?.start, current?.end),
    formatRange(longest?.start, longest?.end),
  );

  const legend = [0, 1, 2, 3, 4]
    .map((level) => `<rect x="${80 + level * 16}" y="242" width="12" height="12" rx="2" fill="${theme.squares[level]}"/>`)
    .join("");

  const panel = [
    `<line x1="910" y1="92" x2="910" y2="330" stroke="${theme.border}" stroke-width="1"/>`,
    `<text x="930" y="108" font-size="10" letter-spacing="1.4" class="sec">TOTAL CONTRIBUTIONS</text>`,
    `<text x="930" y="144" font-size="32">${fmt(total)}</text>`,
    `<text x="930" y="162" font-size="11" class="sec">in the last 12 months</text>`,
    `<line x1="930" y1="180" x2="1240" y2="180" stroke="${theme.border}" stroke-width="1"/>`,
    `<text x="930" y="204" font-size="10" letter-spacing="1.4" class="sec">CURRENT STREAK</text>`,
    `<text x="930" y="238" font-size="28">${currentLength}<tspan font-size="12" class="sec" dx="5">days</tspan></text>`,
    `<text x="930" y="256" font-size="11" class="sec">${esc(formatRange(current?.start, current?.end))}</text>`,
    `<text x="930" y="286" font-size="10" letter-spacing="1.4" class="sec">LONGEST STREAK</text>`,
    `<text x="930" y="320" font-size="28">${longestLength}<tspan font-size="12" class="sec" dx="5">days</tspan></text>`,
    `<text x="930" y="338" font-size="11" class="sec">${esc(formatRange(longest?.start, longest?.end))}</text>`,
  ].join("");

  return {
    width,
    height,
    title: `Contributions - ${fmt(total)} total, ${currentLength} day current streak, ${longestLength} day longest streak`,
    texts,
    body: [
      titleBlock(theme, width, "CONTRIBUTIONS", "last 12 months", {
        rightX: isSample ? width - 168 : width - 32,
      }),
      groupByClass(baseItems),
      monthItems.join(""),
      groupByClass(overlays),
      `<g class="${fades.add(850)}"><text x="40" y="252" font-size="10" letter-spacing="1.2" class="sec">LESS</text>${legend}<text x="${80 + 5 * 16 + 4}" y="252" font-size="10" letter-spacing="1.2" class="sec">MORE</text></g>`,
      `<g class="${fades.add(950)}"><rect x="40" y="274" width="10" height="10" rx="2" fill="#FFFFFF" stroke="${theme.squares[4]}" stroke-width="2"/><text x="58" y="283" font-size="11" class="sec">longest streak highlighted</text></g>`,
      panel,
    ].join(""),
    css: `${grows.css()}\n${glows.css()}\n${fades.css()}`,
    defs: "",
    badge: sampleBadge(width, theme),
  };
}

function projectsHeadingCard(theme) {
  const width = 1280;
  const height = 110;
  const fades = new AnimSet("phf", "fade");
  return {
    width,
    height,
    title: "Projects - four things Kayra is building",
    texts: ["PROJECTS", "four things I'm building"],
    body: `${titleBlock(theme, width, "PROJECTS", "four things I'm building")}<g class="${fades.add(120)}"><rect x="32" y="66" width="120" height="3" rx="1.5" fill="${theme.squares[4]}"/></g>`,
    css: fades.css(),
    defs: "",
  };
}

const PROJECT_LANGUAGE_COLORS = {
  light: {
    PowerShell: "#2563EB",
    Markdown: "#6B5B7E",
    JavaScript: "#B45309",
    Python: "#2563EB",
    Batchfile: "#4B5563",
  },
  dark: {
    PowerShell: "#60A5FA",
    Markdown: "#C4B5FD",
    JavaScript: "#F7DF1E",
    Python: "#60A5FA",
    Batchfile: "#9CA3AF",
  },
};

function projectCard(theme, mode, project, index) {
  const width = 630;
  const height = 240;
  const fades = new AnimSet(`p${index}f`, "fade");
  const nameSize = project.name.length > 24 ? 20 : 22;
  let description = wrapText(project.description, 62);
  if (description.length > 2) {
    description = description.slice(0, 2);
    description[1] = `${description[1].slice(0, Math.max(1, 59)).trimEnd()}...`;
  }
  const texts = [
    project.name,
    project.language,
    ...description,
    ...project.tags,
    `0${index + 1}`,
    "->",
  ];
  const languageColor =
    PROJECT_LANGUAGE_COLORS[mode]?.[project.language] ?? theme.squares[4];

  const descriptionItems = description.map(
    (line, lineIndex) =>
      `<g class="${fades.add(200 + lineIndex * 80)}"><text x="32" y="${84 + lineIndex * 22}" font-size="15">${esc(line)}</text></g>`,
  );

  const tags = [];
  let tagX = 32;
  project.tags.forEach((tag, tagIndex) => {
    const tagWidth = Math.ceil(tag.length * 6.6 + 20);
    if (tagX + tagWidth > 598) return;
    tags.push(
      `<g class="${fades.add(460 + tagIndex * 60)}"><rect x="${tagX}" y="180" width="${tagWidth}" height="24" rx="5" fill="${theme.squares[0]}" fill-opacity=".6" stroke="${theme.border}"/><text x="${tagX + tagWidth / 2}" y="196" text-anchor="middle" font-size="11" class="sec">${esc(tag)}</text></g>`,
    );
    tagX += tagWidth + 8;
  });

  return {
    width,
    height,
    title: `${project.name} - ${project.description}`,
    texts,
    body: [
      `<g class="${fades.add(0)}"><text x="598" y="42" text-anchor="end" font-size="11" class="sec">0${index + 1}</text><text x="598" y="64" text-anchor="end" font-size="12" class="acc">-&gt;</text></g>`,
      `<g class="${fades.add(100)}"><text x="32" y="52" font-size="${nameSize}">${esc(project.name)}</text></g>`,
      ...descriptionItems,
      `<g class="${fades.add(380)}"><circle cx="38" cy="151" r="5" fill="${languageColor}"/><text x="50" y="155" font-size="12" class="sec">${esc(project.language)}</text></g>`,
      ...tags,
      `<rect x="32" y="218" width="566" height="1" fill="${theme.border}"/>`,
    ].join(""),
    css: fades.css(),
    defs: "",
  };
}

function linkCard(theme, mode, link) {
  const width = 300;
  const height = 100;
  const pops = new AnimSet("lkp", "pop");
  const fades = new AnimSet("lkf", "fade");
  const texts = [link.label, config.username, "->"];
  const icon = iconBySlug(link.icon, 42, 50, 26, theme.squares[4]);
  return {
    width,
    height,
    title: `${link.label} - ${link.url}`,
    texts,
    body: [
      `<g class="${pops.add(0)}">${icon}</g>`,
      `<g class="${fades.add(120)}"><text x="68" y="48" font-size="17">${esc(link.label)}</text></g>`,
      `<g class="${fades.add(200)}"><text x="68" y="68" font-size="11" class="sec">${esc(config.username)}</text></g>`,
      `<g class="${fades.add(280)}"><text x="270" y="52" text-anchor="end" font-size="14" class="acc">-&gt;</text></g>`,
    ].join(""),
    css: `${pops.css()}\n${fades.css()}`,
    defs: "",
  };
}

function footerCard(theme) {
  const width = 1280;
  const height = 180;
  const fills = new AnimSet("ff", "fill");
  const fades = new AnimSet("fff", "fade");
  const texts = ["$", "git push origin main", "origin/main", "Everything up-to-date", "100%"];
  const bar = [];

  for (let index = 0; index < 40; index += 1) {
    const x = 40 + index * 30;
    bar.push(
      `<rect x="${x}" y="88" width="22" height="20" rx="4" fill="${theme.squares[0]}" fill-opacity=".7"/>`,
      `<g class="${fills.add(150 + index * 40)}"><rect x="${x}" y="88" width="22" height="20" rx="4" fill="${theme.squares[3]}"/></g>`,
    );
  }

  return {
    width,
    height,
    title: "git push origin main - everything up-to-date",
    texts,
    body: [
      `<g class="${fades.add(0)}"><text x="40" y="56" font-size="18"><tspan class="acc">$</tspan><tspan> git push origin main</tspan></text></g>`,
      `<g class="${fades.add(80)}"><text x="1240" y="56" text-anchor="end" font-size="11" class="sec">origin/main</text></g>`,
      bar.join(""),
      `<g class="${fades.add(1900)}"><rect x="40" y="134" width="10" height="10" rx="2" fill="${theme.squares[4]}"/><text x="58" y="144" font-size="15" class="acc">Everything up-to-date</text></g>`,
      `<g class="${fades.add(2000)}"><text x="1240" y="144" text-anchor="end" font-size="11" class="sec">100%</text></g>`,
    ].join(""),
    css: `${fills.css()}\n${fades.css()}`,
    defs: "",
  };
}

function picture(base, alt, width) {
  return `<picture>
<source media="(prefers-color-scheme: dark)" srcset="profile/cards/${base}-dark.svg">
<img src="profile/cards/${base}-light.svg" alt="${esc(alt)}" width="${width}">
</picture>`;
}

async function main() {
  const mascot = await buildMascotModel();
  const written = [];

  for (const mode of ["light", "dark"]) {
    const theme = config.theme[mode];
    const cards = [
      ["header", headerCard(theme, mode, mascot)],
      ["about", aboutCard(theme)],
      ["stack", stackCard(theme)],
      ["stats", statsCard(theme)],
      ["languages", languagesCard(theme)],
      ["streak", streakCard(theme)],
      ["projects-heading", projectsHeadingCard(theme)],
      ...config.projects.map((project, index) => [
        `project-${index + 1}`,
        projectCard(theme, mode, project, index),
      ]),
      ...config.links.map((link) => [`link-${slugify(link.label)}`, linkCard(theme, mode, link)]),
      ["footer", footerCard(theme)],
    ];

    for (const [base, card] of cards) {
      const svg = await svgCard({ ...card, theme });
      const file = path.join(cardsDir, `${base}-${mode}.svg`);
      fs.writeFileSync(file, svg, "utf8");
      written.push(file);
    }
  }

  const suffix = isSample ? " (sample data)" : "";
  const readme = [
    "<!-- Generated by profile/render.mjs. Edit profile/config.json instead. -->",
    `<p align="center">\n${picture("header", "KAYRA - Student & indie builder from Konya, Turkey, with a pixel-art potato mascot", "100%")}\n</p>`,
    `<p align="center">\n${picture("about", "Git log of Kayra's recent work, newest first", "100%")}\n</p>`,
    `<p align="center">\n${picture("stack", "Kayra's stack: HTML, Node.js, Python, JavaScript, TypeScript, CSS, React, Git, GitHub, VS Code, SQLite, Unity, PowerShell, Tailwind CSS, Linux, Markdown", "100%")}\n</p>`,
    `<p align="center">\n${picture("stats", `GitHub stats: commits, pull requests, issues, stars and repositories${suffix}`, "49%")}\n${picture("languages", `Most used languages by bytes${suffix}`, "49%")}\n</p>`,
    `<p align="center">\n${picture("streak", `Contribution graph with current and longest streaks${suffix}`, "100%")}\n</p>`,
    `<p align="center">\n${picture("projects-heading", "Projects - four things Kayra is building", "100%")}\n</p>`,
    `<p align="center">\n${config.projects
      .slice(0, 2)
      .map(
        (project, index) =>
          `<a href="${esc(project.url)}">${picture(`project-${index + 1}`, `${project.name} - ${project.description}`, "49%")}</a>`,
      )
      .join("\n")}\n</p>`,
    `<p align="center">\n${config.projects
      .slice(2, 4)
      .map(
        (project, index) =>
          `<a href="${esc(project.url)}">${picture(`project-${index + 3}`, `${project.name} - ${project.description}`, "49%")}</a>`,
      )
      .join("\n")}\n</p>`,
    `<p align="center">\n${config.links
      .map(
        (link) =>
          `<a href="${esc(link.url)}">${picture(`link-${slugify(link.label)}`, `${link.label} - ${config.username}`, "23%")}</a>`,
      )
      .join("\n")}\n</p>`,
    `<p align="center">\n${picture("footer", "git push origin main - everything up-to-date", "100%")}\n</p>`,
    "",
  ].join("\n");

  fs.writeFileSync(path.join(root, "README.md"), readme, "utf8");
  console.log(
    `Rendered ${written.length} SVGs and README.md using ${isSample ? "labeled sample data" : "fetched GitHub data"}.`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
