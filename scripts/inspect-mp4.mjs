import fs from "node:fs";

const filename = process.argv[2] ?? "intro.mp4";
const data = fs.readFileSync(filename);

function readBox(start, limit) {
  if (start + 8 > limit) return null;

  let size = data.readUInt32BE(start);
  const type = data.toString("ascii", start + 4, start + 8);
  let headerSize = 8;

  if (size === 1) {
    if (start + 16 > limit) return null;
    const largeSize = data.readBigUInt64BE(start + 8);
    if (largeSize > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("MP4 box is too large to inspect safely.");
    }
    size = Number(largeSize);
    headerSize = 16;
  } else if (size === 0) {
    size = limit - start;
  }

  if (size < headerSize || start + size > limit) {
    throw new Error("Invalid MP4 box size in " + filename + ".");
  }

  return { type, start, size, headerSize, end: start + size };
}

function findMovieHeader(start, end) {
  for (let offset = start; offset < end;) {
    const box = readBox(offset, end);
    if (!box) break;

    if (box.type === "mvhd") return box;
    if (box.type === "moov") {
      const found = findMovieHeader(offset + box.headerSize, box.end);
      if (found) return found;
    }

    offset = box.end;
  }

  return null;
}

const movie = findMovieHeader(0, data.length);
if (!movie) {
  throw new Error("Could not find the MP4 movie header in " + filename + ".");
}

const body = movie.start + movie.headerSize;
const version = data.readUInt8(body);
let timescale;
let durationTicks;

if (version === 0) {
  timescale = data.readUInt32BE(body + 12);
  durationTicks = BigInt(data.readUInt32BE(body + 16));
} else if (version === 1) {
  timescale = data.readUInt32BE(body + 20);
  durationTicks = data.readBigUInt64BE(body + 24);
} else {
  throw new Error("Unsupported MP4 movie header version: " + version);
}

if (timescale === 0 || durationTicks === 0n) {
  throw new Error("The MP4 does not declare a finite movie duration.");
}

const seconds = Number(durationTicks) / timescale;
const minutes = Math.floor(seconds / 60);
const remainder = seconds - minutes * 60;
const formatted = String(minutes).padStart(2, "0") + ":" + remainder.toFixed(3).padStart(6, "0");

console.log("Startup intro duration: " + seconds.toFixed(3) + " seconds (" + formatted + ").");
