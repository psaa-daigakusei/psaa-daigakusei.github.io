// Home slideshow: photos (Architectural practice) and videos (Research)
(function () {
  const home = document.querySelector(".slideshow");
  const slides = [...document.querySelectorAll(".slide")];
  if (!home || !slides.length) return;
  const dots = [...document.querySelectorAll(".pdots button")];
  const videos = [...document.querySelectorAll(".vslide")], vdots = [...document.querySelectorAll(".vdots button")];
  const modes = [...document.querySelectorAll(".modes button")];
  let i = 0, v = 0, timer, research = false;
  const mark = (list, n) => list.forEach((el, k) => el.classList.toggle("on", k === n));

  const stopClips = (keep) => slides.forEach((s) => { const c = s.querySelector("video"); if (c && c !== keep) c.pause(); });

  function photo(n) {
    i = (n + slides.length) % slides.length;
    mark(slides, i); mark(dots, i);
    clearTimeout(timer);
    const clip = slides[i].querySelector("video");
    home.classList.toggle("show-film", !!clip);
    stopClips(clip);
    const next = (ms) => { timer = setTimeout(() => photo(i + 1), ms); };
    if (!clip) return next(5000);
    // A video slide plays to its end, pauses briefly, then moves on
    clip.onended = () => { if (!research) next(600); };
    clip.onerror = () => { if (!research) next(5000); };
    clip.currentTime = 0;
    clip.play().catch((e) => { if (e.name === "NotAllowedError") next(5000); });
  }
  function film(n) {
    v = (n + videos.length) % videos.length;
    mark(videos, v); mark(vdots, v);
    videos.forEach((el, k) => { if (k !== v) el.pause(); });
    videos[v].currentTime = 0;
    videos[v].play().catch((e) => { if (e.name === "NotAllowedError") videos[v].controls = true; });
  }
  const step = (d) => (research ? film(v + d) : photo(i + d));

  document.querySelector(".prev").onclick = () => step(-1);
  document.querySelector(".next").onclick = () => step(1);
  document.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") step(-1); if (e.key === "ArrowRight") step(1); });
  dots.forEach((d, n) => (d.onclick = () => photo(n)));
  vdots.forEach((d, n) => (d.onclick = () => film(n)));
  videos.forEach((el) => el.addEventListener("ended", () => { if (research) film(v + 1); }));

  modes.forEach((b) => (b.onclick = () => {
    const want = b.dataset.mode === "research";
    if (want === research) return;
    research = want;
    modes.forEach((m) => { m.classList.toggle("on", m === b); m.setAttribute("aria-pressed", m === b); });
    home.classList.toggle("show-research", research);
    if (research) { clearTimeout(timer); stopClips(); film(v); }
    else { videos.forEach((el) => el.pause()); photo(i); }
  }));
  photo(0);
})();

// Project type filter (also works with ?type=museum links)
(function () {
  const buttons = [...document.querySelectorAll(".filters button")];
  if (!buttons.length) return;
  const cards = [...document.querySelectorAll(".card")];
  function apply(f) {
    buttons.forEach((b) => b.classList.toggle("on", b.dataset.f === f));
    cards.forEach((c) => c.classList.toggle("hide", f !== "all" && c.dataset.type !== f));
  }
  buttons.forEach((b) => (b.onclick = () => { apply(b.dataset.f); history.replaceState(null, "", b.dataset.f === "all" ? "./" : "?type=" + encodeURIComponent(b.dataset.f)); }));
  const q = new URLSearchParams(location.search).get("type");
  if (q) apply(q);
})();

// Top menu dropdowns: hover on desktop, tap on phones
(function () {
  const dds = [...document.querySelectorAll(".dd")];
  dds.forEach((dd) => dd.querySelector(".dd-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    const was = dd.classList.contains("open");
    dds.forEach((d) => d.classList.remove("open"));
    if (!was) dd.classList.add("open");
  }));
  document.addEventListener("click", () => dds.forEach((d) => d.classList.remove("open")));
})();
