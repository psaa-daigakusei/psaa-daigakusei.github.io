// Home slideshow
(function () {
  const slides = [...document.querySelectorAll(".slide")];
  if (!slides.length) return;
  const dots = [...document.querySelectorAll(".dots button")];
  let i = 0, timer, paused = false;
  function go(n) {
    if (paused) return;
    slides[i].classList.remove("on"); dots[i] && dots[i].classList.remove("on");
    i = (n + slides.length) % slides.length;
    slides[i].classList.add("on"); dots[i] && dots[i].classList.add("on");
    clearInterval(timer); timer = setInterval(() => go(i + 1), 5000);
  }
  document.querySelector(".prev").onclick = () => go(i - 1);
  document.querySelector(".next").onclick = () => go(i + 1);
  dots.forEach((d, n) => (d.onclick = () => go(n)));
  document.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") go(i - 1); if (e.key === "ArrowRight") go(i + 1); });
  go(0);

  // Architectural practice (photos) / Research (video)
  const home = document.querySelector(".slideshow"), video = document.querySelector(".research-video");
  const modes = [...document.querySelectorAll(".modes button")];
  modes.forEach((b) => (b.onclick = () => {
    const research = b.dataset.mode === "research";
    if (research === paused) return;
    modes.forEach((m) => { m.classList.toggle("on", m === b); m.setAttribute("aria-pressed", m === b); });
    home.classList.toggle("show-research", research);
    paused = research;
    if (research) { clearInterval(timer); video.currentTime = 0; video.play().catch(() => { video.controls = true; }); }
    else { video.pause(); go(i); }
  }));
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
