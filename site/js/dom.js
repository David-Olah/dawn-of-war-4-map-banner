export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className = value;
    else if (key === "style") for (const [k, v] of Object.entries(value)) el.style.setProperty(k, v);
    else if (key in el && typeof value !== "string") el[key] = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const PATHS = {
  annihilation: "M4 3l10 11M20 3L10 14M3 14l5 5M8 14l-5 6M21 14l-5 5M16 14l5 6",
  domination: "M12 3v18M7 5h10v7l-5-2-5 2zM4 9v8l5 4M20 9v8l-5 4",
  maelstrom: "M5 3v14M5 21l-2-4h4zM12 3v13M12 21l-3-5h6zM19 3v14M19 21l-2-4h4z",
  defence: "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6zM12 3v18",
  people: "M8 11a3 3 0 100-6 3 3 0 000 6zM16 11a3 3 0 100-6 3 3 0 000 6zM2 20c0-5 3-7 6-7s6 2 6 7M14 14c4-2 8 0 8 6",
  chevron: "M5 9l7 7 7-7",
  search: "M10 17a7 7 0 100-14 7 7 0 000 14zM15 15l6 6",
  check: "M4 12l6 6L20 5",
  cross: "M3 3l18 18M21 3L3 21",
};

export function icon(name, className = "icon") {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", PATHS[name]);
  svg.append(path);
  return svg;
}
