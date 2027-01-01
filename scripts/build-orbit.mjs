import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const orbitCommit = "46fde721b9618377fd044319d1d14711b1d14055";
const sourceDir = process.env.ORBIT_SOURCE_DIR
  ? path.resolve(process.env.ORBIT_SOURCE_DIR)
  : path.join(root, ".cache", "orbit-source");
const listsDir = path.join(root, ".cache", "orbit-filter-lists");
const outputDir = path.join(root, "src-tauri", "resources", "guest-orbit");
const outputFile = path.join(outputDir, "orbit");

if (process.platform !== "linux" || process.arch !== "arm64") {
  throw new Error("Orbit must be built on a native Linux ARM64 runner for the 360 OS Debian guest.");
}

function runGit(directory, args) {
  execFileSync("git", args, {
    cwd: directory,
    stdio: "inherit"
  });
}

function cloneOrUpdate(repository, directory) {
  if (!existsSync(path.join(directory, ".git"))) {
    rmSync(directory, { recursive: true, force: true });
    mkdirSync(path.dirname(directory), { recursive: true });
    execFileSync("git", [
      "clone",
      "--depth",
      "1",
      repository,
      directory
    ], { stdio: "inherit" });
    return;
  }

  runGit(directory, ["fetch", "--depth", "1", "origin"]);
  runGit(directory, ["checkout", "--detach", "FETCH_HEAD"]);
}

function findPython() {
  for (const executable of ["python3", "python"]) {
    try {
      execFileSync(executable, ["--version"], { stdio: "ignore" });
      return executable;
    } catch {
      // Try the next Python executable available on the runner.
    }
  }

  throw new Error("Python 3 is required to generate Orbit's bundled filter lists.");
}

if (!existsSync(path.join(sourceDir, ".git"))) {
  rmSync(sourceDir, { recursive: true, force: true });
  mkdirSync(path.dirname(sourceDir), { recursive: true });
  execFileSync("git", [
    "clone",
    "--no-checkout",
    "--filter=blob:none",
    "https://github.com/360DigitalCo/Orbit.git",
    sourceDir
  ], { stdio: "inherit" });
}

runGit(sourceDir, ["fetch", "--depth", "1", "origin", orbitCommit]);
runGit(sourceDir, ["checkout", "--detach", orbitCommit]);

const actualCommit = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: sourceDir,
  encoding: "utf8"
}).trim();

if (actualCommit !== orbitCommit) {
  throw new Error(`Orbit source mismatch: expected ${orbitCommit}, found ${actualCommit}.`);
}

console.log("Fetching the EasyList and uBlock filter sources...");
cloneOrUpdate("https://github.com/easylist/easylist.git", path.join(listsDir, "easylist"));
cloneOrUpdate("https://github.com/uBlockOrigin/uAssets.git", path.join(listsDir, "uassets"));

const bundledFilters = path.join(sourceDir, "src", "filters", "ublock_bundled.txt");
const python = findPython();

execFileSync(python, [
  "-I",
  path.join(sourceDir, "tools", "build_ublock.py"),
  "--easylist",
  path.join(listsDir, "easylist"),
  "--uassets",
  path.join(listsDir, "uassets"),
  "--out",
  bundledFilters
], {
  cwd: sourceDir,
  stdio: "inherit"
});

const filterRules = readFileSync(bundledFilters, "utf8")
  .split(/\r?\n/)
  .filter(line => line.length > 0 && !line.startsWith("!")).length;

if (filterRules < 100) {
  throw new Error(`Orbit's bundled filter generation produced only ${filterRules} rules.`);
}

console.log(`Prepared ${filterRules.toLocaleString()} bundled Orbit filter rules.`);

function preparePdfViewer() {
  const temporaryDir = path.join(sourceDir, ".pdfjs-tmp");
  const viewerDir = path.join(sourceDir, "src", "games", "_pdfjs");
  const viewerScript = path.join(viewerDir, "pdf.min.js");
  const workerScript = path.join(viewerDir, "pdf.worker.min.js");
  const licenseFile = path.join(viewerDir, "LICENSE.txt");

  if (existsSync(viewerScript) && existsSync(workerScript) && existsSync(licenseFile)) {
    console.log("Reusing Orbit's cached PDF.js viewer.");
    return;
  }

  try {
    rmSync(temporaryDir, { recursive: true, force: true });
    mkdirSync(temporaryDir, { recursive: true });

    const packedFile = execFileSync("npm", [
      "pack",
      "pdfjs-dist@3.11.174",
      "--silent"
    ], {
      cwd: temporaryDir,
      encoding: "utf8"
    }).trim();

    if (!packedFile) {
      throw new Error("npm pack did not return a package filename.");
    }

    execFileSync("tar", [
      "-xzf",
      path.join(temporaryDir, packedFile),
      "-C",
      temporaryDir
    ], { stdio: "inherit" });

    const packageDir = path.join(temporaryDir, "package");
    mkdirSync(viewerDir, { recursive: true });
    copyFileSync(path.join(packageDir, "build", "pdf.min.js"), path.join(viewerDir, "pdf.min.js"));
    copyFileSync(path.join(packageDir, "build", "pdf.worker.min.js"), path.join(viewerDir, "pdf.worker.min.js"));
    copyFileSync(path.join(packageDir, "LICENSE"), path.join(viewerDir, "LICENSE.txt"));
    console.log("Prepared Orbit's bundled PDF.js viewer.");
  } catch (error) {
    console.warn("PDF.js could not be prepared; Orbit will use the system PDF viewer.", error);
  } finally {
    rmSync(temporaryDir, { recursive: true, force: true });
  }
}

preparePdfViewer();

const binary = path.join(sourceDir, "target", "release", "orbit");
if (!existsSync(binary)) {
  execFileSync("cargo", ["build", "--release", "--locked"], {
    cwd: sourceDir,
    stdio: "inherit"
  });
}

if (!existsSync(binary)) {
  throw new Error("Cargo completed but Orbit's Linux ARM64 executable was not created.");
}

mkdirSync(outputDir, { recursive: true });
copyFileSync(binary, outputFile);
chmodSync(outputFile, 0o755);
console.log(`Prepared guest Orbit from ${orbitCommit} at ${outputFile}`);
