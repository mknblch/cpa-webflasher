/**
 * WebUSB + Web Serial transport layer for Cardputer ADV (ESP32-S3FN8) and
 * common USB-UART bridges. Works on Android Chrome (via WebUSB OTG) and
 * desktop Chromium browsers (via Web Serial or WebUSB).
 */

export const ESPRESSIF_VID = 0x303a;
export const ESP_JTAG_PIDS = [0x1001, 0x1002, 0x1003, 0x0002, 0x0003];

const MAX_USB_TRANSFER_BYTES = 4096;
const DEFAULT_BUFFER_SIZE = 255;

const CDC_CLASS = 0x02;
const CDC_DATA_CLASS = 0x0a;
const VENDOR_CLASS = 0xff;

const CDC_SET_LINE_CODING = 0x20;
const CDC_SET_CONTROL_LINE_STATE = 0x22;
const CDC_SEND_BREAK = 0x23;

const CP210X_IFC_ENABLE = 0x00;
const CP210X_SET_LINE_CTL = 0x03;
const CP210X_SET_BREAK = 0x05;
const CP210X_SET_MHS = 0x07;
const CP210X_SET_BAUDRATE = 0x1e;
const CP210X_UART_ENABLE = 0x0001;
const CP210X_UART_DISABLE = 0x0000;
const CP210X_MHS_DTR = 0x0001;
const CP210X_MHS_RTS = 0x0002;
const CP210X_MHS_WRITE_DTR = 0x0100;
const CP210X_MHS_WRITE_RTS = 0x0200;

const CH34X_REQ_READ_VERSION = 0x5f;
const CH34X_REQ_WRITE_REG = 0x9a;
const CH34X_REQ_SERIAL_INIT = 0xa1;
const CH34X_REQ_MODEM_CTRL = 0xa4;
const CH34X_BIT_DTR = 1 << 5;
const CH34X_BIT_RTS = 1 << 6;
const CH34X_LCR_ENABLE_RX = 0x80;
const CH34X_LCR_ENABLE_TX = 0x40;
const CH34X_LCR_PAR_EVEN = 0x10;
const CH34X_LCR_ENABLE_PAR = 0x08;
const CH34X_LCR_STOP_BITS_2 = 0x04;
const CH34X_CLOCK_RATE = 48_000_000;
const CH34X_MIN_BPS = 46;
const CH34X_MAX_BPS = 3_000_000;

const FTDI_REQ_SET_MODEM_CTRL = 0x01;
const FTDI_REQ_SET_FLOW_CTRL = 0x02;
const FTDI_REQ_SET_BAUDRATE = 0x03;
const FTDI_REQ_SET_DATA = 0x04;
const FTDI_MODEM_DTR_HIGH = 0x0001;
const FTDI_MODEM_RTS_HIGH = 0x0002;
const FTDI_MODEM_DTR_MASK = 0x0100;
const FTDI_MODEM_RTS_MASK = 0x0200;
const FTDI_DATA_BREAK = 1 << 14;
const FTDI_STATUS_BYTES = 2;
const FTDI_DIV_FRAC = [0, 3, 2, 4, 1, 5, 6, 7];

/**
 * Inspect browser capabilities and mobile OS platform.
 * @param {Navigator | undefined} nav
 * @param {typeof globalThis} win
 */
export function detectEnvironment(nav = globalThis.navigator, win = globalThis) {
  const ua = nav?.userAgent ?? "";
  const platform = nav?.platform ?? "";
  const maxTouchPoints = nav?.maxTouchPoints ?? 0;

  const isAndroid = /Android/i.test(ua);
  const isIOS =
    /iPhone|iPad|iPod/i.test(ua) ||
    (platform === "MacIntel" && maxTouchPoints > 1);
  const isFirefox = /Firefox|FxiOS/i.test(ua);
  const hasWebSerial = Boolean(nav && "serial" in nav && nav.serial);
  const hasWebUsb = Boolean(nav && "usb" in nav && nav.usb);
  const isSecureContext = win?.isSecureContext !== false;

  return {
    userAgent: ua,
    isAndroid,
    isIOS,
    isFirefox,
    hasWebSerial,
    hasWebUsb,
    isSecureContext,
  };
}

/**
 * Pick the effective transport mode for the current browser.
 * Chrome on Android only exposes Bluetooth RFCOMM devices in navigator.serial,
 * never USB OTG serial devices, so Android MUST prefer WebUSB in auto mode.
 * @param {"auto" | "webusb" | "webserial"} preference
 * @param {Navigator | undefined} nav
 * @param {typeof globalThis} win
 * @returns {"webusb" | "webserial" | "unsupported"}
 */
export function selectTransportMode(
  preference = "auto",
  nav = globalThis.navigator,
  win = globalThis,
) {
  const env = detectEnvironment(nav, win);
  if (!env.isSecureContext || env.isIOS) {
    return "unsupported";
  }

  if (preference === "webusb") {
    return env.hasWebUsb ? "webusb" : "unsupported";
  }
  if (preference === "webserial") {
    return env.hasWebSerial ? "webserial" : "unsupported";
  }

  if (env.hasWebUsb && (!env.hasWebSerial || env.isAndroid)) {
    return "webusb";
  }
  if (env.hasWebSerial) {
    return "webserial";
  }
  if (env.hasWebUsb) {
    return "webusb";
  }
  return "unsupported";
}

/** Validate and normalize Web Serial line options. */
export function toLineConfig(options = {}) {
  const { baudRate = 115200, dataBits = 8, stopBits = 1, parity = "none" } = options;
  if (!Number.isInteger(baudRate) || baudRate <= 0) {
    throw new RangeError(`Invalid baudRate: ${baudRate}`);
  }
  if (![5, 6, 7, 8].includes(dataBits)) {
    throw new RangeError(`Invalid dataBits: ${dataBits}`);
  }
  if (stopBits !== 1 && stopBits !== 2) {
    throw new RangeError(`Invalid stopBits: ${stopBits}`);
  }
  if (!["none", "even", "odd"].includes(parity)) {
    throw new RangeError(`Invalid parity: ${parity}`);
  }
  return { baudRate, dataBits, stopBits, parity };
}

/** 7-byte CDC-ACM SET_LINE_CODING payload (CDC 1.1, 6.2.12). */
export function cdcLineCoding(config) {
  const parityIndex = { none: 0, odd: 1, even: 2 }[config.parity];
  const buffer = new Uint8Array(7);
  new DataView(buffer.buffer).setUint32(0, config.baudRate, true);
  buffer[4] = config.stopBits === 2 ? 2 : 0;
  buffer[5] = parityIndex;
  buffer[6] = config.dataBits;
  return buffer;
}

/** CP210x SET_LINE_CTL register value. */
export function cp210xLineControl(config) {
  const parity = { none: 0x00, odd: 0x10, even: 0x20 }[config.parity];
  const stop = config.stopBits === 2 ? 0x02 : 0x00;
  return (config.dataBits << 8) | parity | stop;
}

/** CP210x SET_MHS register value. */
export function cp210xModemControl(dtr, rts) {
  return (
    CP210X_MHS_WRITE_DTR |
    CP210X_MHS_WRITE_RTS |
    (dtr ? CP210X_MHS_DTR : 0) |
    (rts ? CP210X_MHS_RTS : 0)
  );
}

const ch34xClockDivisor = (ps, fact) => 1 << (12 - 3 * ps - fact);
const CH34X_MIN_RATES = [0, 1, 2, 3].map((ps) =>
  Math.floor(CH34X_CLOCK_RATE / (ch34xClockDivisor(ps, 1) * 512)),
);

/** Compute 16-bit prescaler/divisor value for CH340/CH341. */
export function ch34xBaudDivisor(baudRate) {
  const speed = Math.min(Math.max(baudRate, CH34X_MIN_BPS), CH34X_MAX_BPS);
  let fact = 1;
  let ps = 3;
  while (ps > 0 && speed <= CH34X_MIN_RATES[ps]) {
    ps--;
  }

  let clkDiv = ch34xClockDivisor(ps, fact);
  let div = Math.floor(CH34X_CLOCK_RATE / (clkDiv * speed));
  if (div < 9 || div > 255) {
    div = Math.floor(div / 2);
    clkDiv *= 2;
    fact = 0;
  }

  if (
    (16 * CH34X_CLOCK_RATE) / (clkDiv * div) - 16 * speed >=
    16 * speed - (16 * CH34X_CLOCK_RATE) / (clkDiv * (div + 1))
  ) {
    div++;
  }

  if (fact === 1 && div % 2 === 0) {
    div /= 2;
    fact = 0;
  }

  return ((0x100 - div) << 8) | (fact << 2) | ps;
}

/** CH340/CH341 line control register value. */
export function ch34xLineControl(config) {
  let lcr = CH34X_LCR_ENABLE_RX | CH34X_LCR_ENABLE_TX | (config.dataBits - 5);
  if (config.parity !== "none") {
    lcr |= CH34X_LCR_ENABLE_PAR;
    if (config.parity === "even") {
      lcr |= CH34X_LCR_PAR_EVEN;
    }
  }
  if (config.stopBits === 2) {
    lcr |= CH34X_LCR_STOP_BITS_2;
  }
  return lcr;
}

/** CH340/CH341 modem control register value (active-low bits). */
export function ch34xModemControl(dtr, rts) {
  return ~((dtr ? CH34X_BIT_DTR : 0) | (rts ? CH34X_BIT_RTS : 0)) & 0xffff;
}

const divRoundClosest = (n, d) => Math.floor((n + Math.floor(d / 2)) / d);

/** Classify FTDI chip capabilities from bcdDevice and interface count. */
export function ftdiChipFromVersion(bcdDevice, multiInterface) {
  if (bcdDevice < 0x400) {
    return undefined;
  }
  if (multiInterface) {
    const highSpeed = bcdDevice === 0x700 || bcdDevice === 0x800;
    return { highSpeed, shiftBaudIndex: true, maxBaud: highSpeed ? 12e6 : 3e6 };
  }
  switch (bcdDevice) {
    case 0x400:
    case 0x600:
      return { highSpeed: false, shiftBaudIndex: false, maxBaud: 3e6 };
    case 0x500:
    case 0x1000:
      return { highSpeed: false, shiftBaudIndex: true, maxBaud: 3e6 };
    default:
      return { highSpeed: true, shiftBaudIndex: true, maxBaud: 12e6 };
  }
}

/** Compute FTDI 32-bit baud divisor. */
export function ftdiBaudDivisor(baudRate, chip) {
  const baud = Math.min(Math.max(baudRate, 1), chip.maxBaud);
  const divisor3 = chip.highSpeed
    ? divRoundClosest(8 * 120_000_000, 10 * baud)
    : divRoundClosest(48_000_000, 2 * baud);
  let divisor = (divisor3 >> 3) | (FTDI_DIV_FRAC[divisor3 & 7] << 14);
  if (divisor === 1) {
    divisor = 0;
  } else if (divisor === 0x4001) {
    divisor = 1;
  }
  if (chip.highSpeed) {
    divisor |= 0x20000;
  }
  return divisor;
}

/** FTDI SET_DATA value. */
export function ftdiDataBits(config, brk = false) {
  const parity = { none: 0, odd: 1, even: 2 }[config.parity];
  const stop = config.stopBits === 2 ? 2 : 0;
  return config.dataBits | (parity << 8) | (stop << 11) | (brk ? FTDI_DATA_BREAK : 0);
}

/** FTDI SET_MODEM_CTRL value. */
export function ftdiModemControl(dtr, rts) {
  return (
    FTDI_MODEM_DTR_MASK |
    FTDI_MODEM_RTS_MASK |
    (dtr ? FTDI_MODEM_DTR_HIGH : 0) |
    (rts ? FTDI_MODEM_RTS_HIGH : 0)
  );
}

/** Strip 2 modem-status bytes from every packet in an FTDI bulk IN read. */
export function ftdiStripStatus(data, packetSize) {
  const step = Math.max(packetSize || 64, FTDI_STATUS_BYTES + 1);
  const out = new Uint8Array(data.byteLength);
  let length = 0;
  for (let start = 0; start < data.byteLength; start += step) {
    const payload = data.subarray(
      start + FTDI_STATUS_BYTES,
      Math.min(start + step, data.byteLength),
    );
    out.set(payload, length);
    length += payload.byteLength;
  }
  return out.subarray(0, length);
}

function findInterface(device, classCode) {
  return device.configuration?.interfaces.find((iface) =>
    iface.alternates.some((alt) => alt.interfaceClass === classCode),
  );
}

function findBulkEndpoints(iface) {
  const alt = iface.alternates[0];
  const endpoints = (alt?.endpoints ?? []).filter((ep) => ep.type === "bulk");
  const inEp = endpoints.find((ep) => ep.direction === "in");
  const outEp = endpoints.find((ep) => ep.direction === "out");
  if (!inEp || !outEp) {
    throw new Error(
      `USB interface ${iface.interfaceNumber} has no bulk IN/OUT endpoints`,
    );
  }
  return { in: inEp, out: outEp };
}

async function controlOut(device, setup, data) {
  const result = await device.controlTransferOut(setup, data);
  if (result.status !== "ok") {
    throw new Error(
      `USB control OUT 0x${setup.request.toString(16)} failed: ${result.status}`,
    );
  }
}

async function controlIn(device, setup, length) {
  const result = await device.controlTransferIn(setup, length);
  if (result.status !== "ok" || !result.data) {
    throw new Error(
      `USB control IN 0x${setup.request.toString(16)} failed: ${result.status}`,
    );
  }
  return result.data;
}

class CdcAcmDriver {
  constructor(device) {
    this._device = device;
    this._controlNumber = 0;
    this._claimedInterfaces = [];
  }

  async open() {
    const control = findInterface(this._device, CDC_CLASS);
    if (!control) {
      throw new Error(
        "No USB CDC-ACM serial interface found. Hold G0 (BOOT) while plugging in or resetting to enter ROM download mode.",
      );
    }
    const data = findInterface(this._device, CDC_DATA_CLASS) ?? control;
    this._controlNumber = control.interfaceNumber;

    await this._device.claimInterface(control.interfaceNumber);
    this._claimedInterfaces.push(control.interfaceNumber);

    if (data.interfaceNumber !== control.interfaceNumber) {
      await this._device.claimInterface(data.interfaceNumber);
      this._claimedInterfaces.push(data.interfaceNumber);
    }
    return findBulkEndpoints(data);
  }

  setLineConfig(config) {
    return controlOut(
      this._device,
      {
        requestType: "class",
        recipient: "interface",
        request: CDC_SET_LINE_CODING,
        value: 0,
        index: this._controlNumber,
      },
      cdcLineCoding(config),
    );
  }

  setSignals(dtr, rts) {
    return controlOut(this._device, {
      requestType: "class",
      recipient: "interface",
      request: CDC_SET_CONTROL_LINE_STATE,
      value: (dtr ? 1 : 0) | (rts ? 2 : 0),
      index: this._controlNumber,
    });
  }

  setBreak(enabled) {
    return controlOut(this._device, {
      requestType: "class",
      recipient: "interface",
      request: CDC_SEND_BREAK,
      value: enabled ? 0xffff : 0,
      index: this._controlNumber,
    });
  }

  async close() {
    for (const num of this._claimedInterfaces) {
      await this._device.releaseInterface?.(num).catch(() => undefined);
    }
    this._claimedInterfaces = [];
  }
}

class Cp210xDriver {
  constructor(device) {
    this._device = device;
    this._interfaceNumber = 0;
  }

  _out(request, value, data) {
    return controlOut(
      this._device,
      {
        requestType: "vendor",
        recipient: "interface",
        request,
        value,
        index: this._interfaceNumber,
      },
      data,
    );
  }

  async open() {
    const iface = findInterface(this._device, VENDOR_CLASS);
    if (!iface) {
      throw new Error("No CP210x vendor interface found");
    }
    this._interfaceNumber = iface.interfaceNumber;
    await this._device.claimInterface(iface.interfaceNumber);
    await this._out(CP210X_IFC_ENABLE, CP210X_UART_ENABLE);
    return findBulkEndpoints(iface);
  }

  async setLineConfig(config) {
    const baud = new Uint8Array(4);
    new DataView(baud.buffer).setUint32(0, config.baudRate, true);
    await this._out(CP210X_SET_BAUDRATE, 0, baud);
    await this._out(CP210X_SET_LINE_CTL, cp210xLineControl(config));
  }

  setSignals(dtr, rts) {
    return this._out(CP210X_SET_MHS, cp210xModemControl(dtr, rts));
  }

  setBreak(enabled) {
    return this._out(CP210X_SET_BREAK, enabled ? 1 : 0);
  }

  async close() {
    await this._out(CP210X_IFC_ENABLE, CP210X_UART_DISABLE).catch(() => undefined);
    await this._device.releaseInterface?.(this._interfaceNumber).catch(() => undefined);
  }
}

class Ch34xDriver {
  constructor(device) {
    this._device = device;
    this._interfaceNumber = 0;
  }

  _out(request, value, index) {
    return controlOut(this._device, {
      requestType: "vendor",
      recipient: "device",
      request,
      value,
      index,
    });
  }

  async open() {
    const iface = findInterface(this._device, VENDOR_CLASS);
    if (!iface) {
      throw new Error("No CH34x vendor interface found");
    }
    this._interfaceNumber = iface.interfaceNumber;
    await this._device.claimInterface(iface.interfaceNumber);
    await controlIn(
      this._device,
      {
        requestType: "vendor",
        recipient: "device",
        request: CH34X_REQ_READ_VERSION,
        value: 0,
        index: 0,
      },
      2,
    );
    await this._out(CH34X_REQ_SERIAL_INIT, 0, 0);
    return findBulkEndpoints(iface);
  }

  async setLineConfig(config) {
    await this._out(CH34X_REQ_WRITE_REG, 0x1312, ch34xBaudDivisor(config.baudRate) | 0x80);
    await this._out(CH34X_REQ_WRITE_REG, 0x2518, ch34xLineControl(config));
  }

  setSignals(dtr, rts) {
    return this._out(CH34X_REQ_MODEM_CTRL, ch34xModemControl(dtr, rts), 0);
  }

  async close() {
    await this._device.releaseInterface?.(this._interfaceNumber).catch(() => undefined);
  }
}

class FtdiDriver {
  constructor(device) {
    this._device = device;
    this._interfaceNumber = 0;
    this._index = 0;
    this._packetSize = 64;
    this._chip = undefined;
    this._config = undefined;
  }

  _out(request, value, index) {
    return controlOut(this._device, {
      requestType: "vendor",
      recipient: "device",
      request,
      value,
      index,
    });
  }

  async open() {
    const iface = findInterface(this._device, VENDOR_CLASS);
    if (!iface) {
      throw new Error("No FTDI vendor interface found");
    }
    const multiInterface = (this._device.configuration?.interfaces.length ?? 1) > 1;
    const bcdDevice =
      ((this._device.deviceVersionMajor ?? 0) << 8) |
      ((this._device.deviceVersionMinor ?? 0) << 4) |
      (this._device.deviceVersionSubminor ?? 0);
    const chip = ftdiChipFromVersion(bcdDevice, multiInterface);
    if (!chip) {
      throw new Error("Unsupported FTDI chip version");
    }
    this._chip = chip;
    this._interfaceNumber = iface.interfaceNumber;
    this._index = multiInterface ? iface.interfaceNumber + 1 : 0;
    await this._device.claimInterface(iface.interfaceNumber);
    const endpoints = findBulkEndpoints(iface);
    this._packetSize = endpoints.in.packetSize || 64;
    await this._out(FTDI_REQ_SET_FLOW_CTRL, 0, this._index);
    return endpoints;
  }

  async setLineConfig(config) {
    this._config = config;
    const divisor = ftdiBaudDivisor(config.baudRate, this._chip);
    const value = divisor & 0xffff;
    let index = (divisor >>> 16) & 0xffff;
    if (this._chip.shiftBaudIndex) {
      index = (index << 8) | this._index;
    }
    await this._out(FTDI_REQ_SET_BAUDRATE, value, index);
    await this._out(FTDI_REQ_SET_DATA, ftdiDataBits(config), this._index);
  }

  setSignals(dtr, rts) {
    return this._out(FTDI_REQ_SET_MODEM_CTRL, ftdiModemControl(dtr, rts), this._index);
  }

  setBreak(enabled) {
    return this._out(
      FTDI_REQ_SET_DATA,
      ftdiDataBits(this._config ?? toLineConfig({}), enabled),
      this._index,
    );
  }

  processRead(data) {
    return ftdiStripStatus(data, this._packetSize);
  }

  async close() {
    await this._device.releaseInterface?.(this._interfaceNumber).catch(() => undefined);
  }
}

export const USB_SERIAL_DRIVERS = [
  {
    name: "CP210x",
    filters: [0xea60, 0xea61, 0xea63, 0xea70, 0xea71].map((productId) => ({
      vendorId: 0x10c4,
      productId,
    })),
    create: (device) => new Cp210xDriver(device),
  },
  {
    name: "CH340/CH341",
    filters: [
      { vendorId: 0x1a86, productId: 0x7523 },
      { vendorId: 0x1a86, productId: 0x7522 },
      { vendorId: 0x1a86, productId: 0x5523 },
      { vendorId: 0x4348, productId: 0x5523 },
    ],
    create: (device) => new Ch34xDriver(device),
  },
  {
    name: "FTDI",
    filters: [0x6001, 0x6010, 0x6011, 0x6014, 0x6015].map((productId) => ({
      vendorId: 0x0403,
      productId,
    })),
    create: (device) => new FtdiDriver(device),
  },
  {
    name: "CDC-ACM",
    filters: [{ vendorId: ESPRESSIF_VID }, { classCode: CDC_CLASS }],
    create: (device) => new CdcAcmDriver(device),
  },
];

export const USB_FILTERS = USB_SERIAL_DRIVERS.flatMap((driver) => driver.filters);

function matchesFilter(device, filter) {
  if (filter.vendorId !== undefined && filter.vendorId !== device.vendorId) {
    return false;
  }
  if (filter.productId !== undefined && filter.productId !== device.productId) {
    return false;
  }
  if (filter.classCode === undefined) {
    return true;
  }
  if (device.deviceClass === filter.classCode) {
    return true;
  }
  const configs = device.configurations ?? (device.configuration ? [device.configuration] : []);
  return configs.some((config) =>
    config.interfaces?.some((iface) =>
      iface.alternates?.some((alt) => alt.interfaceClass === filter.classCode),
    ),
  );
}

/** Find the first matching WebUSB serial driver definition for a USBDevice. */
export function findUsbSerialDriver(device) {
  return USB_SERIAL_DRIVERS.find((driver) =>
    driver.filters.some((filter) => matchesFilter(device, filter)),
  );
}

/**
 * Web Serial-compatible wrapper over a WebUSB USBDevice.
 * Implements open, close, readable, writable, getInfo, setSignals, setBaudRate,
 * reconfigure, and forget so esptool-js v0.7.1 works seamlessly over Android OTG.
 */
export class UsbSerialPort {
  constructor(device, createDriver) {
    this._device = device;
    this._createDriver = createDriver;
    this._driver = undefined;
    this._endpoints = undefined;
    this._options = undefined;
    this._readable = null;
    this._writable = null;
    this._pendingRead = undefined;
    this._signals = { dataTerminalReady: false, requestToSend: false };
    this._break = false;
  }

  get _bufferSize() {
    return this._options?.bufferSize ?? DEFAULT_BUFFER_SIZE;
  }

  get readable() {
    if (this._readable || !this._device.opened || !this._endpoints) {
      return this._readable;
    }
    const stream = new ReadableStream(
      {
        pull: async (controller) => {
          this._pendingRead ??= this._read(controller.desiredSize);
          this._pendingRead.catch(() => undefined);
          let chunk;
          try {
            chunk = await this._pendingRead;
          } catch (err) {
            this._pendingRead = undefined;
            if (this._readable === stream) {
              this._readable = null;
            }
            controller.error(err);
            return;
          }
          if (this._readable !== stream) {
            return;
          }
          this._pendingRead = undefined;
          controller.enqueue(chunk);
        },
        cancel: () => {
          if (this._readable === stream) {
            this._readable = null;
          }
        },
      },
      new ByteLengthQueuingStrategy({ highWaterMark: this._bufferSize }),
    );
    this._readable = stream;
    return stream;
  }

  get writable() {
    if (this._writable || !this._device.opened || !this._endpoints) {
      return this._writable;
    }
    const stream = new WritableStream(
      {
        write: async (chunk) => {
          if (!chunk || !chunk.byteLength) {
            return;
          }
          const bytes =
            chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
          try {
            for (let offset = 0; offset < bytes.byteLength; offset += MAX_USB_TRANSFER_BYTES) {
              const slice = bytes.slice(
                offset,
                Math.min(offset + MAX_USB_TRANSFER_BYTES, bytes.byteLength),
              );
              const result = await this._device.transferOut(
                this._endpoints.out.endpointNumber,
                slice,
              );
              if (result.status !== "ok") {
                throw new Error(`USB transferOut failed: ${result.status}`);
              }
            }
          } catch (err) {
            if (this._writable === stream) {
              this._writable = null;
            }
            throw err;
          }
        },
      },
      new ByteLengthQueuingStrategy({ highWaterMark: this._bufferSize }),
    );
    this._writable = stream;
    return stream;
  }

  async _read(desiredSize) {
    const endpoint = this._endpoints.in;
    const driver = this._driver;
    const packetSize = endpoint.packetSize || 64;
    const requested = Math.max(
      packetSize,
      Math.ceil((desiredSize ?? packetSize) / packetSize) * packetSize,
    );
    const length = Math.min(MAX_USB_TRANSFER_BYTES, requested);

    for (;;) {
      const result = await this._device.transferIn(endpoint.endpointNumber, length);
      if (result.status !== "ok") {
        throw new Error(`USB transferIn failed: ${result.status}`);
      }
      if (!result.data?.byteLength) {
        continue;
      }
      let chunk = new Uint8Array(
        result.data.buffer,
        result.data.byteOffset,
        result.data.byteLength,
      );
      if (driver.processRead) {
        chunk = driver.processRead(chunk);
      }
      if (chunk.byteLength > 0) {
        return chunk;
      }
    }
  }

  async open(options = { baudRate: 115200 }) {
    const config = toLineConfig(options);
    this._options = { ...options, ...config };
    try {
      await this._device.open();
      if (this._device.configuration === null) {
        await this._device.selectConfiguration(1);
      }
      const driver = this._createDriver(this._device);
      this._driver = driver;
      this._endpoints = await driver.open();
      await driver.setLineConfig(config);
      this._signals = { dataTerminalReady: false, requestToSend: false };
      this._break = false;
      await driver.setSignals(false, false);
    } catch (err) {
      this._driver = undefined;
      this._endpoints = undefined;
      if (this._device.opened) {
        await this._device.close().catch(() => undefined);
      }
      throw err instanceof Error ? err : new Error(String(err));
    }
  }

  async close() {
    await Promise.all([
      this._readable?.cancel().catch(() => undefined),
      this._writable?.abort().catch(() => undefined),
    ]);
    this._readable = null;
    this._writable = null;
    this._pendingRead = undefined;
    if (!this._device.opened) {
      this._driver = undefined;
      this._endpoints = undefined;
      return;
    }
    try {
      await this._driver?.setSignals(false, false);
      await this._driver?.close?.();
    } catch {
      // Device may have reset or disconnected already.
    }
    this._driver = undefined;
    this._endpoints = undefined;
    await this._device.close().catch(() => undefined);
  }

  forget() {
    return this._device.forget?.() ?? Promise.resolve();
  }

  getInfo() {
    return {
      usbVendorId: this._device.vendorId,
      usbProductId: this._device.productId,
    };
  }

  async reconfigure(options = {}) {
    const merged = { ...this._options, ...options };
    const config = toLineConfig(merged);
    this._options = { ...merged, ...config };
    await this._requireDriver().setLineConfig(config);
  }

  async setBaudRate(baudRate) {
    await this.reconfigure({ baudRate });
  }

  async setSignals(signals = {}) {
    const driver = this._requireDriver();
    if (
      signals.dataTerminalReady !== undefined ||
      signals.requestToSend !== undefined
    ) {
      this._signals = {
        dataTerminalReady:
          signals.dataTerminalReady ?? this._signals.dataTerminalReady,
        requestToSend: signals.requestToSend ?? this._signals.requestToSend,
      };
      await driver.setSignals(
        this._signals.dataTerminalReady,
        this._signals.requestToSend,
      );
    }
    if (signals.break !== undefined && driver.setBreak) {
      this._break = Boolean(signals.break);
      await driver.setBreak(this._break);
    }
  }

  _requireDriver() {
    if (!this._driver) {
      throw new DOMException("The port is not open.", "InvalidStateError");
    }
    return this._driver;
  }
}

/** Wrap an already-authorized USBDevice in a UsbSerialPort. */
export function wrapUsbDevice(device) {
  const definition = findUsbSerialDriver(device);
  if (!definition) {
    throw new Error(
      `Unsupported USB device (VID 0x${(device.vendorId ?? 0).toString(16)}, PID 0x${(device.productId ?? 0).toString(16)})`,
    );
  }
  return {
    port: new UsbSerialPort(device, definition.create),
    driverName: definition.name,
  };
}

/** Format USB VID/PID into a concise device description. */
export function describeUsbDevice(info = {}, fallbackName = "") {
  const vid = info.usbVendorId;
  const pid = info.usbProductId;
  if (vid === ESPRESSIF_VID && pid === 0x1001) {
    return "ESP32-S3 Native USB (303A:1001)";
  }
  if (vid !== undefined && pid !== undefined) {
    const hex = `${vid.toString(16).padStart(4, "0").toUpperCase()}:${pid
      .toString(16)
      .padStart(4, "0")
      .toUpperCase()}`;
    return fallbackName ? `${fallbackName} (${hex})` : `USB Device (${hex})`;
  }
  return fallbackName || "Serial Port";
}

/**
 * Request a serial port or USB device from the browser.
 * Calls the browser picker immediately before any unrelated await so mobile
 * Chrome preserves transient user activation.
 * @param {"auto" | "webusb" | "webserial"} preference
 * @param {Navigator | undefined} nav
 * @param {typeof globalThis} win
 */
export async function requestPort(
  preference = "auto",
  nav = globalThis.navigator,
  win = globalThis,
) {
  const mode = selectTransportMode(preference, nav, win);
  if (mode === "unsupported") {
    throw new Error("This browser does not support Web Serial or WebUSB.");
  }

  if (mode === "webserial") {
    const port = await nav.serial.requestPort({
      filters: [{ usbVendorId: ESPRESSIF_VID }, { usbVendorId: 0x10c4 }, { usbVendorId: 0x1a86 }, { usbVendorId: 0x0403 }],
    }).catch((err) => {
      // Fall back to unfiltered prompt if caller wants a non-listed bridge,
      // except when the user explicitly cancelled the picker.
      if (err?.name === "NotFoundError") {
        throw err;
      }
      return nav.serial.requestPort({});
    });
    const info = port.getInfo?.() ?? {};
    return {
      port,
      transportKind: "webserial",
      driverName: "Web Serial",
      deviceLabel: describeUsbDevice(info, "Web Serial"),
    };
  }

  const usbDevice = await nav.usb.requestDevice({ filters: USB_FILTERS });
  const { port, driverName } = wrapUsbDevice(usbDevice);
  const name = usbDevice.productName || driverName;
  return {
    port,
    transportKind: "webusb",
    driverName,
    deviceLabel: describeUsbDevice(port.getInfo(), name),
  };
}
