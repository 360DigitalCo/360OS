const iconSources: Record<string, string> = {
  files: "/assets/icons/apps/files.svg",
  terminal: "/assets/icons/apps/terminal.svg",
  browser: "/assets/icons/apps/browser.svg",
  settings: "/assets/icons/apps/settings.svg",
  store: "/assets/icons/apps/app-center.svg",
  system: "/assets/icons/apps/system-info.svg",
  "task-manager": "/assets/icons/apps/task-manager.svg",
  minimize: "/assets/icons/window/minimize.svg",
  maximize: "/assets/icons/window/maximize.svg",
  close: "/assets/icons/window/close.svg"
};

const imageIcons = new Set(["browser"]);

export function icon(name: string, className = ""): string {
  const source = iconSources[name] ?? iconSources.system;
  const classNames = ["icon", imageIcons.has(name) ? "icon-image" : "icon-mask", className]
    .filter(Boolean)
    .join(" ");

  if (imageIcons.has(name)) {
    return `<img class="${classNames}" src="${source}" alt="" aria-hidden="true" draggable="false">`;
  }

  return `<span class="${classNames}" style="--icon-source: url('${source}')" aria-hidden="true"></span>`;
}
