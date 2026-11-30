/**
 * A minimal, dependency-free .xlsx writer and reader for the case ledger (docs/design/case-ledger-spec.md §5).
 * The repository has no spreadsheet library (no xlsx / exceljs / openpyxl, checked 2026-11-30), so this covers only
 * what the ledger needs: plain cell values (text, number, boolean), a bold frozen header, column widths, list
 * drop-downs (data validation) and hidden sheets. Node's zlib does the deflate; the ZIP container is written by hand.
 *
 * Reading accepts what Excel (Windows / Mac), LibreOffice and Google Sheets save: shared or inline strings (furigana
 * <rPh> runs dropped), numbers, booleans, formula string results. No formulas are evaluated; no styles are read.
 * Guards: no zip64, no encryption, at most 500 entries and 30 MB uncompressed (XLSX_*).
 */
import { posix } from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";

export type Cell = string | number | boolean | null;
export type SheetIn = {
  name: string;
  rows: Cell[][];
  widths?: number[];
  /** 0-based column, rows are 1-based sheet rows (inclusive). */
  validations?: Array<{ col: number; fromRow: number; toRow: number; list: string[] }>;
  freezeHeader?: boolean;
  hidden?: boolean;
  /** Columns formatted as text (Excel's "@"), so a typed 2026-12-03 or 0012 stays as typed. */
  textColumns?: number[];
};
export type SheetOut = { name: string; hidden: boolean; rows: Cell[][] };

// ---------- ZIP ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Deterministic ZIP (fixed 1980-01-01 timestamps): the same input gives the same bytes. */
export function zip(files: Array<{ name: string; data: Buffer }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const comp = deflateRawSync(f.data, { level: 9 });
    const crc = crc32(f.data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0x21, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(f.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x21, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(f.data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const MAX_ENTRIES = 500;
const MAX_TOTAL = 30 * 1024 * 1024;

export function unzip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("XLSX_NOT_ZIP");
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new Error("XLSX_ZIP64_UNSUPPORTED");
  if (count > MAX_ENTRIES) throw new Error("XLSX_TOO_MANY_ENTRIES");
  const out = new Map<string, Buffer>();
  let p = cdOffset;
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error("XLSX_BAD_CENTRAL_DIRECTORY");
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString("utf8");
    p += 46 + nlen + elen + clen;
    if (flags & 1) throw new Error("XLSX_ENCRYPTED");
    total += usize;
    if (total > MAX_TOTAL) throw new Error("XLSX_TOO_LARGE");
    if (name.endsWith("/")) continue;
    if (lho + 30 > buf.length || buf.readUInt32LE(lho) !== 0x04034b50) throw new Error("XLSX_BAD_LOCAL_HEADER");
    const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
    const raw = buf.subarray(start, start + csize);
    let data: Buffer;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw, { maxOutputLength: usize + 1 });
    else throw new Error("XLSX_UNSUPPORTED_COMPRESSION");
    if (data.length !== usize) throw new Error("XLSX_SIZE_MISMATCH");
    out.set(name, data);
  }
  return out;
}

// ---------- XML helpers ----------

export function xmlEscape(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
export function xmlUnescape(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}
function attrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([A-Za-z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) out[m[1]] = xmlUnescape(m[3] ?? m[4] ?? "");
  return out;
}
/** Text of a <si> / <is>: all <t> runs, furigana (<rPh>) dropped. */
function runText(inner: string): string {
  const noPh = inner.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  for (const m of noPh.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) out += xmlUnescape(m[1] ?? "");
  return out;
}

export function colName(i: number): string {
  let s = "";
  let n = i + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// ---------- write ----------

const SHEET_NAME_BAD = /[[\]:*?/\\]/;

function sheetXml(s: SheetIn): string {
  const parts: string[] = [];
  parts.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">');
  if (s.freezeHeader) parts.push('<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>');
  const ncols = Math.max(s.widths?.length ?? 0, ...(s.textColumns ?? []).map((c) => c + 1));
  if (ncols > 0) {
    const text = new Set(s.textColumns ?? []);
    const cols: string[] = [];
    for (let i = 0; i < ncols; i++) {
      const w = s.widths?.[i];
      if (w === undefined && !text.has(i)) continue;
      cols.push(`<col min="${i + 1}" max="${i + 1}"${w !== undefined ? ` width="${w}" customWidth="1"` : ""}${text.has(i) ? ' style="2"' : ""}/>`);
    }
    parts.push(`<cols>${cols.join("")}</cols>`);
  }
  parts.push("<sheetData>");
  s.rows.forEach((row, ri) => {
    const r = ri + 1;
    const cells: string[] = [];
    row.forEach((v, ci) => {
      if (v === null || v === undefined || v === "") return;
      const ref = `${colName(ci)}${r}`;
      const style = s.freezeHeader && r === 1 ? ' s="1"' : "";
      if (typeof v === "number") {
        if (!Number.isFinite(v)) throw new Error("XLSX_NON_FINITE_NUMBER");
        cells.push(`<c r="${ref}"${style}><v>${v}</v></c>`);
      } else if (typeof v === "boolean") {
        cells.push(`<c r="${ref}"${style} t="b"><v>${v ? 1 : 0}</v></c>`);
      } else {
        // a literal "_x0041_" in the text must survive the reader's _xHHHH_ decoding: escape its underscore (_x005F_)
        const text = xmlEscape(String(v).replace(/_(x[0-9A-Fa-f]{4}_)/g, "_x005F_$1"));
        const sp = /^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : "";
        cells.push(`<c r="${ref}"${style || ' s="2"'} t="inlineStr"><is><t${sp}>${text}</t></is></c>`);
      }
    });
    parts.push(`<row r="${r}">${cells.join("")}</row>`);
  });
  parts.push("</sheetData>");
  const vals = (s.validations ?? []).filter((v) => v.list.join(",").length <= 250);
  if (vals.length) {
    parts.push(`<dataValidations count="${vals.length}">`);
    for (const v of vals) {
      for (const item of v.list) if (/[,"]/.test(item)) throw new Error("XLSX_VALIDATION_ITEM");
      const ref = `${colName(v.col)}${v.fromRow}:${colName(v.col)}${v.toRow}`;
      parts.push(`<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${ref}"><formula1>"${xmlEscape(v.list.join(","))}"</formula1></dataValidation>`);
    }
    parts.push("</dataValidations>");
  }
  parts.push("</worksheet>");
  return parts.join("");
}

const STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="2"><font><sz val="11"/><name val="Yu Gothic"/><family val="2"/><charset val="128"/></font><font><b/><sz val="11"/><name val="Yu Gothic"/><family val="2"/><charset val="128"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF4"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"><alignment wrapText="1" vertical="center"/></xf>' +
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

export function writeXlsx(sheets: SheetIn[]): Buffer {
  const names = new Set<string>();
  for (const s of sheets) {
    if (!s.name || s.name.length > 31 || SHEET_NAME_BAD.test(s.name) || names.has(s.name)) throw new Error(`XLSX_SHEET_NAME ${s.name}`);
    names.add(s.name);
  }
  if (sheets.every((s) => s.hidden)) throw new Error("XLSX_ALL_SHEETS_HIDDEN");
  const files: Array<{ name: string; data: Buffer }> = [];
  const b = (s: string) => Buffer.from(s, "utf8");
  files.push({
    name: "[Content_Types].xml",
    data: b(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") +
        "</Types>",
    ),
  });
  files.push({
    name: "_rels/.rels",
    data: b('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
  });
  const firstVisible = sheets.findIndex((s) => !s.hidden);
  files.push({
    name: "xl/workbook.xml",
    data: b(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="${firstVisible}"/></bookViews><sheets>` +
        sheets.map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`).join("") +
        "</sheets></workbook>",
    ),
  });
  files.push({
    name: "xl/_rels/workbook.xml.rels",
    data: b(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
        `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ),
  });
  files.push({ name: "xl/styles.xml", data: b(STYLES) });
  sheets.forEach((s, i) => files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: b(sheetXml(s)) }));
  return zip(files);
}

// ---------- read ----------

function parseSheet(xml: string, shared: string[]): Cell[][] {
  const data = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] ?? "";
  const rows: Cell[][] = [];
  let nextRow = 0;
  for (const rm of data.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const ra = attrs(rm[1]);
    const ri = ra.r ? parseInt(ra.r, 10) - 1 : nextRow;
    nextRow = ri + 1;
    const row: Cell[] = [];
    let nextCol = 0;
    for (const cm of (rm[2] ?? "").matchAll(/<c\b([^>]*?)(\/>|>([\s\S]*?)<\/c>)/g)) {
      const ca = attrs(cm[1]);
      const ci = ca.r ? colIndex(ca.r.replace(/\d+$/, "")) : nextCol;
      nextCol = ci + 1;
      const inner = cm[3] ?? "";
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let val: Cell = null;
      switch (ca.t) {
        case "s":
          val = v === undefined ? null : (shared[parseInt(v, 10)] ?? null);
          break;
        case "inlineStr": {
          const is = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner)?.[1];
          val = is === undefined ? null : runText(is);
          break;
        }
        case "b":
          val = v === undefined ? null : v.trim() === "1";
          break;
        case "str":
        case "d":
          val = v === undefined ? null : xmlUnescape(v);
          break;
        case "e":
          val = v === undefined ? "#ERROR" : xmlUnescape(v);
          break;
        default:
          val = v === undefined ? null : Number(v);
          if (typeof val === "number" && !Number.isFinite(val)) val = xmlUnescape(v ?? "");
      }
      row[ci] = val;
    }
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null;
    rows[ri] = row;
  }
  for (let i = 0; i < rows.length; i++) if (rows[i] === undefined) rows[i] = [];
  return rows;
}

export function readXlsx(buf: Buffer): SheetOut[] {
  const files = unzip(buf);
  const text = (n: string) => files.get(n)?.toString("utf8");
  const wb = text("xl/workbook.xml");
  if (!wb) throw new Error("XLSX_NO_WORKBOOK");
  // the 1904 date system (old Mac Excel) would shift every date by 4 years: refused rather than guessed
  if (/<workbookPr\b[^>]*\bdate1904\s*=\s*["'](1|true)["']/.test(wb)) throw new Error("XLSX_DATE1904_UNSUPPORTED");
  const relsXml = text("xl/_rels/workbook.xml.rels") ?? "";
  const rels = new Map<string, string>();
  for (const m of relsXml.matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
    const a = attrs(m[1]);
    if (!a.Id || !a.Target) continue;
    const target = posix.normalize(a.Target.startsWith("/") ? a.Target.slice(1) : `xl/${a.Target}`);
    if (target.startsWith("..") || target.startsWith("/")) throw new Error("XLSX_BAD_RELATIONSHIP");
    rels.set(a.Id, target);
  }
  const shared: string[] = [];
  const sst = text("xl/sharedStrings.xml");
  // <si/> (an empty string) is self-closing and must keep its index
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) shared.push(m[1] === undefined ? "" : runText(m[1]));
  const out: SheetOut[] = [];
  for (const m of wb.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
    const a = attrs(m[1]);
    const rid = a["r:id"] ?? Object.entries(a).find(([k]) => k.endsWith(":id"))?.[1];
    const path = rid ? rels.get(rid) : undefined;
    const xml = path ? text(path) : undefined;
    if (!xml) throw new Error(`XLSX_SHEET_MISSING ${a.name}`);
    out.push({ name: a.name, hidden: a.state === "hidden" || a.state === "veryHidden", rows: parseSheet(xml, shared) });
  }
  return out;
}
