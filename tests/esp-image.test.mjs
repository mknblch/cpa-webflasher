import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CPA_APP_OFFSET,
  CPA_APP_SLOT_SIZE,
  ESP32S3_CHIP_ID,
  PARTITION_TABLE_OFFSET,
  formatBytes,
  formatHex,
  inspectBinary,
  parseAppDesc,
  parseEspImageHeader,
  parsePartitionTable,
  sha256Hex,
} from "../js/esp-image.js";

function writeAscii(buf, offset, str, maxLen) {
  const bytes = new TextEncoder().encode(str);
  buf.set(bytes.subarray(0, maxLen), offset);
}

function buildAppImage({
  chipId = ESP32S3_CHIP_ID,
  spiMode = 2,
  spiSpeedNibble = 15,
  spiSizeNibble = 3,
  version = "0.1.0-cpa",
  projectName = "cardputer",
  compileTime = "14:20:00",
  compileDate = "Dec 17 2026",
  idfVersion = "v5.3.3",
  totalLength = 4096,
} = {}) {
  const buf = new Uint8Array(totalLength);
  const view = new DataView(buf.buffer);

  // esp_image_header_t (24 bytes)
  buf[0] = 0xe9;
  buf[1] = 2;
  buf[2] = spiMode;
  buf[3] = (spiSizeNibble << 4) | (spiSpeedNibble & 0x0f);
  view.setUint32(4, 0x40378000, true);
  buf[8] = 0xee; // wp_pin
  view.setUint16(12, chipId, true);
  view.setUint16(14, 0, true);

  // esp_app_desc_t at offset 0x20
  const desc = 0x20;
  view.setUint32(desc, 0xabcd5432, true);
  view.setUint32(desc + 4, 1, true);
  writeAscii(buf, desc + 16, version, 32);
  writeAscii(buf, desc + 48, projectName, 32);
  writeAscii(buf, desc + 80, compileTime, 16);
  writeAscii(buf, desc + 96, compileDate, 16);
  writeAscii(buf, desc + 112, idfVersion, 32);
  for (let i = 0; i < 32; i++) {
    buf[desc + 144 + i] = (i * 7 + 3) & 0xff;
  }

  return buf;
}

function writePartitionEntry(buf, pos, { type, subtype, offset, size, name, flags = 0 }) {
  const view = new DataView(buf.buffer);
  buf[pos] = 0xaa;
  buf[pos + 1] = 0x50;
  buf[pos + 2] = type;
  buf[pos + 3] = subtype;
  view.setUint32(pos + 4, offset, true);
  view.setUint32(pos + 8, size, true);
  writeAscii(buf, pos + 12, name, 16);
  view.setUint32(pos + 28, flags, true);
}

function buildMergedImage({
  appChipId = ESP32S3_CHIP_ID,
  totalLength = 0x10000 + 2048,
} = {}) {
  const buf = new Uint8Array(totalLength);
  const view = new DataView(buf.buffer);

  // Bootloader header at 0x0 (no esp_app_desc_t at 0x20)
  buf[0] = 0xe9;
  buf[1] = 3;
  buf[2] = 2; // DIO
  buf[3] = (3 << 4) | 15; // 8MB, 80MHz
  view.setUint16(12, ESP32S3_CHIP_ID, true);

  // Partition table matching partitions.csv at 0x8000
  const pt = PARTITION_TABLE_OFFSET;
  writePartitionEntry(buf, pt + 0, { type: 0x01, subtype: 0x02, offset: 0x9000, size: 0x6000, name: "nvs" });
  writePartitionEntry(buf, pt + 32, { type: 0x01, subtype: 0x01, offset: 0xf000, size: 0x1000, name: "phy_init" });
  writePartitionEntry(buf, pt + 64, { type: 0x00, subtype: 0x00, offset: 0x10000, size: 0x6f0000, name: "factory" });
  writePartitionEntry(buf, pt + 96, { type: 0x01, subtype: 0x81, offset: 0x700000, size: 0x100000, name: "storage" });
  // MD5 marker at end
  buf[pt + 128] = 0xeb;
  buf[pt + 129] = 0xeb;

  // Embedded app image at 0x10000
  const app = buildAppImage({ chipId: appChipId, totalLength: totalLength - 0x10000 });
  buf.set(app, 0x10000);
  return buf;
}

describe("esp-image parser & inspector", () => {
  it("parses ESP32-S3 app-only image metadata and preserves /storage", () => {
    const bin = buildAppImage();
    const header = parseEspImageHeader(bin, 0);
    assert.ok(header);
    assert.equal(header.chipId, ESP32S3_CHIP_ID);
    assert.equal(header.chipName, "ESP32-S3");
    assert.equal(header.spiMode, "DIO");
    assert.equal(header.spiSpeed, "80MHz");
    assert.equal(header.spiSize, "8MB");
    assert.equal(header.isEsp32S3, true);

    const desc = parseAppDesc(bin, 0);
    assert.ok(desc);
    assert.equal(desc.projectName, "cardputer");
    assert.equal(desc.version, "0.1.0-cpa");
    assert.equal(desc.idfVersion, "v5.3.3");

    const info = inspectBinary(bin, "cpa-cardputer-adv-app.bin");
    assert.equal(info.kind, "app");
    assert.equal(info.recommendedOffset, CPA_APP_OFFSET);
    assert.equal(info.preservesStorage, true);
    assert.equal(info.isEsp32S3, true);
    assert.equal(info.warnings.length, 0);
  });

  it("parses merged image with partitions.csv layout and embedded app_desc", () => {
    const merged = buildMergedImage();
    const partitions = parsePartitionTable(merged, PARTITION_TABLE_OFFSET);
    assert.equal(partitions.length, 4);
    assert.deepEqual(
      partitions.map((p) => [p.name, p.type, p.subtype, p.offset, p.size]),
      [
        ["nvs", "data", "nvs", 0x9000, 0x6000],
        ["phy_init", "data", "phy", 0xf000, 0x1000],
        ["factory", "app", "factory", 0x10000, 0x6f0000],
        ["storage", "data", "fat", 0x700000, 0x100000],
      ],
    );

    const info = inspectBinary(merged, "cpa-cardputer-adv-merged.bin");
    assert.equal(info.kind, "merged");
    assert.equal(info.recommendedOffset, 0x0);
    assert.equal(info.preservesStorage, true);
    assert.equal(info.isEsp32S3, true);
    assert.equal(info.appDesc?.projectName, "cardputer");
    assert.equal(info.warnings.length, 0);
  });

  it("warns on wrong chip ID and oversized app image", () => {
    const wrongChip = buildAppImage({ chipId: 0 });
    const wrongInfo = inspectBinary(wrongChip, "esp32-other.bin");
    assert.equal(wrongInfo.isEsp32S3, false);
    assert.equal(wrongInfo.chipName, "ESP32");
    assert.ok(wrongInfo.warnings.some((w) => w.includes("not ESP32-S3")));

    const oversized = buildAppImage({ totalLength: CPA_APP_SLOT_SIZE + 16 });
    const overInfo = inspectBinary(oversized, "too-big.bin");
    assert.ok(overInfo.warnings.some((w) => w.includes("exceeds cpa factory slot")));
  });

  it("classifies unknown binary cleanly", () => {
    const garbage = new Uint8Array([1, 2, 3, 4, 5]);
    const info = inspectBinary(garbage, "random.bin");
    assert.equal(info.kind, "unknown");
    assert.equal(info.recommendedOffset, CPA_APP_OFFSET);
    assert.ok(info.warnings.length > 0);
  });

  it("formats hex, byte sizes, and SHA-256 digests", async () => {
    assert.equal(formatHex(0x10000), "0x10000");
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(2048), "2.0 KiB");
    assert.equal(formatBytes(1048576), "1.00 MiB");
    const hash = await sha256Hex(new TextEncoder().encode("abc"));
    assert.equal(
      hash,
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
