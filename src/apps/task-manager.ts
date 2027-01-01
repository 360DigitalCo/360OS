import { invoke } from "@tauri-apps/api/core";

interface TaskProcess {
  pid: number;
  name: string;
  executable: string;
  status: string;
  cpuUsage: number;
  memoryBytes: number;
}

interface TaskSnapshot {
  osName: string;
  osVersion: string;
  cpuCount: number;
  cpuUsage: number;
  totalMemory: number;
  usedMemory: number;
  processCount: number;
  processes: TaskProcess[];
}

export async function mountTaskManager(container: HTMLElement): Promise<() => void> {
  let disposed = false;
  let timer: number | undefined;
  let latest: TaskSnapshot | null = null;

  container.innerHTML = `
    <section class="task-manager">
      <header class="task-manager-toolbar">
        <div>
          <h2>Task Manager</h2>
          <p id="task-manager-system">Reading system information…</p>
        </div>
        <div class="task-manager-toolbar-actions">
          <span id="task-manager-refresh-state">Updating</span>
          <button type="button" id="task-manager-refresh">Refresh</button>
        </div>
      </header>
      <div class="task-manager-overview">
        <article class="task-manager-metric">
          <div class="task-manager-metric-heading"><span>CPU</span><strong id="task-manager-cpu">--%</strong></div>
          <div class="task-manager-track"><div id="task-manager-cpu-bar" class="task-manager-track-fill"></div></div>
          <p id="task-manager-cpu-caption">Processor usage</p>
        </article>
        <article class="task-manager-metric">
          <div class="task-manager-metric-heading"><span>Memory</span><strong id="task-manager-memory">--</strong></div>
          <div class="task-manager-track"><div id="task-manager-memory-bar" class="task-manager-track-fill memory"></div></div>
          <p id="task-manager-memory-caption">Physical memory used</p>
        </article>
        <article class="task-manager-metric task-manager-process-metric">
          <div class="task-manager-metric-heading"><span>Processes</span><strong id="task-manager-process-count">--</strong></div>
          <p id="task-manager-process-caption">Running applications and services</p>
        </article>
      </div>
      <div class="task-manager-process-heading">
        <div><h3>Processes</h3><p>Sorted by processor usage.</p></div>
        <input id="task-manager-search" type="search" placeholder="Search processes" aria-label="Search processes">
      </div>
      <div class="task-manager-table-head">
        <span>Name</span><span>PID</span><span>Status</span><span>CPU</span><span>Memory</span>
      </div>
      <div id="task-manager-processes" class="task-manager-processes" role="list"></div>
      <footer class="task-manager-footer"><span id="task-manager-status">Waiting for system metrics.</span><span>Host processes</span></footer>
    </section>
  `;

  const systemLabel = container.querySelector<HTMLElement>("#task-manager-system");
  const refreshState = container.querySelector<HTMLElement>("#task-manager-refresh-state");
  const cpuLabel = container.querySelector<HTMLElement>("#task-manager-cpu");
  const cpuBar = container.querySelector<HTMLElement>("#task-manager-cpu-bar");
  const cpuCaption = container.querySelector<HTMLElement>("#task-manager-cpu-caption");
  const memoryLabel = container.querySelector<HTMLElement>("#task-manager-memory");
  const memoryBar = container.querySelector<HTMLElement>("#task-manager-memory-bar");
  const memoryCaption = container.querySelector<HTMLElement>("#task-manager-memory-caption");
  const processCount = container.querySelector<HTMLElement>("#task-manager-process-count");
  const processCaption = container.querySelector<HTMLElement>("#task-manager-process-caption");
  const processList = container.querySelector<HTMLElement>("#task-manager-processes");
  const status = container.querySelector<HTMLElement>("#task-manager-status");
  const search = container.querySelector<HTMLInputElement>("#task-manager-search");
  const refreshButton = container.querySelector<HTMLButtonElement>("#task-manager-refresh");

  const renderProcesses = (): void => {
    if (!processList || !latest) return;
    const filter = search?.value.trim().toLocaleLowerCase() ?? "";
    const rows = latest.processes.filter(process =>
      process.name.toLocaleLowerCase().includes(filter) ||
      process.executable.toLocaleLowerCase().includes(filter) ||
      String(process.pid).includes(filter)
    );

    processList.innerHTML = rows.map(process => {
      const cpu = Math.max(0, process.cpuUsage);
      return `
        <div class="task-manager-process-row" role="listitem">
          <div class="task-manager-process-name">
            <span class="task-manager-process-icon">${escapeHtml(process.name.slice(0, 1).toUpperCase() || "?")}</span>
            <span><strong>${escapeHtml(process.name || process.executable || "Unknown process")}</strong><small>${escapeHtml(process.executable)}</small></span>
          </div>
          <span class="task-manager-process-pid">${process.pid}</span>
          <span class="task-manager-process-status">${escapeHtml(process.status)}</span>
          <span class="task-manager-process-cpu">${cpu.toFixed(1)}%</span>
          <span class="task-manager-process-memory">${formatBytes(process.memoryBytes)}</span>
        </div>
      `;
    }).join("");

    if (!rows.length) {
      processList.innerHTML = '<div class="task-manager-empty">No processes match this search.</div>';
    }
  };

  const refresh = async (): Promise<void> => {
    if (disposed) return;
    if (refreshState) refreshState.textContent = "Updating";
    try {
      latest = await invoke<TaskSnapshot>("task_manager_snapshot");
      if (disposed) return;

      const cpu = Math.max(0, Math.min(100, latest.cpuUsage));
      const memoryPercent = latest.totalMemory > 0
        ? Math.max(0, Math.min(100, latest.usedMemory / latest.totalMemory * 100))
        : 0;

      if (systemLabel) systemLabel.textContent = latest.osName + " · " + latest.osVersion + " · " + latest.cpuCount + " logical processors";
      if (cpuLabel) cpuLabel.textContent = cpu.toFixed(0) + "%";
      if (cpuBar) cpuBar.style.width = cpu + "%";
      if (cpuCaption) cpuCaption.textContent = latest.cpuCount + " logical processors";
      if (memoryLabel) memoryLabel.textContent = memoryPercent.toFixed(0) + "%";
      if (memoryBar) memoryBar.style.width = memoryPercent + "%";
      if (memoryCaption) memoryCaption.textContent = formatBytes(latest.usedMemory) + " of " + formatBytes(latest.totalMemory);
      if (processCount) processCount.textContent = String(latest.processCount);
      if (processCaption) processCaption.textContent = "Processes reported by the host operating system";
      if (status) status.textContent = "Last updated " + new Date().toLocaleTimeString();
      if (refreshState) refreshState.textContent = "Live";
      renderProcesses();
    } catch (error) {
      if (refreshState) refreshState.textContent = "Unavailable";
      if (status) status.textContent = error instanceof Error ? error.message : String(error);
    }
  };

  refreshButton?.addEventListener("click", () => void refresh());
  search?.addEventListener("input", renderProcesses);
  await refresh();

  timer = window.setInterval(() => void refresh(), 2500);

  return () => {
    disposed = true;
    if (timer !== undefined) window.clearInterval(timer);
  };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  if (bytes < 1024 ** 3) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  return (bytes / (1024 ** 3)).toFixed(2) + " GB";
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character] ?? character);
}
