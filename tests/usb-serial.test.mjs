import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ESPRESSIF_VID,
  UsbSerialPort,
  cdcLineCoding,
  ch34xBaudDivisor,
  ch34xModemControl,
  cp210xModemControl,
  detectEnvironment,
  findUsbSerialDriver,
  ftdiStripStatus,
  selectTransportMode,
  wrapUsbDevice,
} from "../js/usb-serial.js";

function createMockCdcDevice({
  vendorId = ESPRESSIF_VID,
  productId = 0x1001,
  inChunks = [],
} = {}) {
  const controlOuts = [];
  const transferOuts = [];
  let opened = false;
  let configuration = null;
  let readQueue = [...inChunks];
  let pendingReadResolve = null;

  const fullConfig = {
    configurationValue: 1,
    interfaces: [
      {
        interfaceNumber: 0,
        alternates: [{ interfaceClass: 0x02, endpoints: [] }],
      },
      {
        interfaceNumber: 1,
        alternates: [
          {
            interfaceClass: 0x0a,
            endpoints: [
              { endpointNumber: 1, direction: "in", type: "bulk", packetSize: 64 },
              { endpointNumber: 2, direction: "out", type: "bulk", packetSize: 64 },
            ],
          },
        ],
      },
    ],
  };

  const device = {
    vendorId,
    productId,
    deviceClass: 0xef,
    productName: "USB JTAG/serial debug unit",
    get opened() {
      return opened;
    },
    get configuration() {
      return configuration;
    },
    configurations: [fullConfig],
    controlOuts,
    transferOuts,
    async open() {
      opened = true;
    },
    async selectConfiguration(num) {
      assert.equal(num, 1);
      configuration = fullConfig;
    },
    async claimInterface() {},
    async releaseInterface() {},
    async close() {
      opened = false;
      if (pendingReadResolve) {
        const resolve = pendingReadResolve;
        pendingReadResolve = null;
        resolve({ status: "ok", data: new DataView(new ArrayBuffer(0)) });
      }
    },
    async controlTransferOut(setup, data) {
      controlOuts.push({
        ...setup,
        data: data ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : null,
      });
      return { status: "ok" };
    },
    async transferOut(endpointNumber, data) {
      const copy = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
      transferOuts.push({ endpointNumber, bytes: copy });
      return { status: "ok", bytesWritten: copy.byteLength };
    },
    async transferIn(endpointNumber, length) {
      assert.equal(endpointNumber, 1);
      assert.ok(length <= 4096, `transferIn length ${length} exceeded 4096`);
      assert.equal(length % 64, 0);
      if (readQueue.length > 0) {
        const next = readQueue.shift();
        return {
          status: "ok",
          data: new DataView(next.buffer, next.byteOffset, next.byteLength),
        };
      }
      return new Promise((resolve) => {
        pendingReadResolve = resolve;
      });
    },
    pushInChunk(bytes) {
      if (pendingReadResolve) {
        const resolve = pendingReadResolve;
        pendingReadResolve = null;
        resolve({
          status: "ok",
          data: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        });
      } else {
        readQueue.push(bytes);
      }
    },
  };

  return device;
}

describe("environment and transport selection", () => {
  it("chooses WebUSB on Android Chrome even when navigator.serial is present", () => {
    const androidNav = {
      userAgent:
        "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Mobile Safari/537.36",
      platform: "Linux armv81",
      maxTouchPoints: 5,
      serial: { requestPort: async () => {} },
      usb: { requestDevice: async () => {} },
    };
    const env = detectEnvironment(androidNav, { isSecureContext: true });
    assert.equal(env.isAndroid, true);
    assert.equal(env.hasWebSerial, true);
    assert.equal(env.hasWebUsb, true);
    assert.equal(selectTransportMode("auto", androidNav, { isSecureContext: true }), "webusb");
    assert.equal(selectTransportMode("webserial", androidNav, { isSecureContext: true }), "webserial");
  });

  it("chooses Web Serial on desktop Chrome and unsupported on iOS/Firefox/insecure", () => {
    const desktopNav = {
      userAgent:
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36",
      platform: "Linux x86_64",
      maxTouchPoints: 0,
      serial: { requestPort: async () => {} },
      usb: { requestDevice: async () => {} },
    };
    assert.equal(selectTransportMode("auto", desktopNav, { isSecureContext: true }), "webserial");
    assert.equal(selectTransportMode("webusb", desktopNav, { isSecureContext: true }), "webusb");
    assert.equal(selectTransportMode("auto", desktopNav, { isSecureContext: false }), "unsupported");

    const iosNav = {
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
      platform: "iPhone",
      maxTouchPoints: 5,
    };
    assert.equal(selectTransportMode("auto", iosNav, { isSecureContext: true }), "unsupported");

    const firefoxNav = {
      userAgent: "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
      platform: "Linux armv81",
      maxTouchPoints: 5,
    };
    assert.equal(selectTransportMode("auto", firefoxNav, { isSecureContext: true }), "unsupported");
  });
});

describe("WebUSB drivers and UsbSerialPort", () => {
  it("matches CDC-ACM, CP210x, CH340, and FTDI filters correctly", () => {
    const espS3 = createMockCdcDevice();
    assert.equal(findUsbSerialDriver(espS3)?.name, "CDC-ACM");

    const cp2102 = { vendorId: 0x10c4, productId: 0xea60, configurations: [] };
    assert.equal(findUsbSerialDriver(cp2102)?.name, "CP210x");

    const ch340 = { vendorId: 0x1a86, productId: 0x7523, configurations: [] };
    assert.equal(findUsbSerialDriver(ch340)?.name, "CH340/CH341");

    const ftdi = { vendorId: 0x0403, productId: 0x6001, configurations: [] };
    assert.equal(findUsbSerialDriver(ftdi)?.name, "FTDI");
  });

  it("opens ESP32-S3 CDC-ACM, preserves DTR/RTS across separate setSignals calls, and sets baud in place", async () => {
    const device = createMockCdcDevice({
      inChunks: [new Uint8Array(0), new Uint8Array([0xc0, 0x01, 0x08, 0xc0])],
    });
    const { port, driverName } = wrapUsbDevice(device);
    assert.equal(driverName, "CDC-ACM");
    assert.deepEqual(port.getInfo(), { usbVendorId: ESPRESSIF_VID, usbProductId: 0x1001 });

    await port.open({ baudRate: 115200, bufferSize: 65536 });
    // Expect initial SET_LINE_CODING (0x20) + SET_CONTROL_LINE_STATE (0x22, 0)
    assert.equal(device.controlOuts[0].request, 0x20);
    assert.deepEqual(device.controlOuts[0].data, cdcLineCoding({ baudRate: 115200, dataBits: 8, stopBits: 1, parity: "none" }));
    assert.equal(device.controlOuts[1].request, 0x22);
    assert.equal(device.controlOuts[1].value, 0);

    // Partial signal updates must keep the other line intact
    await port.setSignals({ dataTerminalReady: true });
    assert.equal(device.controlOuts.at(-1).value, 1); // DTR=1, RTS=0

    await port.setSignals({ requestToSend: true });
    assert.equal(device.controlOuts.at(-1).value, 3); // DTR=1, RTS=1

    await port.setSignals({ dataTerminalReady: false });
    assert.equal(device.controlOuts.at(-1).value, 2); // DTR=0, RTS=1

    // In-place baud change
    await port.setBaudRate(460800);
    assert.equal(device.controlOuts.at(-1).request, 0x20);
    const baudView = new DataView(device.controlOuts.at(-1).data.buffer);
    assert.equal(baudView.getUint32(0, true), 460800);

    // Read skips empty USB packet and returns SLIP frame
    const reader = port.readable.getReader();
    const { value, done } = await reader.read();
    assert.equal(done, false);
    assert.deepEqual(value, new Uint8Array([0xc0, 0x01, 0x08, 0xc0]));

    // Pending read survives cancel and is handed to next stream
    const nextReadPromise = reader.read();
    await reader.cancel();
    const reader2 = port.readable.getReader();
    const secondPromise = reader2.read();
    device.pushInChunk(new Uint8Array([0xaa, 0xbb]));
    const firstCancelled = await nextReadPromise;
    assert.equal(firstCancelled.done, true);
    const secondRes = await secondPromise;
    assert.deepEqual(secondRes.value, new Uint8Array([0xaa, 0xbb]));
    reader2.releaseLock();

    // Large write splits cleanly into <= 4096-byte USBFS chunks
    const writer = port.writable.getWriter();
    const bigPayload = new Uint8Array(9000);
    bigPayload.fill(0x55);
    await writer.write(bigPayload);
    writer.releaseLock();
    assert.deepEqual(
      device.transferOuts.map((t) => t.bytes.byteLength),
      [4096, 4096, 808],
    );

    await port.close();
    assert.equal(device.opened, false);
    assert.ok(port instanceof UsbSerialPort);
  });

  it("encodes bridge control words and strips FTDI status bytes", () => {
    assert.equal(cp210xModemControl(true, false), 0x0301);
    assert.equal(ch34xModemControl(true, true), 0xff9f);
    assert.ok(ch34xBaudDivisor(115200) > 0);
    const stripped = ftdiStripStatus(new Uint8Array([0x01, 0x60, 0x41, 0x42, 0x01, 0x60, 0x43]), 4);
    assert.deepEqual(stripped, new Uint8Array([0x41, 0x42, 0x43]));
  });
});
