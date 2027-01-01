import { runGuestCommand } from "./terminal";
import type { OSUser } from "../os/types";

interface GuestFileEntry {
  name: string;
  path: string;
  kind: "directory" | "file";
  size: number;
  modified: number;
}

interface GuestDirectory {
  path: string;
  entries: GuestFileEntry[];
}

const PYTHON = String.raw`
import base64
import json
import os
import shutil
import sys

HOME = os.path.realpath("/home/user")

def safe_path(value):
    path = os.path.realpath(value if os.path.isabs(value) else os.path.join(HOME, value))
    if os.path.commonpath((HOME, path)) != HOME:
        raise ValueError("That path is outside your home folder.")
    return path

def safe_name(value):
    if not value or value in (".", "..") or "/" in value or "\\" in value:
        raise ValueError("Enter a valid file or folder name.")
    if any(ord(ch) < 32 for ch in value):
        raise ValueError("File names cannot contain control characters.")
    return value

mode = sys.argv[1]

if mode == "list":
    folder = safe_path(sys.argv[2])
    rows = []
    with os.scandir(folder) as items:
        for item in items:
            if item.is_symlink():
                continue
            info = item.stat(follow_symlinks=False)
            rows.append({
                "name": item.name,
                "path": os.path.join(folder, item.name),
                "kind": "directory" if item.is_dir(follow_symlinks=False) else "file",
                "size": info.st_size,
                "modified": int(info.st_mtime),
            })
    rows.sort(key=lambda item: (item["kind"] != "directory", item["name"].casefold()))
    print(json.dumps({"path": folder, "entries": rows}, ensure_ascii=False))

elif mode == "read":
    file_path = safe_path(sys.argv[2])
    if not os.path.isfile(file_path):
        raise ValueError("That file is not a regular file.")
    if os.path.getsize(file_path) > 16 * 1024 * 1024:
        raise ValueError("Files larger than 2 MiB must be downloaded instead of edited.")
    with open(file_path, "rb") as source:
        print(base64.b64encode(source.read()).decode("ascii"))

elif mode == "write":
    file_path = safe_path(sys.argv[2])
    payload = base64.b64decode(sys.argv[3], validate=True)
    if len(payload) > 2 * 1024 * 1024:
        raise ValueError("Text files are limited to 2 MiB.")
    if os.path.isdir(file_path):
        raise ValueError("A folder cannot be overwritten as a file.")
    parent = os.path.dirname(file_path)
    if not os.path.isdir(parent):
        raise ValueError("The destination folder no longer exists.")
    with open(file_path, "wb") as destination:
        destination.write(payload)

elif mode == "upload":
    folder = safe_path(sys.argv[2])
    name = safe_name(sys.argv[3])
    payload = base64.b64decode(sys.argv[4], validate=True)
    if not os.path.isdir(folder):
        raise ValueError("The destination folder no longer exists.")
    destination = os.path.join(folder, name)
    if os.path.exists(destination):
        raise FileExistsError("A file with that name already exists.")
    with open(destination, "xb") as output:
        output.write(payload)

elif mode == "mkdir":
    folder = safe_path(sys.argv[2])
    name = safe_name(sys.argv[3])
    os.mkdir(os.path.join(folder, name))

elif mode == "rename":
    source = safe_path(sys.argv[2])
    name = safe_name(sys.argv[3])
    destination = os.path.join(os.path.dirname(source), name)
    if os.path.exists(destination):
        raise FileExistsError("A file or folder with that name already exists.")
    os.rename(source, destination)

elif mode == "delete":
    target = safe_path(sys.argv[2])
    if target == HOME:
        raise ValueError("The home folder cannot be deleted.")
    if os.path.isdir(target) and not os.path.islink(target):
        shutil.rmtree(target)
    else:
        os.unlink(target)

else:
    raise ValueError("Unsupported file operation.")
`;

export async function mountFiles(container: HTMLElement, user: OSUser): Promise<() => void> {
  const controller = new AbortController();
  const { signal } = controller;

  container.innerHTML = `
    <section class="files-app">
      <header class="files-toolbar">
        <div class="files-nav-controls">
          <button type="button" data-files-action="back" aria-label="Go back">‹</button>
          <button type="button" data-files-action="up" aria-label="Go up one folder">↑</button>
          <button type="button" data-files-action="refresh" aria-label="Refresh">↻</button>
        </div>
        <div class="files-location" id="files-location">/home/user</div>
        <div class="files-toolbar-actions">
          <button type="button" data-files-action="new-folder">New folder</button>
          <button type="button" data-files-action="new-file">New file</button>
          <button type="button" class="files-primary-action" data-files-action="upload">Upload</button>
          <input type="file" id="files-upload-input" multiple hidden>
        </div>
      </header>
      <div class="files-workspace">
        <aside class="files-sidebar" aria-label="Places">
          <button type="button" class="active" data-files-place="/home/user">Home</button>
          <button type="button" data-files-place="/home/user/Desktop">Desktop</button>
          <button type="button" data-files-place="/home/user/Documents">Documents</button>
          <button type="button" data-files-place="/home/user/Downloads">Downloads</button>
          <button type="button" data-files-place="/home/user/Pictures">Pictures</button>
        </aside>
        <main class="files-main">
          <div class="files-heading">
            <div>
              <h2 id="files-heading">Home</h2>
              <p id="files-count">Loading files…</p>
            </div>
            <input id="files-search" type="search" placeholder="Search this folder" aria-label="Search this folder">
          </div>
          <div class="files-list-head">
            <span>Name</span><span>Modified</span><span>Size</span><span></span>
          </div>
          <div id="files-list" class="files-list" role="list"></div>
          <div id="files-empty" class="files-empty" hidden>
            <h3>This folder is empty</h3>
            <p>Upload a file or create a folder to get started.</p>
          </div>
        </main>
      </div>
      <footer class="files-status"><span id="files-status-text">Your Linux home folder</span><span>Stored in 360 OS</span></footer>
      <div id="files-editor-backdrop" class="files-editor-backdrop" hidden>
        <section class="files-editor" role="dialog" aria-modal="true" aria-labelledby="files-editor-title">
          <header><h2 id="files-editor-title">Text file</h2><button type="button" data-files-editor-action="close">Close</button></header>
          <textarea id="files-editor-content" spellcheck="false"></textarea>
          <footer><span id="files-editor-status"></span><div><button type="button" data-files-editor-action="cancel">Cancel</button><button type="button" class="files-primary-action" data-files-editor-action="save">Save</button></div></footer>
        </section>
      </div>
    </section>
  `;

  const locationLabel = container.querySelector<HTMLElement>("#files-location");
  const heading = container.querySelector<HTMLElement>("#files-heading");
  const count = container.querySelector<HTMLElement>("#files-count");
  const list = container.querySelector<HTMLElement>("#files-list");
  const empty = container.querySelector<HTMLElement>("#files-empty");
  const status = container.querySelector<HTMLElement>("#files-status-text");
  const search = container.querySelector<HTMLInputElement>("#files-search");
  const uploadInput = container.querySelector<HTMLInputElement>("#files-upload-input");
  const editorBackdrop = container.querySelector<HTMLElement>("#files-editor-backdrop");
  const editorTitle = container.querySelector<HTMLElement>("#files-editor-title");
  const editorContent = container.querySelector<HTMLTextAreaElement>("#files-editor-content");
  const editorStatus = container.querySelector<HTMLElement>("#files-editor-status");

  if (!list || !status || !editorBackdrop || !editorContent) {
    throw new Error("The Files window could not be initialized.");
  }

  let currentPath = "/home/user";
  let currentEntries: GuestFileEntry[] = [];
  let selectedPath = "";
  let editorPath = "";
  const history: string[] = [];

  const execute = async (mode: string, ...args: string[]): Promise<string> =>
    runGuestCommand("python3", user, ["-c", PYTHON, mode, ...args]);

  const setStatus = (message: string): void => {
    if (status) status.textContent = message;
  };

  const showError = (error: unknown): void => {
    setStatus(error instanceof Error ? error.message : String(error));
  };

  const navigate = async (path: string, addHistory = true): Promise<void> => {
    if (!path.startsWith("/home/user")) {
      setStatus("You can browse your Linux home folder here.");
      return;
    }

    if (addHistory && currentPath !== path) history.push(currentPath);
    currentPath = path;
    selectedPath = "";
    if (locationLabel) locationLabel.textContent = path.replace("/home/user", "Home") || "Home";
    if (heading) heading.textContent = path === "/home/user" ? "Home" : path.split("/").filter(Boolean).at(-1) ?? "Home";
    if (list) list.innerHTML = '<div class="files-loading">Loading folder…</div>';

    try {
      const data = JSON.parse(await execute("list", path)) as GuestDirectory;
      currentEntries = data.entries;
      renderEntries();
      setStatus(data.path);
    } catch (error) {
      currentEntries = [];
      list.innerHTML = "";
      showError(error);
    }
  };

  const renderEntries = (): void => {
    if (!list) return;
    const query = search?.value.trim().toLocaleLowerCase() ?? "";
    const visible = currentEntries.filter(entry => entry.name.toLocaleLowerCase().includes(query));
    list.innerHTML = visible.map(entry => {
      const extension = entry.kind === "directory"
        ? ""
        : entry.name.includes(".") ? entry.name.split(".").pop()?.slice(0, 4).toUpperCase() ?? "FILE" : "FILE";
      const date = new Date(entry.modified * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
      const size = entry.kind === "directory" ? "Folder" : formatSize(entry.size);
      return `
        <div class="files-item ${selectedPath === entry.path ? "selected" : ""}" role="listitem" data-file-path="${escapeHtml(entry.path)}" data-file-kind="${entry.kind}">
          <button class="files-item-main" type="button" data-file-open="${escapeHtml(entry.path)}">
            <span class="files-item-glyph ${entry.kind === "directory" ? "folder" : "file"}"><span>${escapeHtml(extension)}</span></span>
            <span class="files-item-name">${escapeHtml(entry.name)}</span>
          </button>
          <span class="files-item-date">${escapeHtml(date)}</span>
          <span class="files-item-size">${escapeHtml(size)}</span>
          <span class="files-item-actions">
            ${entry.kind === "file" ? `<button type="button" data-file-download="${escapeHtml(entry.path)}" aria-label="Download ${escapeHtml(entry.name)}">Download</button>` : ""}
            <button type="button" data-file-rename="${escapeHtml(entry.path)}" aria-label="Rename ${escapeHtml(entry.name)}">Rename</button>
            <button type="button" data-file-delete="${escapeHtml(entry.path)}" aria-label="Delete ${escapeHtml(entry.name)}">Delete</button>
          </span>
        </div>
      `;
    }).join("");

    if (count) count.textContent = visible.length + (visible.length === 1 ? " item" : " items");
    if (empty) empty.hidden = visible.length !== 0;
  };

  const openFile = async (path: string): Promise<void> => {
    try {
      const entry = currentEntries.find(item => item.path === path);
      if (entry && entry.size > 2 * 1024 * 1024) {
        await downloadFile(path);
        setStatus("Large file downloaded. Files up to 2 MiB can be opened in the editor.");
        return;
      }
      const encoded = (await execute("read", path)).trim();
      const bytes = decodeBase64(encoded);
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (text.includes("\0")) throw new Error("Binary file");
      } catch {
        await downloadFile(path, bytes);
        setStatus("This file is not plain text. A copy was downloaded.");
        return;
      }

      editorPath = path;
      if (editorTitle) editorTitle.textContent = path.split("/").pop() ?? "Text file";
      editorContent.value = text;
      if (editorStatus) editorStatus.textContent = path;
      editorBackdrop.hidden = false;
      editorContent.focus();
    } catch (error) {
      showError(error);
    }
  };

  const downloadFile = async (path: string, knownBytes?: Uint8Array): Promise<void> => {
    try {
      const bytes = knownBytes ?? decodeBase64((await execute("read", path)).trim());
      const blob = new Blob([bytes.slice().buffer as ArrayBuffer]);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = path.split("/").pop() ?? "download";
      link.click();
      URL.revokeObjectURL(url);
      setStatus("Downloaded " + link.download);
    } catch (error) {
      showError(error);
    }
  };

  const closeEditor = (): void => {
    editorBackdrop.hidden = true;
    editorPath = "";
  };

  const saveEditor = async (): Promise<void> => {
    if (!editorPath) return;
    try {
      await execute("write", editorPath, encodeBase64(new TextEncoder().encode(editorContent.value)));
      closeEditor();
      await navigate(currentPath, false);
      setStatus("Saved " + editorPath.split("/").pop());
    } catch (error) {
      if (editorStatus) editorStatus.textContent = error instanceof Error ? error.message : String(error);
    }
  };

  container.addEventListener("click", event => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    const place = target.closest<HTMLElement>("[data-files-place]");
    if (place?.dataset.filesPlace) {
      container.querySelectorAll("[data-files-place]").forEach(item => item.classList.remove("active"));
      place.classList.add("active");
      void navigate(place.dataset.filesPlace);
      return;
    }

    const action = target.closest<HTMLElement>("[data-files-action]")?.dataset.filesAction;
    if (action) {
      if (action === "refresh") void navigate(currentPath, false);
      if (action === "back") {
        const previous = history.pop();
        if (previous) void navigate(previous, false);
      }
      if (action === "up" && currentPath !== "/home/user") {
        const parent = currentPath.replace(/\/$/, "").split("/").slice(0, -1).join("/") || "/home/user";
        void navigate(parent);
      }
      if (action === "new-folder") {
        const name = window.prompt("New folder name");
        if (name?.trim()) void execute("mkdir", currentPath, name.trim()).then(() => navigate(currentPath, false)).catch(showError);
      }
      if (action === "new-file") {
        const name = window.prompt("New file name");
        if (name?.trim()) {
          const path = currentPath.replace(/\/$/, "") + "/" + name.trim();
          void execute("write", path, encodeBase64(new Uint8Array())).then(() => openFile(path)).catch(showError);
        }
      }
      if (action === "upload") uploadInput?.click();
      return;
    }

    const download = target.closest<HTMLElement>("[data-file-download]");
    if (download?.dataset.fileDownload) {
      void downloadFile(download.dataset.fileDownload);
      return;
    }

    const rename = target.closest<HTMLElement>("[data-file-rename]");
    if (rename?.dataset.fileRename) {
      const oldPath = rename.dataset.fileRename;
      const oldName = oldPath.split("/").pop() ?? "";
      const name = window.prompt("Rename item", oldName);
      if (name?.trim() && name.trim() !== oldName) {
        void execute("rename", oldPath, name.trim()).then(() => navigate(currentPath, false)).catch(showError);
      }
      return;
    }

    const remove = target.closest<HTMLElement>("[data-file-delete]");
    if (remove?.dataset.fileDelete) {
      const path = remove.dataset.fileDelete;
      if (window.confirm("Delete " + path.split("/").pop() + "?")) {
        void execute("delete", path).then(() => navigate(currentPath, false)).catch(showError);
      }
      return;
    }

    const open = target.closest<HTMLElement>("[data-file-open]");
    if (open?.dataset.fileOpen) {
      selectedPath = open.dataset.fileOpen;
      renderEntries();
      return;
    }
  }, { signal });

  container.addEventListener("dblclick", event => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const row = target.closest<HTMLElement>(".files-item");
    if (!row) return;
    const path = row.dataset.filePath;
    const kind = row.dataset.fileKind;
    if (!path) return;
    if (kind === "directory") void navigate(path);
    else void openFile(path);
  }, { signal });

  container.querySelector<HTMLElement>("#files-search")?.addEventListener("input", renderEntries, { signal });
  uploadInput?.addEventListener("change", async () => {
    const files = Array.from(uploadInput.files ?? []);
    for (const file of files) {
      try {
        if (file.size > 16 * 1024 * 1024) throw new Error(file.name + " is larger than the 16 MiB upload limit.");
        const data = new Uint8Array(await file.arrayBuffer());
        await execute("upload", currentPath, file.name, encodeBase64(data));
      } catch (error) {
        showError(error);
      }
    }
    uploadInput.value = "";
    await navigate(currentPath, false);
  }, { signal });

  editorBackdrop.querySelectorAll<HTMLElement>("[data-files-editor-action]").forEach(button => {
    button.addEventListener("click", () => {
      const action = button.dataset.filesEditorAction;
      if (action === "close" || action === "cancel") closeEditor();
      if (action === "save") void saveEditor();
    }, { signal });
  });

  editorBackdrop.addEventListener("pointerdown", event => {
    if (event.target === editorBackdrop) closeEditor();
  }, { signal });

  await navigate("/home/user", false);
  setStatus("Signed in as " + user.username + ". Your files stay in the Linux guest disk.");

  return () => controller.abort();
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

function formatSize(bytes: number): string {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
