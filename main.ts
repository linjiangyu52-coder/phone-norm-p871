// Operator's ledger: the file is read as bytes and each line's digits are
// entered into a small fixed ledger. The calling code is then settled by
// direct dispatch on the first digits -- two flat tables indexed by the
// two- or three-digit code, each entry packing the trunk flag and a mask
// of the national lengths that country allows. No line ever becomes a
// string; answers are written straight into one output buffer.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";

// The 46 calling codes of the brief: code,trunkZero,lengths joined by
// dots. A code outside this table makes the line INVALID.
const SPEC =
  "1,0,10;20,1,8.9.10;27,1,9;30,0,10;31,1,9;32,1,8.9;33,1,9;34,0,9;" +
  "39,0,6.7.8.9.10.11;40,1,9;41,1,9;44,1,9.10;45,0,8;46,1,7.8.9;" +
  "47,0,8;48,0,9;49,1,6.7.8.9.10.11;51,1,8.9;52,0,10;55,1,10.11;" +
  "56,0,9;60,1,8.9.10;61,1,9;64,1,8.9.10;65,0,8;66,1,8.9;81,1,9.10;" +
  "82,1,8.9.10;84,1,9.10;86,1,10.11;90,1,10;91,1,10;92,1,9.10;94,1,9;" +
  "212,1,9;234,1,8.10;254,1,9;351,0,9;353,1,7.8.9;380,1,9;420,0,9;" +
  "852,0,8;886,1,8.9;966,1,9;971,1,8.9;972,1,8.9";

// Dispatch tables: info = (trunk << 12) | sum of 1 << allowedLength.
const BY_TWO = new Int16Array(100).fill(-1);
const BY_THREE = new Int16Array(1000).fill(-1);
let INFO_ONE = -1;
for (const row of SPEC.split(";")) {
  const [codeText, trunkText, lengthsText] = row.split(",");
  let info = trunkText === "1" ? 4096 : 0;
  for (const len of lengthsText.split(".")) info |= 1 << Number(len);
  const code = Number(codeText);
  if (codeText.length === 1) INFO_ONE = info;
  else if (codeText.length === 2) BY_TWO[code] = info;
  else BY_THREE[code] = info;
}

const INVALID = Buffer.from("INVALID\n");
const ledger = new Uint8Array(80); // one line's digits, values 0-9

// Does buf[p..] spell word, letters in any case? Returns the end or -1.
function spell(buf: Buffer, p: number, end: number, word: string): number {
  if (p + word.length > end) return -1;
  for (let i = 0; i < word.length; i++) {
    if ((buf[p + i] | 32) !== word.charCodeAt(i)) return -1;
  }
  return p + word.length;
}

// Step 1: the tail from the first letter or # must be exactly an
// extension marker, blanks, 1 to 6 digits, blanks, end of line.
function goodTail(buf: Buffer, p: number, end: number): boolean {
  let q: number;
  if (buf[p] === 35) q = p + 1; // #
  else {
    q = spell(buf, p, end, "extension");
    if (q < 0) {
      q = spell(buf, p, end, "ext");
      if (q >= 0 && q < end && buf[q] === 46) q++; // the dot of ext.
      if (q < 0) q = spell(buf, p, end, "x");
    }
    if (q < 0) return false;
  }
  while (q < end && (buf[q] === 32 || buf[q] === 9)) q++;
  let digits = 0;
  while (q < end && buf[q] >= 48 && buf[q] <= 57) { q++; digits++; }
  if (digits < 1 || digits > 6) return false;
  while (q < end && (buf[q] === 32 || buf[q] === 9)) q++;
  return q === end;
}

const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const name = readdirSync(inDir).find((f) => f.endsWith(".in")) || "";
const buf = readFileSync(inDir + "/" + name);

let out = Buffer.allocUnsafe(buf.length * 2 + 64);
let op = 0;
function room(extra: number): void {
  if (op + extra <= out.length) return;
  const bigger = Buffer.allocUnsafe(out.length * 2 + extra);
  out.copy(bigger, 0, 0, op);
  out = bigger;
}
function writeInvalid(): void {
  room(8);
  INVALID.copy(out, op);
  op += 8;
}
// Writes "+" then ledger[from..to), skipping ledger[skip] if skip >= 0.
function writeNumber(from: number, to: number, skip: number, leadOne: boolean): void {
  room(to - from + 4);
  out[op++] = 43; // +
  if (leadOne) out[op++] = 49; // the 1 of a North American number
  for (let i = from; i < to; i++) {
    if (i !== skip) out[op++] = ledger[i] + 48;
  }
  out[op++] = 10;
}

let pos = 0;
while (pos < buf.length) {
  let end = buf.indexOf(10, pos);
  if (end < 0) end = buf.length;
  let lineEnd = end;
  if (lineEnd > pos && buf[lineEnd - 1] === 13) lineEnd--; // CR of CRLF

  // Find where an extension tail would start, if anywhere.
  let cut = lineEnd;
  for (let i = pos; i < lineEnd; i++) {
    const b = buf[i];
    if (b === 35 || (b >= 65 && b <= 90) || (b >= 97 && b <= 122)) { cut = i; break; }
  }

  let bad = cut < lineEnd && !goodTail(buf, cut, lineEnd);
  // Step 2: enter the digits; one + before any digit; noise only else.
  let n = 0;
  let plus = false;
  if (!bad) {
    for (let i = pos; i < cut; i++) {
      const b = buf[i];
      if (b >= 48 && b <= 57) ledger[n++] = b - 48;
      else if (b === 43) {
        if (plus || n > 0) { bad = true; break; }
        plus = true;
      } else if (b !== 32 && b !== 9 && b !== 45 && b !== 46 &&
                 b !== 47 && b !== 40 && b !== 41) { bad = true; break; }
    }
  }
  if (bad || n === 0) { writeInvalid(); pos = end + 1; continue; }

  // Step 3: one international prefix at most.
  let start = 0;
  if (!plus) {
    if (n >= 2 && ledger[0] === 0 && ledger[1] === 0) start = 2;
    else if (n >= 3 && ledger[0] === 0 && ledger[1] === 1 && ledger[2] === 1) start = 3;
    else if (ledger[0] === 0) { writeInvalid(); pos = end + 1; continue; }
    else if (n === 10 && ledger[0] >= 2) {
      writeNumber(0, 10, -1, true); pos = end + 1; continue;
    }
  }

  // Step 4: dispatch on the calling code.
  const rem = n - start;
  let info = -1;
  let codeLen = 0;
  if (rem >= 1 && ledger[start] === 1) { info = INFO_ONE; codeLen = 1; }
  else if (rem >= 2) {
    info = BY_TWO[ledger[start] * 10 + ledger[start + 1]];
    codeLen = 2;
    if (info < 0 && rem >= 3) {
      info = BY_THREE[ledger[start] * 100 + ledger[start + 1] * 10 + ledger[start + 2]];
      codeLen = 3;
    }
  }
  if (info < 0) { writeInvalid(); pos = end + 1; continue; }
  const code = codeLen === 1 ? 1
    : codeLen === 2 ? ledger[start] * 10 + ledger[start + 1]
    : ledger[start] * 100 + ledger[start + 1] * 10 + ledger[start + 2];

  // Step 5: drop one trunk zero where the table gives one.
  let natStart = start + codeLen;
  let skip = -1;
  if ((info & 4096) !== 0 && natStart < n && ledger[natStart] === 0) {
    skip = natStart;
    natStart++;
  }
  // Step 6: an allowed length, and the first national digit.
  const natLen = n - natStart;
  if (natLen > 11 || (info & (1 << natLen)) === 0 ||
      (ledger[natStart] === 0 && code !== 39) ||
      (code === 1 && ledger[natStart] < 2)) {
    writeInvalid(); pos = end + 1; continue;
  }
  writeNumber(start, n, skip, false);
  pos = end + 1;
}

mkdirSync(outDir, { recursive: true });
writeFileSync(outDir + "/" + name.replace(/\.in$/, ".out"), out.subarray(0, op));
