/**
 * ESP32-S3 firmware binary & partition table inspector tailored for mknblch/cpa
 * on M5Stack Cardputer ADV (ESP32-S3FN8, 8 MB flash).
 */

export const ESP32S3_CHIP_ID = 9;
export const FLASH_SIZE_BYTES = 8 * 1024 * 1024; // 0x800000 (8 MiB)
export const PARTITION_TABLE_OFFSET = 0x8000;
export const CPA_APP_OFFSET = 0x10000;
export const CPA_APP_SLOT_SIZE = 0x6f0000; // matches partitions.csv factory size
export const CPA_STORAGE_OFFSET = 0x700000; // matches partitions.csv FAT storage start

const ESP_IMAGE_MAGIC = 0xe9;
const ESP_APP_DESC_MAGIC = 0xabcd5432;
const PARTITION_MAGIC_0 = 0xaa;
const PARTITION_MAGIC_1 = 0x50;
const PARTITION_MD5_0 = 0xeb;
const PARTITION_MD5_1 = 0xeb;

const SPI_MODE_MAP = {
  0: "QIO",
  1: "QOUT",
  2: "DIO",
  3: "DOUT",
  4: "FAST_READ",
  5: "SLOW_READ",
};

const SPI_SPEED_MAP = {
  0: "40MHz",
  1: "26MHz",
  2: "20MHz",
  15: "80MHz",
};

const SPI_SIZE_MAP = {
  0: "1MB",
  1: "2MB",
  2: "4MB",
  3: "8MB",
  4: "16MB",
  5: "32MB",
  6: "64MB",
  7: "128MB",
};

const CHIP_ID_MAP = {
  0: "ESP32",
  2: "ESP32-S2",
  5: "ESP32-C3",
  9: "ESP32-S3",
  12: "ESP32-C2",
  13: "ESP32-C6",
  16: "ESP32-H2",
  18: "ESP32-P4",
};

const APP_SUBTYPES = {
  0x00: "factory",
  0x20: "test",
};

const DATA_SUBTYPES = {
  0x00: "ota",
  0x01: "phy",
  0x02: "nvs",
  0x03: "coredump",
  0x04: "nvs_keys",
  0x05: "efuse",
  0x81: "fat",
  0x82: "spiffs",
  0x83: "littlefs",
};

export function formatHex(value) {
  return "0x" + Number(value >>> 0).toString(16);
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function readCString(bytes, start, maxLen) {
  let end = start;
  const limit = Math.min(start + maxLen, bytes.length);
  while (end < limit && bytes[end] !== 0) {
    end++;
  }
  let out = "";
  for (let i = start; i < end; i++) {
    const ch = bytes[i];
    if (ch >= 0x20 && ch <= 0x7e) {
      out += String.fromCharCode(ch);
    }
  }
  return out.trim();
}

function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

/**
 * Parse an ESP-IDF image header (`esp_image_header_t`) at `offset`.
 * @param {Uint8Array} bytes
 * @param {number} offset
 */
export function parseEspImageHeader(bytes, offset = 0) {
  if (!(bytes instanceof Uint8Array) || offset < 0 || offset + 24 > bytes.length) {
    return null;
  }
  if (bytes[offset] !== ESP_IMAGE_MAGIC) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const segmentCount = bytes[offset + 1];
  const spiModeCode = bytes[offset + 2];
  const speedSize = bytes[offset + 3];
  const spiSpeedCode = speedSize & 0x0f;
  const spiSizeCode = (speedSize >> 4) & 0x0f;
  const entryPoint = view.getUint32(offset + 4, true);
  const chipId = view.getUint16(offset + 12, true);
  const minChipRev = view.getUint16(offset + 14, true);

  return {
    offset,
    segmentCount,
    spiMode: SPI_MODE_MAP[spiModeCode] ?? `0x${spiModeCode.toString(16)}`,
    spiSpeed: SPI_SPEED_MAP[spiSpeedCode] ?? `0x${spiSpeedCode.toString(16)}`,
    spiSize: SPI_SIZE_MAP[spiSizeCode] ?? `0x${spiSizeCode.toString(16)}`,
    entryPoint,
    chipId,
    chipName: CHIP_ID_MAP[chipId] ?? `ChipID(${chipId})`,
    minChipRev,
    isEsp32S3: chipId === ESP32S3_CHIP_ID,
  };
}

/**
 * Parse `esp_app_desc_t` located right after the image header + first segment
 * header (offset + 0x20).
 * @param {Uint8Array} bytes
 * @param {number} imageOffset
 */
export function parseAppDesc(bytes, imageOffset = 0) {
  const base = imageOffset + 0x20;
  if (!(bytes instanceof Uint8Array) || base < 0 || base + 176 > bytes.length) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(base, true);
  if (magic !== ESP_APP_DESC_MAGIC) {
    return null;
  }

  return {
    secureVersion: view.getUint32(base + 4, true),
    version: readCString(bytes, base + 16, 32),
    projectName: readCString(bytes, base + 48, 32),
    compileTime: readCString(bytes, base + 80, 16),
    compileDate: readCString(bytes, base + 96, 16),
    idfVersion: readCString(bytes, base + 112, 32),
    elfSha256: bytesToHex(bytes.subarray(base + 144, base + 176)),
  };
}

function decodePartitionSubtype(typeCode, subtypeCode) {
  if (typeCode === 0x00) {
    if (subtypeCode >= 0x10 && subtypeCode <= 0x1f) {
      return `ota_${subtypeCode - 0x10}`;
    }
    return APP_SUBTYPES[subtypeCode] ?? `0x${subtypeCode.toString(16)}`;
  }
  if (typeCode === 0x01) {
    return DATA_SUBTYPES[subtypeCode] ?? `0x${subtypeCode.toString(16)}`;
  }
  return `0x${subtypeCode.toString(16)}`;
}

/**
 * Parse an ESP-IDF binary partition table at `tableOffset` (default 0x8000).
 * @param {Uint8Array} bytes
 * @param {number} tableOffset
 */
export function parsePartitionTable(bytes, tableOffset = PARTITION_TABLE_OFFSET) {
  if (!(bytes instanceof Uint8Array) || tableOffset < 0 || tableOffset + 32 > bytes.length) {
    return [];
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = [];
  const maxEntries = 95;

  for (let i = 0; i < maxEntries; i++) {
    const pos = tableOffset + i * 32;
    if (pos + 32 > bytes.length) break;

    const m0 = bytes[pos];
    const m1 = bytes[pos + 1];
    if (m0 === PARTITION_MD5_0 && m1 === PARTITION_MD5_1) {
      break;
    }
    if (m0 !== PARTITION_MAGIC_0 || m1 !== PARTITION_MAGIC_1) {
      break;
    }

    const typeCode = bytes[pos + 2];
    const subtypeCode = bytes[pos + 3];
    const type =
      typeCode === 0x00 ? "app" : typeCode === 0x01 ? "data" : `0x${typeCode.toString(16)}`;
    const subtype = decodePartitionSubtype(typeCode, subtypeCode);
    const offset = view.getUint32(pos + 4, true);
    const size = view.getUint32(pos + 8, true);
    const name = readCString(bytes, pos + 12, 16);
    const flags = view.getUint32(pos + 28, true);

    entries.push({ type, subtype, offset, size, name, flags });
  }

  return entries;
}

/**
 * Inspect a firmware `.bin` image and classify it as app-only (`0x10000`),
 * merged flash image (`0x0`), or unknown.
 * @param {Uint8Array} bytes
 * @param {string} fileName
 */
export function inspectBinary(bytes, fileName = "") {
  const size = bytes instanceof Uint8Array ? bytes.byteLength : 0;
  const header = parseEspImageHeader(bytes, 0);
  const rootAppDesc = header ? parseAppDesc(bytes, 0) : null;
  const partitions = parsePartitionTable(bytes, PARTITION_TABLE_OFFSET);

  const warnings = [];
  const notes = [];

  let kind = "unknown";
  let recommendedOffset = CPA_APP_OFFSET;
  let preservesStorage = true;
  let appDesc = rootAppDesc;
  let appHeader = header;

  if (header && rootAppDesc) {
    kind = "app";
    recommendedOffset = CPA_APP_OFFSET;
    preservesStorage = true;
    notes.push("App-only image detected; flashes to 0x10000 and preserves NVS & /storage.");
    if (size > CPA_APP_SLOT_SIZE) {
      warnings.push(
        `App image size (${formatBytes(size)}) exceeds cpa factory slot (${formatBytes(CPA_APP_SLOT_SIZE)}).`,
      );
    }
  } else if (header && partitions.length > 0) {
    kind = "merged";
    recommendedOffset = 0x0;
    const appPart =
      partitions.find((p) => p.type === "app" && (p.subtype === "factory" || p.subtype === "ota_0")) ??
      partitions.find((p) => p.type === "app");

    if (appPart) {
      const embeddedHeader = parseEspImageHeader(bytes, appPart.offset);
      const embeddedDesc = parseAppDesc(bytes, appPart.offset);
      if (embeddedHeader) appHeader = embeddedHeader;
      if (embeddedDesc) appDesc = embeddedDesc;
    }

    const storagePart = partitions.find((p) => p.name === "storage" || p.subtype === "fat");
    const writesIntoStorage = storagePart ? size > storagePart.offset : size > CPA_STORAGE_OFFSET;
    preservesStorage = !writesIntoStorage;

    if (writesIntoStorage) {
      warnings.push(
        "Merged image extends into the /storage FAT region; flashing it may overwrite saved files.",
      );
    } else {
      notes.push(
        "Merged bootloader + partition table + app image; flashes at 0x0 and stops before /storage (0x700000).",
      );
    }

    if (size > FLASH_SIZE_BYTES) {
      warnings.push(
        `Merged image (${formatBytes(size)}) exceeds 8 MiB Cardputer ADV flash capacity.`,
      );
    }
  } else {
    warnings.push(
      "Unrecognized ESP32-S3 header or partition table. Verify the flash offset manually before flashing.",
    );
  }

  const chipHeader = appHeader ?? header;
  const chipId = chipHeader ? chipHeader.chipId : null;
  const chipName = chipHeader ? chipHeader.chipName : "Unknown";
  const isEsp32S3 = chipHeader ? chipHeader.isEsp32S3 : false;

  if (chipHeader && !isEsp32S3) {
    warnings.push(
      `Image targets ${chipName} (chip ID ${chipId}), not ESP32-S3 (Cardputer ADV).`,
    );
  }

  return {
    fileName,
    size,
    kind,
    recommendedOffset,
    preservesStorage,
    header: chipHeader,
    bootloaderHeader: header,
    appDesc,
    partitions,
    chipId,
    chipName,
    isEsp32S3,
    warnings,
    notes,
  };
}

// Pure-JS SHA-256 fallback when crypto.subtle is unavailable (e.g. non-HTTPS HTTP LAN preview).
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Fallback(data) {
  const len = data.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  return Array.from(h, (v) => v.toString(16).padStart(8, "0")).join("");
}

/** Compute lowercase SHA-256 hex digest of a Uint8Array. */
export async function sha256Hex(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (globalThis.crypto?.subtle) {
    const copy = data.slice();
    const digest = await globalThis.crypto.subtle.digest("SHA-256", copy);
    return bytesToHex(new Uint8Array(digest));
  }
  return sha256Fallback(data);
}
