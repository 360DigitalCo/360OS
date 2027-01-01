import type { KernelHandle } from "unkernel/web";
import type { OSUser } from "../os/types";
import { prepareGuest } from "./terminal";

export interface GuestTaskProcess {
  pid: number;
  name: string;
  executable: string;
  status: string;
  cpuUsage: number;
  memoryBytes: number;
}

export interface GuestTaskSnapshot {
  osName: string;
  osVersion: string;
  cpuCount: number;
  cpuTotalTicks: number;
  cpuIdleTicks: number;
  totalMemory: number;
  usedMemory: number;
  processCount: number;
  processes: GuestTaskProcess[];
}

export async function getGuestTaskSnapshot(user: OSUser): Promise<GuestTaskSnapshot> {
  const kernel: KernelHandle = await prepareGuest(user);
  const script = [
    "set -eu",
    "os_name=\"$(. /etc/os-release 2>/dev/null; printf '%s' \"$PRETTY_NAME\")\"",
    "kernel_release=\"$(uname -r)\"",
    "cpu_count=\"$(awk '/^processor[[:space:]]*:/ { count++ } END { print count ? count : 1 }' /proc/cpuinfo)\"",
    "printf 'SYSTEM\\t%s\\t%s\\n' \"$os_name\" \"$kernel_release\"",
    "printf 'CPU_COUNT\\t%s\\n' \"$cpu_count\"",
    "awk '/^cpu / { total=0; for (i=2; i<=NF; i++) total += $i; idle=$5+$6; printf \"CPU_TICKS\\t%.0f\\t%.0f\\n\", total, idle }' /proc/stat",
    "awk '/^MemTotal:/ { total=$2 } /^MemAvailable:/ { available=$2 } END { if (total <= 0) exit 1; if (available < 0) available=0; printf \"MEMORY\\t%.0f\\t%.0f\\n\", (total-available)*1024, total*1024 }' /proc/meminfo",
    "process_count=\"$(ps -e -o pid= | wc -l)\"",
    "printf 'PROCESS_COUNT\\t%s\\n' \"$process_count\"",
    "ps -e -o pid=,comm=,stat=,pcpu=,rss= --sort=-pcpu | head -n 150 | awk '{ printf \"PROCESS\\t%s\\t%s\\t%s\\t%s\\t%s\\n\", $1, $2, $3, $4, $5 }'"
  ].join("\n");

  const result = await kernel.exec("sh", ["-c", script], { user: "root" });
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || "The Linux guest could not report its system metrics.");
  }

  let osName = "Linux";
  let osVersion = "Unknown kernel";
  let cpuCount = 1;
  let cpuTotalTicks = 0;
  let cpuIdleTicks = 0;
  let totalMemory = 0;
  let usedMemory = 0;
  let processCount = 0;
  const processes: GuestTaskProcess[] = [];

  for (const line of result.stdout.split(/\r?\n/)) {
    if (!line) continue;
    const fields = line.split("\t");

    switch (fields[0]) {
      case "SYSTEM":
        osName = fields[1] || osName;
        osVersion = fields[2] ? "Linux " + fields[2] : osVersion;
        break;
      case "CPU_COUNT":
        cpuCount = Math.max(1, Number.parseInt(fields[1] ?? "1", 10) || 1);
        break;
      case "CPU_TICKS":
        cpuTotalTicks = Number(fields[1]) || 0;
        cpuIdleTicks = Number(fields[2]) || 0;
        break;
      case "MEMORY":
        usedMemory = Number(fields[1]) || 0;
        totalMemory = Number(fields[2]) || 0;
        break;
      case "PROCESS_COUNT":
        processCount = Number.parseInt(fields[1] ?? "0", 10) || 0;
        break;
      case "PROCESS": {
        const pid = Number.parseInt(fields[1] ?? "", 10);
        if (!Number.isFinite(pid)) break;
        const name = fields[2] || "Unknown process";
        const rssKilobytes = Number(fields[5]) || 0;
        processes.push({
          pid,
          name,
          executable: name,
          status: fields[3] || "Unknown",
          cpuUsage: Number.parseFloat(fields[4] ?? "0") || 0,
          memoryBytes: rssKilobytes * 1024
        });
        break;
      }
    }
  }

  if (totalMemory <= 0 || cpuTotalTicks <= 0) {
    throw new Error("The Linux guest did not expose usable CPU and memory metrics.");
  }

  return {
    osName,
    osVersion,
    cpuCount,
    cpuTotalTicks,
    cpuIdleTicks,
    totalMemory,
    usedMemory,
    processCount,
    processes
  };
}
