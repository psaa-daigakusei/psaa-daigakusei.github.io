// Builds the website from your Notion databases into ./dist
// Usage: NOTION_TOKEN=secret_xxx node build.mjs
// Without NOTION_TOKEN it builds with sample content so you can preview the design.

import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import config from "./site.config.mjs";

const TOKEN = process.env.NOTION_TOKEN;
const OUT = "dist";
const NOTION_VERSION = "2022-06-28";

// ---------- Notion API ----------
async function notion(endpoint, body) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(`https://api.notion.com/v1/${endpoint}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        "Notion-Version": NOTION_VERSION,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429) { await sleep(1000 * (attempt + 1)); continue; }
    if (!res.ok) throw new Error(`Notion ${endpoint}: ${res.status} ${await res.text()}`);
    await sleep(350); // stay under Notion's ~3 requests/second
    return res.json();
  }
  throw new Error(`Notion ${endpoint}: rate limited`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function queryAll(databaseId) {
  let results = [], cursor;
  do {
    const data = await notion(`databases/${databaseId}/query`, {
      filter: { property: "Published", checkbox: { equals: true } },
      start_cursor: cursor,
    });
    results.push(...data.results);
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);
  return results;
}

async function blocksOf(id) {
  let results = [], cursor;
  do {
    const data = await notion(`blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`);
    results.push(...data.results);
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);
  for (const b of results) if (b.has_children && b.type !== "child_page" && b.type !== "child_database") b.children = await blocksOf(b.id);
  return results;
}

// ---------- property helpers ----------
const plain = (rt = []) => rt.map((t) => t.plain_text).join("");
function prop(page, name) {
  const p = page.properties[name];
  if (!p) return null;
  switch (p.type) {
    case "title": return plain(p.title);
    case "rich_text": return plain(p.rich_text);
    case "number": return p.number;
    case "select": return p.select?.name ?? null;
    case "checkbox": return p.checkbox;
    case "files": return p.files.map((f) => (f.type === "external" ? f.external.url : f.file.url));
    default: return null;
  }
}
const slugify = (s) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "untitled";

// ---------- images: download so links never expire ----------
const imageCache = new Map();
async function saveImage(url) {
  if (!url) return null;
  const key = url.split("?")[0];
  if (imageCache.has(key)) return imageCache.get(key);
  const res = await fetch(url);
  if (!res.ok) { console.warn("Image failed:", key); return null; }
  const buf = Buffer.from(await res.arrayBuffer());
  const type = res.headers.get("content-type") || "";
  const ext = type.includes("png") ? "png" : type.includes("webp") ? "webp" : type.includes("gif") ? "gif" : type.includes("svg") ? "svg" : "jpg";
  const name = crypto.createHash("sha1").update(key).digest("hex").slice(0, 16) + "." + ext;
  await fs.writeFile(path.join(OUT, "img", name), buf);
  const rel = "img/" + name;
  imageCache.set(key, rel);
  return rel;
}

// ---------- rich text + blocks -> HTML ----------
const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function rich(rt = []) {
  return rt.map((t) => {
    let s = esc(t.plain_text).replace(/\n/g, "<br>");
    const a = t.annotations || {};
    if (a.code) s = `<code>${s}</code>`;
    if (a.bold) s = `<strong>${s}</strong>`;
    if (a.italic) s = `<em>${s}</em>`;
    if (t.href) s = `<a href="${esc(t.href)}">${s}</a>`;
    return s;
  }).join("");
}
async function renderBlocks(blocks, root) {
  let html = "", list = null;
  const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
  for (const b of blocks) {
    const v = b[b.type] || {};
    const listTag = b.type === "bulleted_list_item" ? "ul" : b.type === "numbered_list_item" ? "ol" : null;
    if (listTag !== list) { closeList(); if (listTag) { html += `<${listTag}>`; list = listTag; } }
    const kids = b.children ? await renderBlocks(b.children, root) : "";
    switch (b.type) {
      case "paragraph": html += v.rich_text.length ? `<p>${rich(v.rich_text)}</p>` : ""; break;
      case "heading_1": case "heading_2": html += `<h2>${rich(v.rich_text)}</h2>`; break;
      case "heading_3": html += `<h3>${rich(v.rich_text)}</h3>`; break;
      case "bulleted_list_item": case "numbered_list_item": html += `<li>${rich(v.rich_text)}${kids}</li>`; break;
      case "quote": html += `<blockquote>${rich(v.rich_text)}</blockquote>`; break;
      case "divider": html += "<hr>"; break;
      case "image": {
        const src = await saveImage(v.type === "external" ? v.external.url : v.file.url);
        if (src) html += `<figure><img src="${root}${src}" loading="lazy" alt="${esc(plain(v.caption))}">${v.caption?.length ? `<figcaption>${rich(v.caption)}</figcaption>` : ""}</figure>`;
        break;
      }
      case "column_list": html += `<div class="cols">${kids}</div>`; break;
      case "column": html += `<div>${kids}</div>`; break;
      default: if (v.rich_text) html += `<p>${rich(v.rich_text)}</p>`;
    }
  }
  closeList();
  return html;
}

// ---------- top menu from the PSAA page ----------
// Reads the toggle headings (Abstract, Practice, ...) on config.menuPageId and lists what is inside each:
// sub-pages and database rows link to their Notion page; list items link to the first link in them.
const notionLink = async (id) => {
  try { const pg = await notion(`pages/${id}`); return pg.public_url || pg.url; }
  catch { return `https://www.notion.so/${id.replace(/-/g, "")}`; }
};
function labelOf(rt = []) {
  const bold = rt.filter((t) => t.annotations?.bold).map((t) => t.plain_text).join("").trim();
  const text = (bold || plain(rt)).replace(/^[\s.,:;–-]+|[\s.,:;–-]+$/g, "");
  return text;
}
async function itemsFromBlocks(blocks) {
  const items = [];
  for (const b of blocks) {
    const v = b[b.type] || {};
    if (b.type === "child_page") items.push({ name: v.title, href: await notionLink(b.id) });
    else if (b.type === "link_to_page" && v.page_id) {
      const pg = await notion(`pages/${v.page_id}`).catch(() => null);
      if (pg) items.push({ name: plain(Object.values(pg.properties).find((x) => x.type === "title")?.title), href: pg.public_url || pg.url });
    } else if (b.type === "child_database") {
      const rows = await notion(`databases/${b.id}/query`, { page_size: 100, sorts: [{ timestamp: "created_time", direction: "descending" }] }).catch((e) => (console.warn("Database not shared with the connection:", v.title), { results: [], error: String(e) }));
      for (const r of rows.results.sort((a, b) => b.created_time.localeCompare(a.created_time))) {
        const title = plain(Object.values(r.properties).find((x) => x.type === "title")?.title);
        if (title) items.push({ name: title, href: r.public_url || r.url });
      }
    } else if (v.rich_text && v.rich_text.length && !b.type.startsWith("heading")) {
      const name = labelOf(v.rich_text);
      const href = v.rich_text.find((t) => t.href)?.href || null;
      if (name) items.push({ name, href });
    }
    if (b.children && b.type !== "toggle" && (b.type === "column_list" || b.type === "column" || b.type === "synced_block")) items.push(...(await itemsFromBlocks(b.children)));
  }
  return items;
}
async function loadMenu() {
  const menu = Object.fromEntries(config.categories.map((c) => [c, []]));
  if (!TOKEN || !config.menuPageId) return menu;
  const blocks = await blocksOf(config.menuPageId);
  for (const b of blocks) {
    if (!b.type.startsWith("heading") && b.type !== "toggle") continue;
    const title = plain(b[b.type].rich_text).trim().toLowerCase();
    const cat = config.categories.find((c) => c.toLowerCase() === title);
    if (cat && b.children) menu[cat] = await itemsFromBlocks(b.children);
  }
  return menu;
}

// ---------- load content ----------
async function loadFromNotion() {
  const projects = [];
  for (const p of await queryAll(config.projectsDatabaseId)) {
    const name = prop(p, "Name") || "Untitled";
    projects.push({
      id: p.id, name,
      slug: prop(p, "Slug") || slugify(name),
      type: prop(p, "Type"), year: prop(p, "Year"), location: prop(p, "Location"),
      status: prop(p, "Status"), summary: prop(p, "Summary"),
      featured: prop(p, "Featured"), order: prop(p, "Order"),
      images: await Promise.all((prop(p, "Images") || []).map(saveImage)).then((a) => a.filter(Boolean)),
      blocks: await blocksOf(p.id),
    });
  }
  const pages = [];
  for (const p of await queryAll(config.pagesDatabaseId)) {
    const name = prop(p, "Name") || "Untitled";
    pages.push({ id: p.id, name, slug: prop(p, "Slug") || slugify(name), order: prop(p, "Order"), blocks: await blocksOf(p.id) });
  }
  return { projects, pages };
}

async function loadSample() {
  const colors = ["#c9c4bb", "#a9b3b8", "#d8d2c6", "#b7b2a8", "#9ea7a1", "#cfc9bf"];
  const ph = async (i, label) => {
    const name = `sample-${i}.svg`;
    await fs.writeFile(path.join(OUT, "img", name),
      `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><rect width="100%" height="100%" fill="${colors[i % colors.length]}"/><text x="50%" y="50%" font-family="sans-serif" font-size="28" fill="#fff" text-anchor="middle">${label}</text></svg>`);
    return "img/" + name;
  };
  const types = ["house", "museum", "pavilion", "housing", "exhibition", "thesis"];
  const projects = [];
  for (let i = 0; i < 6; i++) {
    const name = ["House in Nonthaburi", "Riverside Museum", "Garden Pavilion", "Apartment in Ari", "Tabula Rasa", "Library Study"][i];
    projects.push({
      name, slug: slugify(name), type: types[i], year: 2026 - i, location: "Bangkok, Thailand",
      status: i % 2 ? "unbuilt" : "built", summary: "Sample project. Replace with your own in Notion.",
      featured: i < 4, order: i + 1,
      images: [await ph(i, name), await ph(i + 1, name + " — 2")],
      blocks: [{ type: "paragraph", paragraph: { rich_text: [{ plain_text: "Project description goes here. Text and images written in the Notion page body appear on this page, in order.", annotations: {} }] } }],
    });
  }
  const page = (name, text, order) => ({ name, slug: slugify(name), order, blocks: [{ type: "paragraph", paragraph: { rich_text: [{ plain_text: text, annotations: {} }] } }] });
  return { projects, pages: [page("News", "News items appear here.", 1), page("About", "A short bio.", 2), page("Publications", "Publications list.", 3), page("Education", "Education.", 4), page("Contact", "email@example.com", 5)] };
}

// ---------- templates ----------
let MENU = {};
const VERSION = Date.now().toString(36); // forces browsers to load fresh CSS/JS after each update
function layout({ title, root, body, pages, current, bodyClass = "" }) {
  // Top-right menu: one item per category; each opens a list of projects linking to their Notion pages
  const nav = config.categories.map((cat) => {
    const items = MENU[cat] || [];
    const list = items.length
      ? items.map((p) => p.href ? `<a href="${esc(p.href)}" target="_blank" rel="noopener">${esc(p.name)}</a>` : `<span class="item">${esc(p.name)}</span>`).join("")
      : `<span class="empty">coming soon</span>`;
    return `<div class="dd"><button class="dd-btn">${esc(cat.toUpperCase())}</button><div class="dd-list">${list}</div></div>`;
  }).join("");
  return `<!DOCTYPE html>
<html lang="${config.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title ? `${title} — ${config.siteName}` : config.siteName)}</title>
<meta name="description" content="${esc(config.description)}">
<link rel="stylesheet" href="${root}assets/style.css?v=${VERSION}">
</head>
<body class="${bodyClass}">
<header class="top">
  <a class="logo" href="${config.logoLink || root}"${config.logoLink ? ' target="_blank" rel="noopener"' : ""}>${esc(config.siteName.toUpperCase())}</a>
  <nav class="topnav">${nav}</nav>
</header>
${body}
<footer class="foot">© ${new Date().getFullYear()} ${esc(config.siteName)}</footer>
<script src="${root}assets/site.js?v=${VERSION}"></script>
</body>
</html>`;
}

const meta = (p) => [p.year, p.location, p.type, p.status].filter((x) => x !== null && x !== undefined && x !== "").map(esc).join(" / ");

async function build() {
  await fs.rm(OUT, { recursive: true, force: true });
  await fs.mkdir(path.join(OUT, "img"), { recursive: true });
  await fs.cp("assets", path.join(OUT, "assets"), { recursive: true });

  const { projects, pages } = TOKEN ? await loadFromNotion() : (console.log("No NOTION_TOKEN: building with sample content."), await loadSample());
  const byOrder = (a, b) => (a.order ?? 9999) - (b.order ?? 9999) || (b.year ?? 0) - (a.year ?? 0);
  projects.sort(byOrder); pages.sort(byOrder);
  MENU = await loadMenu();
  if (!TOKEN) MENU = { Abstract: [{ name: "Research interest 1 : Structural design and Net Zero architecture", href: "#" }], Practice: [{ name: "Sample", href: "#" }], Research: [{ name: "Life-cycle-aware structural optimization of timber lattice shells", href: "#" }], "Material Resource": [{ name: "Perspective Drawing", href: "#" }] };

  // Home: full-screen slideshow.
  // If a "cover" folder with images sits next to this file, those are used (in file-name order).
  // Otherwise the first image of each Featured project is used.
  let slides = [];
  const coverFiles = await fs.readdir("cover").catch(() => []);
  const coverImgs = coverFiles.filter((f) => /\.(jpe?g|png|webp|gif|mp4)$/i.test(f)).sort();
  if (coverImgs.length) {
    await fs.mkdir(path.join(OUT, "img", "cover"), { recursive: true });
    for (const f of coverImgs) {
      await fs.copyFile(path.join("cover", f), path.join(OUT, "img", "cover", f));
      slides.push({ src: `img/cover/${f}`, name: "", href: null });
    }
  } else {
    slides = projects.filter((p) => p.featured && p.images[0]).map((p) => ({ src: p.images[0], name: p.name, href: `projects/${p.slug}/` }));
  }
  // "Research" button on the home page: plays every .mp4 in the "video" folder, in file-name order.
  // A .jpg with the same name is shown while the video loads.
  const videos = (await fs.readdir("video").catch(() => [])).filter((f) => /\.mp4$/i.test(f)).sort();
  if (videos.length) await fs.cp("video", path.join(OUT, "video"), { recursive: true });
  const modes = videos.length ? `<div class="research">
${videos.map((f, i) => `<video class="vslide${i === 0 ? " on" : ""}" src="video/${f}" poster="video/${f.replace(/\.mp4$/i, ".jpg")}" muted playsinline preload="none" aria-label="Research video ${i + 1}"></video>`).join("\n")}
</div>
<div class="dots vdots">${videos.map((_, i) => `<button${i === 0 ? ' class="on"' : ""}>${i + 1}</button>`).join("")}</div>
<div class="modes"><button class="on" data-mode="practice" aria-pressed="true">ARCHITECTURAL PRACTICE</button><button data-mode="research" aria-pressed="false">RESEARCH</button></div>` : "";
  const home = `<main class="slideshow">
${slides.map((s, i) => {
    if (/\.mp4$/i.test(s.src)) return `<div class="slide film${i === 0 ? " on" : ""}"><video src="${s.src}" muted playsinline preload="metadata" aria-label="Project video"></video></div>`;
    const tag = s.href ? "a" : "div";
    return `<${tag} class="slide${i === 0 ? " on" : ""}"${s.href ? ` href="${s.href}"` : ""}><img src="${s.src}" alt="${esc(s.name)}"${i ? ' loading="lazy"' : ""}>${s.name ? `<span class="cap">${esc(s.name)}</span>` : ""}</${tag}>`;
  }).join("\n")}
<div class="dots pdots">${slides.map((_, i) => `<button${i === 0 ? ' class="on"' : ""}>${i + 1}</button>`).join("")}</div>
${modes}
<button class="arrow prev" aria-label="Previous">‹</button><button class="arrow next" aria-label="Next">›</button>
</main>`;
  await write("index.html", layout({ title: "", root: "", body: home, pages, current: "home", bodyClass: "home" }));

  // Projects index with type filter
  const types = [...new Set(projects.map((p) => p.type).filter(Boolean))];
  const idx = `<main class="wrap">
<div class="filters"><button class="on" data-f="all">all</button>${types.map((t) => `<button data-f="${esc(t)}">${esc(t)}</button>`).join("")}</div>
<div class="grid">
${projects.map((p) => `<a class="card" data-type="${esc(p.type || "")}" href="${p.slug}/">${p.images[0] ? `<img src="../${p.images[0]}" loading="lazy" alt="${esc(p.name)}">` : '<div class="noimg"></div>'}<span class="t">${esc(p.name)}</span><span class="m">${esc(p.year ?? "")}</span></a>`).join("\n")}
</div></main>`;
  await write("projects/index.html", layout({ title: "Projects", root: "../", body: idx, pages, current: "projects" }));

  // Project pages
  for (const [i, p] of projects.entries()) {
    const root = "../../";
    const body = await renderBlocks(p.blocks, root);
    const prev = projects[i - 1], next = projects[i + 1];
    const html = `<main class="wrap project">
<div class="gallery">${p.images.map((src) => `<img src="${root}${src}" loading="lazy" alt="${esc(p.name)}">`).join("")}</div>
<article class="text">
<h1>${esc(p.name)}</h1>
<p class="meta">${meta(p)}</p>
${p.summary ? `<p class="summary">${esc(p.summary)}</p>` : ""}
${body}
<nav class="pn">${prev ? `<a href="../${prev.slug}/">← ${esc(prev.name)}</a>` : "<span></span>"}<a href="../">index</a>${next ? `<a href="../${next.slug}/">${esc(next.name)} →</a>` : "<span></span>"}</nav>
</article></main>`;
    await write(`projects/${p.slug}/index.html`, layout({ title: p.name, root, body: html, pages, current: "projects" }));
  }

  // Simple pages (About, News, ...)
  for (const pg of pages) {
    const root = "../";
    const body = `<main class="wrap"><article class="text"><h1>${esc(pg.name)}</h1>${await renderBlocks(pg.blocks, root)}</article></main>`;
    await write(`${pg.slug}/index.html`, layout({ title: pg.name, root, body, pages, current: pg.slug }));
  }

  await write(".nojekyll", "");
  console.log(`Built ${projects.length} projects and ${pages.length} pages into ./${OUT}`);
}

async function write(file, content) {
  const full = path.join(OUT, file);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content);
}

build().catch((e) => { console.error(e); process.exit(1); });
