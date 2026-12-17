(() => {
  const links = [...document.querySelectorAll("[data-task]")];
  const details = [...document.querySelectorAll("[data-detail]")];
  const filters = [...document.querySelectorAll("[data-filter]")];
  const panel = document.querySelector(".details");
  const noSelection = document.querySelector("#no-selection");
  const noIssues = document.querySelector("#no-issues");
  const status = document.querySelector("#filter-status");
  const narrow = matchMedia("(max-width: 680px)");
  let selected = panel.dataset.default;

  function select(id) {
    const visible = links.filter((link) => !link.closest("li").hidden);
    const selection = visible.find((link) => link.dataset.task === id) ?? visible[0];
    selected = selection?.dataset.task ?? "";
    links.forEach((link) => {
      if (link.dataset.task === selected) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    });
    const detail = details.find((item) => item.dataset.detail === selected);
    details.forEach((item) => { item.hidden = item !== detail; });
    noSelection.hidden = Boolean(detail);
    return detail;
  }

  select(location.hash.startsWith("#task-") ? location.hash.slice(6) : selected);
  links.forEach((link) => link.addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const detail = select(link.dataset.task);
    if (!detail) return;
    history.replaceState(null, "", link.getAttribute("href"));
    if (narrow.matches) {
      detail.querySelector("h2").focus({ preventScroll: true });
      detail.scrollIntoView({ block: "start" });
    }
  }));

  for (const filter of filters) {
    filter.addEventListener("click", () => {
      const showIssues = filter.dataset.filter === "issues";
      filters.forEach((item) => item.setAttribute("aria-pressed", String(item === filter)));
      for (const link of links) {
        const row = link.closest("li");
        row.hidden = showIssues && row.dataset.result !== "issue";
      }
      const count = links.filter((link) => !link.closest("li").hidden).length;
      status.textContent = "当前显示 " + count + " 个任务";
      noIssues.hidden = count > 0;
      const detail = select(selected);
      if (!detail && location.hash.startsWith("#task-")) history.replaceState(null, "", location.href.split("#", 1)[0]);
      else if (detail && location.hash.startsWith("#task-")) history.replaceState(null, "", "#" + detail.id);
    });
  }
  if (links.length) document.querySelector(".filter").hidden = false;
})();
