import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const orbitCommit = "d808353f5d01c2a06b3af18a5069a9f89fb84f67";
const sourceDir = process.env.ORBIT_SOURCE_DIR
  ? path.resolve(process.env.ORBIT_SOURCE_DIR)
  : path.join(root, ".cache", "orbit-source");
const outputDir = path.join(root, "src-tauri", "resources", "orbit");
const outputFile = path.join(outputDir, "orbit.exe");

if (process.platform !== "win32") {
  throw new Error("The bundled Orbit sidecar is currently built for Windows only.");
}

function runGit(args) {
  execFileSync("git", args, {
    cwd: sourceDir,
    stdio: "inherit"
  });
}

if (!existsSync(path.join(sourceDir, ".git"))) {
  if (existsSync(sourceDir)) {
    rmSync(sourceDir, { recursive: true, force: true });
  }

  mkdirSync(path.dirname(sourceDir), { recursive: true });
  execFileSync("git", [
    "clone",
    "--no-checkout",
    "--filter=blob:none",
    "https://github.com/360DigitalCo/Orbit.git",
    sourceDir
  ], { stdio: "inherit" });
}

runGit(["fetch", "--depth", "1", "origin", orbitCommit]);
runGit(["checkout", "--detach", orbitCommit]);

const actualCommit = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: sourceDir,
  encoding: "utf8"
}).trim();

if (actualCommit !== orbitCommit) {
  throw new Error(`Orbit source mismatch: expected ${orbitCommit}, found ${actualCommit}.`);
}

const binary = path.join(sourceDir, "target", "release", "orbit.exe");
if (!existsSync(binary)) {
  execFileSync("cargo", ["build", "--release", "--locked"], {
    cwd: sourceDir,
    stdio: "inherit"
  });
}

if (!existsSync(binary)) {
  throw new Error("Cargo completed but Orbit's Windows executable was not created.");
}

mkdirSync(outputDir, { recursive: true });
copyFileSync(binary, outputFile);
console.log(`Bundled Orbit from ${orbitCommit} at ${outputFile}`);
