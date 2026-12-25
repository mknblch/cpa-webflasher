# Cardputer ADV firmware

Rust penetration testing and security research firmware for the M5Stack Cardputer ADV (ESP32-S3FN8, 8 MB flash), using ESP-IDF through `esp-idf-sys`. It provides wireless reconnaissance, packet capture, and security evaluation tools across Bluetooth Low Energy (BLE), Wi-Fi (including CSI sensing), receive-only ESP Radio (SDR), 2.4 GHz (NRF24L01+), Sub-GHz (CC1101), LoRa (SX1262), Infrared (IR), and GPS, with onboard ES8311 audio alerts.

> **Important / Legal Disclaimer:** This software is a penetration testing tool intended strictly for authorized security research, education, and diagnostic evaluation within a controlled, local lab environment. It must only be used on devices, networks, and radio spectrum that you own or have explicit, documented permission to test.

---

## Table of Contents

- [Hardware & Platform Support](#hardware--platform-support)
- [Building & Flashing](#building--flashing)
  - [Prerequisites](#prerequisites)
  - [Building](#building)
  - [Partition Layout & Flashing](#partition-layout--flashing)
  - [WebFlasher (Android & Desktop)](#webflasher-android--desktop)
  - [Board Configurations](#board-configurations)
- [User Interface & Display](#user-interface--display)
  - [UI Navigation & Controls](#ui-navigation--controls)
  - [File Explorer](#file-explorer)
  - [Hardware Pin Profiles (`Modules`)](#hardware-pin-profiles-modules)
  - [Color System & Framebuffer](#color-system--framebuffer)
- [Wireless Reconnaissance & Security Tools](#wireless-reconnaissance--security-tools)
  - [Bluetooth Low Energy (BLE)](#bluetooth-low-energy-ble)
    - [BLE Scanning & Capabilities](#ble-scanning--capabilities)
    - [BLE Definition Scanner](#ble-definition-scanner)
    - [BLE Packet Capture](#ble-packet-capture)
    - [GATT Discovery & Security Hints](#gatt-discovery--security-hints)
    - [GATT Export & Peripheral Emulation](#gatt-export--peripheral-emulation)
    - [BLE Proxy & Decoy (Mirage)](#ble-proxy--decoy-mirage)
    - [RACE Operations](#race-operations)
    - [Pairing, Bonding & Security Storage](#pairing-bonding--security-storage)
  - [Wi-Fi & Network](#wi-fi--network)
    - [Scanner & Device Classification](#scanner--device-classification)
    - [Packet & EAPOL Handshake Capture](#packet--eapol-handshake-capture)
    - [Network Tools (Connect, ARP Discovery, Port Scanner)](#network-tools-connect-arp-discovery-port-scanner)
    - [Eviction Strategy](#eviction-strategy)
    - [Wi-Fi Roadmap & Hardware Notes](#wi-fi-roadmap--hardware-notes)
  - [Wi-Fi CSI Sensing](#wi-fi-csi-sensing)
  - [ESP Radio (Receive-Only SDR)](#esp-radio-receive-only-sdr)
  - [Channel Analyzer](#channel-analyzer)
  - [Passive RSSI Tracking](#passive-rssi-tracking)
  - [NRF24L01+ (2.4 GHz)](#nrf24l01-24-ghz)
  - [CC1101 (Sub-GHz)](#cc1101-sub-ghz)
  - [SX1262 (LoRa / Sub-GHz)](#sx1262-lora--sub-ghz)
  - [Sub-GHz & LoRa Hotkeys](#sub-ghz--lora-hotkeys)
  - [Infrared (IR)](#infrared-ir)
  - [GPS](#gps)
- [Development & Diagnostic Tools](#development--diagnostic-tools)
  - [BLE Pairing Debug Peripheral](#ble-pairing-debug-peripheral)
  - [BLE Service UUID Database](#ble-service-uuid-database)
  - [RF Decoder Pack Compiler (`rfvm`)](#rf-decoder-pack-compiler-rfvm)
- [System & Memory Architecture](#system--memory-architecture)
  - [Centralized Limits & Configuration Options](#centralized-limits--configuration-options)
  - [Configuration (`/storage/config.toml`)](#configuration-storageconfigtoml)

---

## Hardware & Platform Support

The firmware is designed for the M5Stack Cardputer ADV:
- **MCU:** ESP32-S3FN8 (Xtensa dual-core, 8 MB flash, no PSRAM).
- **Display:** ST7789V2 IPS screen (240×135 px).
- **Keyboard:** TCA8418 matrix keyboard controller with Fn layer navigation.
- **Storage:** Internal FAT flash partition (`/storage`) and FAT microSD card (`/sdcard`).
- **External Modules:** Supports external SPI3 radio transceivers (CC1101, NRF24L01+, SX1262), UART GPS receivers, and RMT Infrared TX/RX via configurable `.pins` profiles in **Modules**.
- **Hardware Status:** Display, keyboard, BLE, Wi-Fi (including CSI), receive-only ESP Radio SDR, SD card, ES8311 audio codec (I2C `0x18` on shared I2C0 bus + I2S TX on GPIOs `41`/`42`/`43`), IR, GPS, CC1101, NRF24L01+, and SX1262 are integrated; only the BMI270 IMU is not yet integrated.
- **Device Tree:** This platform does not use a device-tree file.

---

## Building & Flashing

### Prerequisites

Install the Espressif Rust toolchain with `espup` and configure its environment as described in the [Rust on ESP toolchain guide](https://docs.espressif.com/projects/rust/book/getting-started/toolchain.html). Install `cargo-espflash` if you want to flash the board.

The project pins the ESP-IDF target to `xtensa-esp32s3-espidf` and ESP-IDF `v5.3.3`, which is supported by the configured `esp-idf-sys` release. The custom `esp` Rust toolchain supplies Xtensa support; Cargo builds its target standard library from the installed `rust-src` component.

### Building

From the project root (or inside the Nix shell if using `shell.nix`), build with:

```sh
cargo build
```

Memory-usage serial diagnostics are controlled by the `memory-logging` Cargo feature, which is enabled by default. To build without them, disable the default features while keeping the required board feature:

```sh
cargo build --no-default-features --features board-cardputer-adv
```

This disables the serial heap reports, but does not affect the on-screen memory reading.

*Note:* The first build downloads and compiles ESP-IDF, which can take several minutes. When modifying local ESP-IDF components under `components/`, force recompilation with:

```sh
cargo clean -p esp-idf-sys && cargo build
```

### Partition Layout & Flashing

The custom partition table in `partitions.csv` reserves:
- A ~6.94 MiB (`0x6F0000`) factory app slot
- NVS (`0x6000`) and PHY data (`0x1000`) partitions
- A 1 MiB (`0x100000`) FAT `storage` partition (mounted at `/storage`)

Firmware mounts this volume at `/storage` and the onboard FAT SD card at `/sdcard`; an unavailable SD card does not prevent startup. The SD card is never formatted by the firmware. The Explorer presents mounted volumes under a read-only virtual `/` directory.

To flash the partition table and firmware while monitoring serial output (also available via `./flash_cardputer-adv.sh`):

```sh
cargo espflash flash --partition-table partitions.csv --monitor
```

To flash without memory-usage serial diagnostics, use the same feature selection as the build command:

```sh
cargo espflash flash --no-default-features --features board-cardputer-adv --partition-table partitions.csv --monitor
```

Host-side unit tests (parsers, ring buffers, config, and protocol decoders) can be run via `./test.sh`:

```sh
cargo test --lib --target x86_64-unknown-linux-gnu
```

### WebFlasher (Android & Desktop)

A mobile-first, offline-capable PWA webflasher is published in the separate public repository [`mknblch/cpa-webflasher`](https://github.com/mknblch/cpa-webflasher) and hosted on GitHub Pages at <https://mknblch.github.io/cpa-webflasher/> (powered by `esptool-js` v0.7.1 with both WebUSB CDC-ACM for Android OTG and Web Serial for desktop Chromium). That repository also provides this `README.md`, the bundled `sdcard/` assets, and published firmware releases.

- **Android on the go:** Open <https://mknblch.github.io/cpa-webflasher/> in **Google Chrome on Android** and connect the Cardputer ADV with a **USB-C data cable** (not charge-only). Hold **`G0` (BOOT)** while plugging in or resetting if TinyUSB Mass Storage is active or auto-reset does not catch the ROM bootloader.
- **Desktop:** Works in Chrome or Edge over Web Serial or WebUSB.
- **iOS / iPadOS limitation:** Safari/WebKit blocks WebUSB and Web Serial across all iOS browsers; iPhones cannot flash ESP32-S3 boards over USB. Use Android Chrome, a desktop browser, or copy `.bin` builds to microSD/M5Launcher.
- **Exporting `.bin` images & updating `manifest.json`:**

  ```sh
  ./tools/export_firmware.sh
  ```

  This builds `cpa-cardputer-adv-app.bin` (flash at `0x10000`, preserves NVS and the 1 MiB `/storage` FAT partition) and `cpa-cardputer-adv-merged.bin` (flash at `0x0`), and writes checksums into `dist/firmware/manifest.json` (`dist/` and `*.bin` files stay gitignored).
- **Local preview & offline PWA caching:** Run `./serve.sh` in `mknblch/cpa-webflasher` to serve `http://127.0.0.1:8080/` locally, or use the GitHub Pages deployment from `mknblch/cpa-webflasher`. Once loaded over HTTPS, tap **Install App** and **Cache Offline** in the **Published Build** view to flash without network access.

### Board Configurations

Board-specific GPIO assignments and display settings live under `src/board/`. The application startup in `main.rs` uses the selected board's pin mapping and display configuration. The default Cargo feature is `board-cardputer-adv`.

Additional boards can be added as board modules with their own GPIO mapping, display geometry, and hardware settings, then exposed through a corresponding Cargo feature in `Cargo.toml` and selection in `src/board/mod.rs`.

---

## User Interface & Display

### UI Navigation & Controls

The firmware draws a 22 px status bar above a paged 3×2 icon grid (`Modules`, `Config`, `Files`, `Bluetooth`, `Wi-Fi`, `Network`, `Terminal`, `GPS`, `Infrared`, `SX1262`, `LoRa`, `NRF2401`, `CC1101`, `ESP Radio`, `Wi-Fi CSI`, plus placeholder tiles `RFID`, `Scripts`, and `Clock`). Display geometry is defined by `DisplayConfig` (240×135 for Cardputer).

- **Navigation:** Default keys `;`, `,`, `.`, and `/` correspond to **Up**, **Left**, **Down**, and **Right** (Fn-layer arrow events also navigate). Holding `Ctrl` with directional keys page-scrolls menus and scanner lists, or performs coarse/bandwidth steps in spectrum and sniffer views.
- **Select / Actions:** `Enter` selects a tile/item or opens the context Actions menu in live spectrum, scanner, and sniffer views.
- **Exit / Back:** Plain backtick (`` ` ``), `Esc` (without `Fn`/`Ctrl`), or `Backspace` (outside text editors and Proxy log view) exits a screen; `Fn`+backtick produces `~` and does not navigate.
- **Hold / Freeze (`Tab`):** Holding `Tab` freezes live list updates (`[TAB]` / `[HOLD]`) in **BLE Explorer**, **NRF24 BLE Explorer**, **Wi-Fi Explorer**, **Wi-Fi CSI MAC Scan**, and **LoRa CAD Scanner** (and toggles Hex/Text input mode in **BLE GATT Write**).
- **Text & Hex Editors:** `Backspace` deletes one character, `Delete` (`Fn`+`Backspace`) clears the field, `Esc` cancels, and `Enter` saves/applies. (In **BLE Proxy**, `Backspace` / `Delete` clears the live relay log.)
- **Popups & Overlays:** Long modal alerts and overlay menus wrap text and support vertical scrolling (`Up`/`Down`). Confirmation popups (such as the **ESP Radio** SDR mode reboot confirmation dialog) present explicit confirm/cancel actions.
- **Modifiers:** Shift, Fn, Ctrl, Opt, and Alt key states are exposed through the generic input-event layer.

### File Explorer

The Files tile (as well as file pickers for `.pins`, `.ir`, `.sub`, GATT JSON, BLE definitions, and DuckyScript) opens a shared Explorer (`src/filesystem.rs`) for browsing mounted storage (`/storage` and `/sdcard` under a virtual `/` root), automatically syncing SD card mount state and jumping to feature-specific directories where applicable.

- **Directory Navigation:** `Up` and `Down` move by entry, `Left` / `Right` (or `Ctrl` + `Up` / `Down`) page-scroll, and `R` refreshes the directory listing.
- **Resource Actions (`Ctrl`+`Enter`):** Opens an overlay menu on files and directories outside `/` with **View** / **Open**, **Rename** (inline editor validating characters and rejecting collisions), and **Delete** (confirmation prompt; non-empty directories are rejected).
- **Read-Only Viewer:** Selecting a regular file opens a streaming viewer that reads only visible rows (`Up`/`Down` by row, `Left`/`Right` by screenful), enabling large file viewing without loading the entire file into memory.
- **Hex/Text Toggle:** `Enter` in the viewer switches between wrapped text (with control characters rendered as spaces) and hexadecimal display modes.

### Hardware Pin Profiles (`Modules`)

External module wiring is configured via JSON `.pins` files (up to 8 KiB, supporting direct profiles or MAC-keyed objects) loaded from `/sdcard` or `/storage`. Bundled examples live under `sdcard/` (`3in1.pins`, `hydra-rf.pins`, `lora-1262.pins`, `m5-cap-cc1101.pins`).

- **Supported Pin Groups:** `CC1101_Pins` (with optional `rf_sw0`, `rf_sw1`, and `rf_sw_mode`), `NRF24_Pins`, `LoRa_Pins`, `PN532_Pins`, `ST25R_Pins`, `GPS_bus` (with optional `baud`), `uart_bus`, `IR_Pins`, `i2c_bus`, `rfTx`, `rfRx`, `iButton`, and optional `power_en` (also accepted as `powerEn` or inside `CC1101_Pins`).
- **M5Stack Cap CC1101 & NFC (U219):** `sdcard/m5-cap-cc1101.pins` enables `power_en = 3`, routes `CC1101_Pins` (`cs=5`, `io0=15`, `rf_sw0=13`, `rf_sw_mode="m5_cap_gdo2"` driving `RF_SW1` via CC1101 `IOCFG2`), and parks `ST25R_Pins` (`cs=6`, `io0=4`) on shared SPI3. The Cap's dual SP3T RF switches select the 315, 433, or 868/915 MHz matching network automatically before every tune/calibration/RX/TX; attach the matching single-band RP-SMA antenna (or a wideband Sub-GHz antenna) for the band in use, especially when transmitting.
- **Validation & Safety:** Rejects onboard-reserved GPIOs (`8`, `9`, `10`, `12`, `21`, `33–38`), restricts shared `SPI3` lines (`40`/`14`/`39`) to SPI clock/data pins, requires `rf_sw0` for `m5_cap_gdo2`, and rejects colliding CC1101/Cap control pins.
- **Actions:** Applying a profile persists `[hardware_pins]` to `/storage/config.toml` immediately without rebooting. **Hardware Test** probes CC1101, NRF24, SX1262/LoRa, and GPS (enabling `power_en` after parking SPI CS pins high); **Reset** restores defaults (`-1` disabled, IR TX default GPIO `44`).

### Color System & Framebuffer

The UI utilizes a compact 4-bit indexed framebuffer with full-color overlays for pickers:

- **Indexed Framebuffer:** Stores packed 4-bit palette indices (half-byte per pixel) for 16 configurable colors, using only 16,200 bytes at 240×135.
- **Stable Palette Slots:**
  - `0–3`: `ui_primary`, `ui_secondary`, `ui_accent`, and `ui_accent2`
  - `4–6`: `status_bar_primary`, `status_bar_secondary`, and `status_bar_accent`
  - `7–10`: `unnamed7` through `unnamed10` (configured in `/storage/config.toml`, defaulting to black)
  - `11`: `highlight_gray`
  - `12–15`: `highlight_1` through `highlight_4`
- **Color Matching:** Colors drawn in indexed mode are matched to the nearest palette entry if an exact match is absent.
- **Full-Color Modes:** Only the **Color**, **LED Color**, and **Custom Color** pickers temporarily allocate a full `Rgb565` framebuffer (2 bytes per pixel; `src/main.rs`) and restore indexed mode upon exit. All spectrum/waterfall views (**NRF24**, **CC1101**, **SX1262**, **ESP Radio**, and **Wi-Fi CSI**) render directly into the 4-bit indexed framebuffer using dynamic 16-color palettes (`SpectrumRenderColors` in `src/ui/spectrum_plot.rs`) to conserve internal heap.

---

## Wireless Reconnaissance & Security Tools

### Bluetooth Low Energy (BLE)

#### BLE Scanning & Capabilities

- **Scoped Settings & Scan Modes:** BLE settings are stored per workflow (`[ble_explorer]`, `[ble_discovery]`, `[ble_server]`, `[ble_mirage]`, `[ble_rssi_tracker]`, `[ble_proxy]`, `[ble_gatt]`) in `/storage/config.toml`. **Scan Mode** selects `Active` (sends scan requests to fetch scan responses) or `Passive` (listens silently).
- **Extended & Coded PHY Scanning:** **Scan Type** supports `Normal`, `Extended` (Bluetooth 5 extended advertising reports), and `Coded` (simultaneous LE 1M and LE Coded PHY scanning for long-range discovery).
- **Adv Inspector (`Adv Inspector`):** Passive advertising behavior analysis (`BleAdvBehaviorProfile` in `src/ble/adv_inspector.rs`) tracking per-device PDU flags, declared/estimated advertising intervals, frame dwell and payload rotation patterns, distinct ADV/SCAN_RSP variants, and BLE Mesh AD role detection.
- **Explorer Memory Optimization:** Entering a device submenu frees the `BleScanSnapshot` allocation while preserving up to two selected-device snapshots/raw payloads, and restarts a fresh scan upon return.
- **Visual Capability Stripes:** Row color stripes indicate observed device capabilities:
  - *Highlight 1:* Connectable
  - *Highlight 2:* Discoverable (limited or general discovery flags)
  - *Highlight 3:* Known non-connectable
  - *Highlight 4:* Unknown

#### BLE Definition Scanner

The definition scanner loads one JSON document containing a nonempty `definitions` array. Use this layout (the checked-in Chameleon Ultra sample is at `tools/ble_definition_example.json`):

```json
{
  "definitions": [
    {
      "name": "Advertisement signature",
      "advertisement": {
        "name_pattern": "Sensor-??*",
        "mac_prefix": "AA:BB:CC",
        "services": ["180F", "12345678-1234-5678-1234-56789ABCDEF0"],
        "company_id": "004C",
        "payload_type": "02"
      }
    },
    {
      "name": "GATT signature",
      "advertisement": { "name_pattern": "Device*" },
      "gatt_services": [
        { "uuid": "180F", "characteristics": ["2A19"] },
        { "uuid": "180A", "characteristics": [] },
        { "characteristics": ["6E400002-B5A3-F393-E0A9-E50E24DCCA9E", "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"] }
      ]
    }
  ]
}
```

The schema is:

- Root `definitions`: required, nonempty array of definition objects.
- Definition `name`: required, nonempty display label.
- Definition `advertisement`: optional, null, or object. Its `name_pattern` and `mac_prefix` are optional strings; `services` is an optional array of advertised service UUID strings; `company_id` is an optional 1–4 digit hexadecimal string for the 16-bit manufacturer company identifier; and `payload_type` is an optional two-digit hexadecimal string for the first manufacturer payload byte. Both hexadecimal fields may use a `0x` prefix and may be null or empty to disable that check. Each configured field is a match condition.
- Definition `gatt_services`: optional, null, or array of service requirement objects. Each entry has an optional `uuid` (omitted, `null`, or empty string for an orphan characteristic pattern) and an optional `characteristics` array of characteristic UUID strings. Entries without a `uuid` must list at least one characteristic.

An optional advertisement group or `gatt_services` may be omitted, null, or empty. The advertisement's `name_pattern` and `mac_prefix` may also be null or empty strings, and `services` may be null or an empty array. A definition with no effective conditions intentionally matches every advertisement. Conditions within one definition are ANDed; definitions are ORed, so a device matches when all applicable conditions of any one definition succeed. The first matching definition's `name` is appended to the explorer entry. A GATT requirement adds active verification to the passive advertisement check: when `uuid` is specified, that GATT service and every characteristic listed for it must exist (an omitted, null, or empty `characteristics` list requires only the service); when `uuid` is omitted, null, or empty, all characteristics in that entry are searched across every service on the device and must exist together within a single service (use separate entries to match orphan characteristics across different services). GATT checks inspect presence only; characteristic properties and values are not checked.

Names use case-sensitive, whole-name `*` (zero or more characters) and `?` (one Unicode character) wildcards, not regular expressions. MAC prefixes contain one to six colon-separated bytes and are compared in displayed address order; they do not prove vendor identity. UUIDs accept four or eight hexadecimal digits (optionally with `0x`) or canonical hyphenated 128-bit UUIDs; Bluetooth base UUID forms compare equivalently. Manufacturer fields are matched against one manufacturer-specific AD structure at a time: if both `company_id` and `payload_type` are set, they must occur in the same structure. A company ID check may match a structure with no payload byte; a payload-type check requires that byte to be present. The scanner retains up to four distinct company IDs per device across advertisements and scan responses; malformed or overflowing manufacturer data is marked truncated and cannot satisfy either check.

The parser bounds input to 16 KiB, definitions to 32, each string to 64 UTF-8 bytes, advertised UUIDs to eight (the scan snapshot capacity), GATT services to 16, characteristics per GATT service to 16, and manufacturer company IDs per device to four. Presence discovery is bounded to 32 services and 32 characteristics per service (`MAX_SCANNER_GATT_DISCOVERED_SERVICES` / `MAX_SCANNER_GATT_DISCOVERED_CHARACTERISTICS`); results reaching those discovery limits are rejected as incomplete. The scanner state is bounded to 16 queued candidates and 64 recent-check entries; checks become eligible for retry after 60 seconds. Inputs beyond definition limits or with invalid types/identifiers are rejected rather than partially accepted. Scanning is passive; a GATT requirement adds a later connection check. A match is only a signature indication, not proof of maliciousness: advertisement data may be absent, addresses may rotate, and connections can fail.

Open **BLE → Discovery** and select a JSON file in the existing file explorer. Matching devices appear in the BLE explorer with the first matching definition name appended; their actual name and address remain unchanged for details and connection actions. GATT checks pause scanning and device-entry aging (shifting pending candidate timestamps across verification windows so queued entries do not expire), connect only to connectable devices, inspect service/characteristic presence without reading values, then resume scanning. Interactive explorer actions temporarily take radio ownership; active verification (`Verifying: <identity>`) and queue saturation (`Queue full`) are reported in the explorer status.

#### BLE Packet Capture

- **Format:** Classic PCAP files containing HCI H4 packets (`LINKTYPE_BLUETOOTH_HCI_H4`, link type `187`) saved under `/sdcard/ble_capture` (`capture_<index>.pcap` or `capture_<index>_<last-three-MAC-octets>.pcap`).
- **Scopes:** Capture all HCI packets from **Bluetooth → Capture**, or filter advertising events by a selected target MAC.
- **Wireshark Analysis:** To display advertiser and directed target addresses, add custom columns for `bthci_evt.bd_addr` and `bthci_evt.direct_bd_addr`.

#### GATT Discovery & Security Hints

- **Security Hints:** Client reads readable characteristics during discovery to detect authentication or encryption requirements. A red stripe highlights characteristics returning ATT `insufficient-authentication`, `insufficient-encryption-key-size`, or `insufficient-encryption` errors.
- **GATT Operations:** Direct Read (up to 512 bytes) / Write (up to 32 bytes) or action menu for Subscribe/Indicate.
  - Read results show printable text and raw hexadecimal bytes.
  - Standard ATT errors and profile status codes are parsed and displayed.
- **Write Formats:** Configurable under **Bluetooth → Settings → Write Format** (Text or Hexadecimal).

#### GATT Export & Peripheral Emulation

- **Export GATT JSON:** Selecting **Export GATT JSON** on a target device reads its GATT surface (up to 32 reads, 32 bytes per value) and exports advertisement metadata, services, characteristics, and Generic Access / Device Information values to `/sdcard/ble_export/<MAC>.json`.
- **Peripheral Emulation (`Bluetooth → Emulate`):** Loads a GATT JSON profile (up to 8 advertised UUIDs, 32 services, 64 characteristics, and 1 KiB of initial values, plus optional extended advertisement fields such as TX power AD and advertising interval) and serves it as a local BLE peripheral with legacy or extended connectable advertising. Configurable under `[ble_server]`: **Adv Interval** (`Auto (Profile)` or `20`, `50`, `100`, `250`, `500`, `1000`, `2000 ms`), **Adv Mode / PHY** (`Auto (Profile)`, `Legacy 1M`, `Ext 1M`, `Ext 1M / 2M`, `Ext Coded`), and **Adv Channels** (`Auto (Profile)`, `All (37/38/39)`, or individual/paired primary channels). Server activity logs are written to `/sdcard/ble_logs/<MAC>[_n].log`.

#### BLE Proxy & Decoy (Mirage)

- **Proxy (`Proxy`):** Connects to a selected target device, clones its GATT surface (up to 32 services, 48 characteristics, 128-byte values, 192 attribute slots), advertises a local clone, and relays GATT read/write/notify operations between the originator and target. When `[ble_proxy]` `log_enabled` is enabled, sessions log to `/sdcard/ble_capture/proxy_<MAC>[_n].log`.
  - **Captured Advertising Replay (`src/ble/proxy.rs`):** Retains replayable legacy ADV and scan-response payloads with PDU metadata from scan results, matches observed PDU type and advertising interval (`20–4000 ms`), applies a 5 s beacon-fidelity window, rotates captured variants, and displays the active advertising slot in the UI.
  - **MAC Modes (`[ble_proxy] mac_mode`):** Configurable between `Use Current` (default) and `Clone Target` (clones the target's vendor OUI prefix with a randomized suffix for public addresses, or generates a random static address for random targets).
  - **Ephemeral Clone Bonds:** When `Clone Target` generates a fresh identity, bond restoration and persistence are skipped while target pairing events are still handled during GATT client setup.
- **Decoy (`Decoy`, internal `src/ble/mirage.rs`):** Configurable **Decoy Address** (`Cloned Target`, `Custom Static/Random`, or `Factory Default`). Forces active 100 ms scanning, tracks peripheral `CONNECT_IND` connection events alongside per-peer connection and directed-advertising counts, accepts directed reports for the active identity and RPAs, and limits connectable advertising to compatible cloned devices and random address types. Applies `entry_timeout_seconds` peer expiration (paused while frozen or inactive) and evicts expired or oldest peers while keeping scan statistics aligned, restoring the configured/factory address on exit.

#### RACE Operations

Selecting **RACE** on a BLE device opens Airoha Robust Air Command Engine (RACE) diagnostics adapted to `auracast-research/race-toolkit` across Airoha Standard, Sony Vendor, TRSPX Transparent, Airoha 16-bit (`0xFEF0`), and heuristic custom vendor GATT profiles (`src/ble/race.rs`, `src/ble/espidf/gatt.rs`, `src/ble/espidf/race_ops.rs`, `src/ui/ble_race.rs`):

- **Framing & Transport:** Incrementally reassembles `0x05`/`0x15` RACE frames (up to 4 KiB) over GATT notifications/indications while filtering interleaved `0x5D` indications when awaiting `0x5B` command responses.
- **Actions:**
  - `Quick Vuln Check (CVE)`: Conservatively probes **CVE-2025-20700** (unauthenticated BLE RACE access via SDK `0x0301`, build version `0x1E08`, BD_ADDR `0x0CD5`, RAM read `0x1680`, and flash page read `0x0403`, marking CCCD/TX ATT auth rejections as protected) and **CVE-2025-20701** (Classic Bluetooth link-key readout via `0x0CC0`).
  - `Device Info & Keys`: Queries SDK info (`0x0301`), build version (`0x1E08`, extracting SDK identifiers when `0x0301` returns generic placeholders), Classic BD_ADDR (`0x0CD5`), and up to 8 Classic link keys (`0x0CC0`, supporting both 23-byte `race-toolkit` and 22-byte compact records).
  - `Flash Partition Table`: Queries FOTA partition info (`0x1C00`, 11-byte `<BHII` and 9-byte multi-record layouts) and flash page 0 (`0x0403`), parsing up to 16 ASCII-named or binary Airoha 48-byte partition entries.
  - `Live Media Info`, `RAM Memory Inspector` (256-byte read buffer via `0x1680`), and `Send Raw RACE Opcode` (up to 64-byte response).

#### Pairing, Bonding & Security Storage

- **Temporary Pairing:** Selecting **Pairing** requests non-bonding `NoInputNoOutput` security (Just Works encryption without MITM authentication). Existing GATT links are secured without reconnecting.
- **Bonding:** Mutual bonding saves validated encrypted/authenticated peer keys in `/storage/bonds.toml` (with a recovery backup at `/storage/bonds.toml.bak`).
  - Stores up to 16 bonds linked to the active local MAC identity.
  - View public metadata and delete individual bonds in **BLE → Bonds**. Raw key material (LTK/IRK) is never displayed on screen.
  - *Note:* `/storage/bonds.toml` contains plaintext hex keys. Keep the volume private.
- **RNG:** Seeded from the ESP32 hardware true RNG into TrouBLE's Secure Connections CSPRNG.

### Wi-Fi & Network

#### Scanner & Device Classification

The Wi-Fi promiscuous sniffer classifies observed 802.11 devices (`AP`, `Client`, `Mesh`, `Other`) and tracks SSIDs, RSSI, channel/activity, associations (up to 16), probe requests (up to 32), and AP beacon/security details (Open, WEP, WPA/RSN ciphers and AKMs):
- **Access Points & Clients:** Standard infrastructure traffic.
- **Mesh:** Identified via 802.11s mesh information elements in beacons/probes or mesh-marked QoS data frames.
- **Other:** IBSS/ad-hoc beacons, Wi-Fi Direct (P2P) vendor information elements, and public action frames.
- **Color Stripes:** Device classifications are visually represented by row color stripes.

#### Packet & EAPOL Handshake Capture

- **Raw 802.11 Capture (`Wi-Fi → Capture`):** Writes IEEE 802.11 frames (`LINKTYPE_IEEE802_11`, link type `105`) to `/sdcard/wifi_capture/capture_<index>[_<last-three-MAC-octets>].pcap`, supporting frame-type, MAC, and associated-device filters.
- **EAPOL / Handshake Capture (`Wi-Fi → Capture EAPOL` or `<Device> → Capture Handshake`):** Monitors EAPOL key frames and exports validated `M1+M2`, `M2+M3`, or `PMKID` captures as PCAPs under `/sdcard/wifi_capture/eapol_<index>_<SSID>.pcap` (with optional deauthentication trigger and automatic handshake channel dwell).

#### Network Tools (Connect, ARP Discovery, Port Scanner)

Available under the **Network** menu:

- **Wi-Fi Scan & Connect:** Uses a dedicated AP-only connect-scan mode across the configured regulatory channels with a fixed hop interval (distinct from the general promiscuous explorer) and connects as a station, saving up to 16 network profiles in `/storage/wifi.toml` (plaintext credentials).
- **ARP Discovery:** Stops active Wi-Fi sniffing if running, then scans the local IPv4 subnet on the dedicated Wi-Fi worker (defaulting to the connected `/24` or `192.168.1.*`, supporting octets, lists, ranges, or `*`), tracking up to 64 hosts.
- **Port Scanner:** Runs TCP connect scans (250 ms timeout per port, default `1-1024`, supporting comma-separated ports/ranges `1–65535`) against a host selected from ARP Discovery, recording up to 256 open ports.

#### Eviction Strategy

The scanner retains up to 64 active devices. When capacity is reached, full-snapshot eviction ranking (`src/wifi/explorer.rs`) prioritizes evicting entries in this order:
1. Already-expired entries
2. Unpinned entries (protecting pinned MACs and their associated devices)
3. Entries hidden by the active view's filter
4. Stale entries (silent for at least one aging phase, oldest first) before fresh entries
5. Weakest RSSI
6. AP status, named status, and frame count tie-breakers

#### Wi-Fi Roadmap & Hardware Notes

- **Long Range (`WIFI_PROTOCOL_LR`):** Espressif's proprietary Long Range mode (`WIFI_PROTOCOL_LR`) is intentionally not targeted right now; this is noted to be addressed later if needed.
- **Unused ESP32-S3 Hardware Features (TODO):**
  - Fine Timing Measurement / 802.11mc RTT (`SOC_WIFI_FTM_SUPPORT`)
  - 802.11k / 802.11v / MBO roaming assistance (`CONFIG_ESP_WIFI_11KV_SUPPORT`)

### Wi-Fi CSI Sensing

Accessible from the **Wi-Fi CSI** home tile (`src/wifi/csi.rs`, `src/ui/csi.rs`, `components/cardputer_wifi/wifi_sniffer.c`, `src/audio.rs`), this module uses ESP32-S3 Channel State Information (`CONFIG_ESP_WIFI_CSI_ENABLED=y`) to extract 52 active 20 MHz L-LTF subcarriers (`-26..-1`, `+1..+26`), L2-normalized with per-MAC baseline tracking and rendered as a live spectrum/waterfall view:

- **View Modes (`V`):** `Motion Delta` (deviation from the learned baseline, alerting when above `Motion Threshold`: `Off`/`0`, `15`, `25`, `40`, or `60`) and `Amplitude`.
- **Sensing Modes (`M`):** `Auto Active` (tracks the most active OFDM source and auto-hunts on silence), `All on Ch` (listens to all frames on channel `1–14`), and `Locked MAC` (persisted target MAC filter).
- **MAC-Targeted Scanning (`A` in `Locked MAC` mode or `Lock Current MAC`):** Opens a live OFDM MAC scanner (`CsiMacScan`) displaying SSID/AP metadata, RSSI, channel, and packet count. Press `Tab` to freeze the list (`[TAB]`), `R` to restart scanning, or `Enter` to lock the selected target MAC and channel.
- **STA Keepalive:** Configurable gateway keepalive (`Off`, `5 Hz`, `10 Hz`, `20 Hz`) in STA mode to maintain steady CSI packet flow while retaining the PHY modem across Wi-Fi lifecycle transitions.
- **ES8311 Audio Feedback (`Beep Mode` / `Beep Volume`):** Persisted `Beep Mode` (`On`/`Off`, toggled with `B` during live sensing while preserving the configured volume and showing `B` in the live footer) plus a `0–100%` `Beep Volume` slider (`Left`/`Right` ±5%, `Ctrl+Left`/`Right` ±1%, `Enter` saves) driving the onboard ES8311 codec over shared I2C0 (`0x18`) and I2S (`16 kHz` stereo, GPIOs `41`/`42`/`43`) for motion-alert tones (pitch and repeat rate scaled to motion intensity) and recalibration countdown beeps (`R`).
- **Live Sensing Hotkeys:** `Left`/`Right` move the subcarrier cursor, `Up`/`Down` or `Ctrl+Left`/`Right` step channel (in `All on Ch`), `B` toggles Beep Mode, `H` toggles Hold/Resume, `R` starts the recalibration countdown, `V` toggles View Mode, `M` cycles Sensing Mode, `C` steps channel (`All on Ch`), `A` opens MAC Scan (`Locked MAC`), and `Enter` opens the CSI Actions menu.

### ESP Radio (Receive-Only SDR)

Accessible from the **ESP Radio** home tile (`components/cardputer_sdr/cardputer_sdr.c`, `src/sdr/`, `src/ui/radio.rs`), this module repurposes the ESP32-S3 Wi-Fi MAC dump engine (`MAC_DUMP_USAGE=4`) for strictly receive-only raw I/Q burst capture across `1842–2690 MHz`:

- **Hardware Architecture & Boot Mode:** Uses a single 64 KiB SRAM dump bank (`0x3FCD0000..0x3FCE0000`, up to `16,380` I/Q samples per burst) with no transmit registers or TX helpers. Selecting **ESP Radio** in Normal mode (or **Exit SDR (Reboot)** in SDR mode) displays a confirmation dialog (`Enter SDR Mode? Device will reboot.`), persists settings, unmounts SD storage, writes an RTC boot-mode flag, and reboots so the 64 KiB dump bank is reserved only in SDR mode and returned to normal heap otherwise.
- **RF & Display Settings (`[sdr]`):**
  - **Band Presets:** `2.4 GHz ISM` (`2400–2484 MHz`), `Band 1` (`2110–2170 MHz`), `Band 3` (`1842–1880 MHz`), `Band 7` (`2620–2690 MHz`), and `Wide` (`1842–2690 MHz`, defaults to `80 MS/s`).
  - **Sample Rates:** `16 MS/s`, `40 MS/s`, `80 MS/s`.
  - **RX Gain:** `Auto AGC`, `Low (20)`, `Medium (45)`, `High (68)`, `Max (80)`.
  - **Analog LPF Bandwidth:** `Auto`, `13`, `20`, `33`, `45`, `69 MHz`.
  - **Color Scheme & Peak Decay:** Shared indexed-framebuffer palettes (`SDR`, `Fire`, `Plasma`, `Viridis`, `Ocean`, `Matrix`, `Theme`) and decay rates (`Slow`, `Medium`, `Fast`, `Hold`).
- **FFT Spectrum:** Live FFT envelope and waterfall with cursor-anchored zoom (`Up`/`Down`), cursor movement (`Left`/`Right`), `Ctrl+Left`/`Right` pan with center-frequency retuning, `Ctrl+Up`/`Down` sample-rate cycling, `P` snap to peak, `G` cycle RX gain, `B` cycle band preset, `H` Hold/Resume, `R` save a single I/Q snapshot, `T` jump to Trigger Capture, and `Enter` to open Spectrum Actions.
- **IQ Recorder:** Streams captured I/Q bursts to `/sdcard/sdr_capture/sdr_<NNNN>_<freq>M_<rate>M.cs16` with paired SigMF metadata (`.sigmf-meta`). Controls: `Enter` Start/Stop, `Left`/`Right` tune ±5 MHz (`Ctrl` ±1 MHz), `G` cycle RX gain.
- **Trigger Capture:** Arms burst inspection (`Peak FFT Bin` or `Burst RMS`, threshold `-60` to `-15 dBFS`) and writes triggered bursts to `/sdcard/sdr_capture/trig_<NNNN>_<freq>M_<rate>M.cs16` + `.sigmf-meta`. Controls: `Enter` Arm/Stop, `Up`/`Down` adjust threshold, `Left`/`Right` tune ±5 MHz (`Ctrl` ±1 MHz), `G` cycle RX gain, `M` toggle trigger mode.

### Channel Analyzer

A generic, scrollable vertical segmented bar-graph view (`src/ui/channel_analyzer.rs`) visualizes real-time per-channel radio utilization across Wi-Fi, NRF24 BLE, and NRF24 2.4 GHz spectrum presets:

- **Visual Layout & Theme:** Bars render from `0` (bottom) to `max` (top) with decaying peak-hold segments, using the UI foreground color for bottom segments, `Highlight1` (green) for middle segments, and `Highlight3` (yellow) for top segments (`Highlight2` red is reserved for future jamming detection). Bar width, pitch, and labels scale with the configured `menu_font_size` (`Small`, `Medium`, `Large`), and long headers or device names scroll automatically.
- **Navigation & Controls:**
  - `Left` / `Right`: Scroll horizontally when the channel list exceeds the visible display width.
  - `Enter`: Open the action submenu with **Bar Decay** (`Slow`, `Medium`, `Fast`, or `Aggregate` for endless normalized cumulative summing) and **Back**. In NRF24 Channel Analyzer, the submenu also provides **Channel Type** to switch presets.
- **Entry Points:**
  - **Wi-Fi → Channel Analyzer** (`src/wifi/channel_analyzer.rs`): Tracks smoothed auto-scaled packet utilization across all active regulatory-domain channels (`1–11`, `1–13`, or `1–14` for `JP`).
  - **Wi-Fi Explorer → `<Device>` → Channel Analyzer**: Displays all configured Wi-Fi channels while counting only frames matching the selected device's MAC/BSSID (showing the device name in the header when available).
  - **NRF2401 → BLE Explorer → `<Device>` → Channel Analyzer** (`src/nrf24/ble.rs`): Tracks advertising channels `37`, `38`, and `39` filtered to the selected BLE device.
  - **NRF2401 → Channel Analyzer** (`src/nrf24/analyzer.rs`): Runs targeted-hopping RPD carrier-detect sampling across **Channel Type** presets (`Wi-Fi`, `Full BLE` with `37`/`38`/`39` labels highlighted in yellow, `BLE Adv`, and `BT EDR`).

### Passive RSSI Tracking

Available for both BLE and Wi-Fi targets via **RSSI Tracker** in their respective explorers:
- **Zero Transmission:** Completely passive; operates without connecting, pairing, or transmitting frames. BLE enforces passive scanning; Wi-Fi uses passive sniffing with channel hopping.
- **Smoothing & Display:** Averaged in 500 ms windows with an Exponential Moving Average ($\alpha = 0.25$). Mapped from -100 dBm (weak) to -30 dBm (strong).
- **Stale Indicator:** Readings become stale after 2 seconds without packets, fading the bar over 20 seconds while retaining the last known dBm. Displays a 5-second rolling packet rate (pkt/s).

### NRF24L01+ (2.4 GHz)

When an NRF24L01+ module is configured via **Modules** (`.pins` profile) on the shared `SPI3` bus, **NRF2401** provides 2.4 GHz spectrum analysis, BLE advertising reconnaissance, MouseJack, and jamming (`src/nrf24/`, `src/spectrum.rs`, `src/ui/spectrum_plot.rs`):

- **Hardware Probe Guard:** Selecting **NRF2401** on the home screen probes `pins.nrf24` over `SPI3` and displays a modal popup if no module is configured or detected.
- **Scanner (2.4 GHz Waterfall):** Renders a live amplitude and decaying peak-hold trace above a scrolling waterfall heatmap using coprime-stride interleaved RPD channel hopping and per-row peak accumulation.
  - `Up` / `Down`: Zoom in and out around the current center frequency, restricting the hardware sweep to the visible channel span.
  - `Left` / `Right`: Pan across the configured band (`Ctrl` + `Left`/`Right` for 1-channel fine pan).
  - `Enter`: Opens the action submenu (**Hold / Resume**, **Clear**, **Dwell Time**, **Hop Speed**, **Channel Range**, **Color Scheme**, **Peak Decay**, **Freq Display**, **Back**).
  - `` ` `` (backtick): Stops the radio worker, releases waterfall memory, powers down the NRF24, and releases `CE`/`CS` pins cleanly.
- **BLE Explorer (`src/nrf24/ble.rs`):** Passive 1 Mbps GFSK BLE advertising sniffer across channels `37` (`2402 MHz`), `38` (`2426 MHz`), and `39` (`2480 MHz`) with batched RX FIFO draining, software dewhitening, CRC-24 validation, truncated packet recovery, active-scanner `SCAN_REQ` tagging (`SRQ <sent>/<targets>`), **Packet Tracker**, **Connection Follow** (`CONNECT_IND` data-channel tracking), **BLE PCAP Capture** (DLT `256` `BLUETOOTH_LE_LL_WITH_PHDR` written to `/sdcard/nrf_capture/nrf_ble_N.pcap` or `nrf_conn_..._N.pcap`, falling back to `/storage/nrf_capture`), **Beacon TX** (`iBeacon`, `Eddystone URL/UID`, `AltBeacon`, `Cardputer`), and per-device **Channel Analyzer**.
- **Channel Analyzer (`src/nrf24/analyzer.rs`):** Targeted-hopping RPD utilization bar graph with selectable **Channel Type** presets (`Wi-Fi`, `Full BLE`, `BLE Adv`, `BT EDR`) and **Bar Decay** modes (`Slow`, `Medium`, `Fast`, `Aggregate`).
- **MouseJack (`src/nrf24/mousejack.rs`):** Scans Enhanced ShockBurst (ESB) traffic, fingerprints targets (Microsoft, MS Crypt, Logitech-like payloads), and transmits HID injection payloads using built-in quick scripts or DuckyScript files selected via the file browser.
- **2.4 GHz Jammer (`src/nrf24/jammer.rs`):** Supports `Wi-Fi` (all or single channel), `BLE Adv`, `BT Classic`, `Zigbee`, `Drone/RC`, and `Full-band` modes with sequential or randomized FHSS hopping and noise-burst or constant-carrier TX.
- **Settings (`NRF2401 → Settings`):** Persisted in `/storage/config.toml` under `[nrf24]`:
  - **Dwell Time:** `130 us`, `200 us`, `350 us`, `500 us`, `1000 us`
  - **Hop Speed:** `20 ms`, `40 ms`, `80 ms`, `120 ms`, `200 ms`
  - **Channel Range:** `ISM (0-80)` (2.400–2.480 GHz) or `Full (0-125)` (2.400–2.525 GHz)
  - **Color Scheme:** `SDR`, `Fire`, `Plasma`, `Viridis`, `Ocean`, `Matrix`, `Theme`
  - **Peak Decay:** `Slow`, `Medium`, `Fast`, `Hold`
  - **Freq Display:** `Freq (GHz)`, `BLE Channels` (highlights advertising channels `37`, `38`, `39`), or `Wi-Fi Channels` (highlights non-overlapping channels `1`, `6`, `11`)

### CC1101 (Sub-GHz)

When a CC1101 module is configured via **Modules** on `SPI3`, **CC1101** provides Sub-GHz spectrum analysis, hopping scan, stationary sniffing, SD-offloaded protocol decoding, binary `.rfcap` auto-save, Capture Analyzer, and `.sub` replay (`src/cc1101/`, `src/scanner_base.rs`, `src/ui/cc1101_modes.rs`):

- **Spectrum:** Interactive RSSI sweep and waterfall across `ISM433` (433–435 MHz), `ISM315` (314–316 MHz), `EU868` (868–870 MHz), `US915` (902–928 MHz), or broad bands (`300–348`, `387–464`, `779–928` MHz) with smoothed peak tracking, selectable AGC presets (`Normal`, `LowNoise`, `MaxGain`), a movable frequency cursor, peak snap (`P`), and direct handoff to frequency-locked Scan at the cursor frequency (`R` / **Scan Cursor Freq**).
- **Scan:** Hopping receiver across configured frequencies, modulations (`ASK/OOK`, `2-FSK`, `GFSK`), and all 16 CC1101 hardware RX bandwidths (`58–812 kHz`, including `232` / `270 kHz`) — or locked to a single frequency from Spectrum (`FLK`, press `F` to release back to all configured frequencies) — with activity dwell extension, ambient RSSI squelch tracking, and modulation-aware pulse-quantization noise filtering (`>= 100 us` / glitches `< 80 us` for `ASK/OOK`; `>= 40 us` / glitches `< 30 us` for `2-FSK`/`GFSK`). Supports both streaming **Async RAW (RMT)** pulse capture and **FIFO Bitstream** packet capture (`600–250000` Bd), color-striped compact rows (Decoded, Async RAW, FIFO), context-gated built-in decoders (weather stations, TPMS, remotes/gates, security, pagers/CW; configurable via **Settings → Decoders**), SD-offloaded VM decoders (**Decoders → SD Decoders**), optional `.rfcap` **Auto-Save** (`Off`, `Decoded Only`, `All (inc. Raw)`), RSSI-scaled **Beep Mode** / **Beep Volume** (`A` to toggle, `B` header badge when active), and a logic-analyzer **OOK Waveform** square-wave graph (`V` or **Actions → Waveform**). Captures (or the current active preset) can be locked into **Sniffer** (`L`, including from **Details** and **Waveform**, or **Actions → Lock & Sniff**), replayed (`R`), or saved (`S`) as Flipper-compatible `SubGhz RAW` `.sub` files.
- **Sniffer (`CC1101 → Sniffer`):** Dedicated fixed-frequency receiver opened directly from the CC1101 menu or locked from **Scan** (`L` / **Lock & Sniff**), preserving captured frequency, modulation, RX bandwidth, and capture mode, with SD-offloaded protocol decoding, optional `.rfcap` **Auto-Save**, RSSI-scaled **Beep Mode** / **Beep Volume** (`A` to toggle, `B` header badge when active), live frequency nudging (across the active hardware sub-band), preset/modulation/bandwidth cycling, **OOK Waveform** square-wave inspection (`V`), `.sub` export, replay, and returning to **Scan** (`L` or **Actions → Unlock to Scan**).
- **SD-Offloaded Protocol VM (`rfvm`, `src/cc1101/rfvm.rs`):** Two-pack architecture keeping firmware flash usage low:
  - `/sdcard/decoders/live.pack` (`RFLV` v1, fallback `/storage/decoders/live.pack`, loaded into RAM before RX starts): fast timing-grouped filtering and protocol/category/manufacturer tagging (run after native decoders and before the `GenericOok` fallback, and also for `2-FSK`/`GFSK` when `sd_decoders` is enabled).
  - `/sdcard/decoders/detail.pack` (`RFDT` v1, fallback `/storage/decoders/detail.pack`, binary-searched on disk with zero permanent RAM): offline field decoding in the **Capture Analyzer**.
  - Runs on a stack-only 29-opcode micro-VM (`MAX_VM_STEPS = 256`) supporting PPM, PWM, Manchester, DMC, fixed-ratio PWM, `PCM_NRZ` (pulses + CC1101 FIFO bytes), and `PIWM` slicers, plus multi-occurrence preamble search, `CRC-16`, `BCD_TO_INT`, `SWAP_NIBBLES`, `XOR_BYTES`, `CMP_MIRROR_INV`, and `SOMFY_DEOBF`. Ships **78 compiled protocols** (`live.pack` 5,953 B, `detail.pack` 3,682 B; +25 native = 103 total Sub-GHz protocols) across **Remotes/Home** (22: `EV1527`, `Holtek-HT12E`, `Linear-10`, `Intertechno-V3`, `GateTX`, `Nice-Smilo`, `FAAC-SLH`, `Hormann-HSM`, `Dooya-Curtain`, `Somfy-RTS`, `X10-RF`, `Quigg-GT1000`, `Byron-SX`, `Clemsa-Mastercode`, `Elro-DB286A`, `MegaCode-24`, `Marantec-49`, `Nero-Sketch`, `Friedland-EVO`, `Homematic-BidCoS`, `MAX-eQ3`, `FS20-868`), **Weather** (37: `FineOffset-WH2/WH5/WH1080/WH0530/WH31`, `Ecowitt-WH40/WH51`, `Ambient-WH25`, `Kedsum-TH`, `TFA-Pool/Drop/TwinPlus/303196`, `Acurite-592TXR/5in1/Tower`, `Oregon-v1/v2.1/v3`, `Hideki-TS04`, `Maverick-ET732`, `Bresser-3CHv0/ST1005H/5in1/6in1/7in1`, `LaCrosse-TX/TX29/TX35`, `Thermopro-TP11/TX2`, `Auriol-4LD5661/HG02832`, `GT-WT-03`, `Mebus-433`, `Eurochron-EFTH800`, `Opus-XT300`), **TPMS** (11: `Schrader-EG53MA4`, `Abarth-124-TPMS`, `Continental-TPMS`, `Pacific-PMV107J`, `Renault-TPMS`, `Citroen-TPMS`, `Jansite-TPMS`, `Steelmate-TPMS`, `Hyundai-VDO-TPMS`, `BMW-Huf-TPMS`, `VAG-TPMS`), and **Security/Utility** (8: `Honeywell-WDB/5800`, `Interlogix-GE`, `Visonic-PowerCode`, `Govee-H5054`, `Efergy-Optical`, `Oil-Watchman`, `WMBus-T1-C1`).
- **Auto-Save (`.rfcap`) & Capture Analyzer (`CC1101 → Analyzer`, `src/cc1101/rfcap.rs`, `src/cc1101/analyzer.rs`):**
  - Compact framed `RFCP` v1 binary captures storing lossless unsigned LEB128 varint-encoded pulse timings and FIFO byte payloads. Records are staged in a 6 KiB RAM buffer (4 KiB flush threshold) and flushed on quiet boundaries (before frequency hops, idle RX, and worker exit) to avoid SPI3 contention, rotating at 4 MiB under `/sdcard/captures/rf_<N>.rfcap` (fallback `/storage/captures/`).
  - Lists up to 32 sessions, performs header-only newest-first indexing (up to 256 entries without loading pulse payloads into RAM), filters packets (`ALL` / `MATCHED` / `RAW`), runs offline **Deep Scan** against native + SD decoders, decodes fields via `detail.pack` in **Packet Details**, inspects OOK pulses in **Waveform**, directly replays `Pulses` or `FifoBytes` records (`R`), and exports pulse captures as Flipper `.sub` files.
- **Send (`.sub`):** Browses nested subdirectories under `/sdcard/subghz` (falling back to `/storage/subghz`) using the shared File Explorer with a cached header preview and active TX power hint, and transmits `SubGhz RAW` (chunked streaming for large captures), `BinRAW`, and Flipper SubGhz Key Files (24 protocols including Princeton, CAME, Nice FLO, Linear, GateTX, Holtek, MegaCode, KeeLoq, Hormann HSM, etc.) across built-in and custom `CC1101` presets (`R` refreshes the file list, `T` opens **TX / Replay** settings).
- **TX / Replay Settings (`Settings → TX / Replay`, or `T` from Scan, Sniffer, Send, and Analyzer):** Configures band-compensated **TX Power** (`Max (+10 dBm)` down to `-30 dBm`, preserving custom `.sub` PATABLE at `Max` and overriding active slots when reduced), optional gapless **Preamble** (`Off`, `8–64 bits`, `Carrier 2 ms` / `5 ms`), **Preamble Polarity** (`0xAA` High-first / `0x55` Low-first), **Preamble Gap** (`Auto`, `None`, `1–10 ms`), **Repeats** (`Auto`, `1x–10x`), **Inter-Frame Gap** (`0–100 ms`), and **FSK Deviation** (`Auto`, `2.4–380 kHz`, including `127` / `190` / `254 kHz`). Applied consistently across live Scan/Sniffer replay, `.sub` Send, and Analyzer `.rfcap` replay (Jammer remains locked at `Max`).

### SX1262 (LoRa / Sub-GHz)

When an SX1262 module is configured via **Modules** on `SPI3`, **SX1262** and **LoRa** provide Sub-GHz spectrum analysis, LoRa CAD, multi-modulation scanning, stationary sniffing, and LoRaTap PCAP capture (`src/sx1262/`, `src/scanner_base.rs`, `src/ui/sx1262_modes.rs`):

- **Spectrum:** Interactive RSSI sweep and waterfall across `EU868`, `US915`, `ISM433`, `EU433`, `ISM315`, or a custom editable range, with independent `spectrum_rx_bw`, cursor zoom/pan, peak snap (`P`), RX gain toggle (`G`), and handoff to Stationary Sniff at the cursor frequency (`R`).
- **Scan & Stationary Sniff:** Hopping **Scan** (with configurable dwell extension and optional activity rows) and fixed-target **Sniff** across `LoRa`, `LoRa CAD` (`SF7–12` auto-detect), `FSK`, `GFSK`, `MSK`, and `GMSK` (`PacketSync` `0x2DD4` or `PromiscuousRaw` FSK capture with configurable bitrate), with protocol decoding (LoRaWAN, Meshtastic, MeshCore, APRS, CayenneLPP, RadioHead, JSON/Text), replay (`R`), and SD export (`S` to single-packet LoRaTap `.pcap` or FSK `.sx12` under `/sdcard/lora_capture`, falling back to `/storage/lora_capture`).
- **LoRa → CAD Scanner:** Sweeps regional LoRa channel plans (`EU868`, `US915`, `AU915`, `AS923`) across `SF7–SF12` for preamble activity; selecting a hit tunes **LoRa Sniffer** to that channel.
- **LoRa → LoRa Sniffer:** Continuous LoRa packet reception (`SF5–12`, `7.8–500 kHz` BW, CR `4/5–4/8`, Private `0x12` / Public `0x34` / Meshtastic `0x2B` / MeshCore sync words, invert-IQ toggle, plus `MeshCore (my config)` profile with configured `GrpTxt` channel decryption) with streaming LoRaTap PCAP (`LINKTYPE_LORATAP`, link type `270`) logging to `/sdcard/lora_capture/lora_N.pcap`.
- **LoRa → Meshtastic:** Standalone Meshtastic transceiver (`AES-128`/`AES-256`-CTR channel encryption up to 4 slots, DJB2 slot planning & manual override across 14 regions and 9 modem presets, 9 device roles including `Client`, `Router`, `Client Mute`, `Tracker`, `Passive (RX)` zero-TX monitor, live broadcast & DM chat with ACK/NAK tracking, node discovery with UART1 GNSS distance/bearing, active/passive `TRACEROUTE_APP` with 30s cooldown & hop SNR, and 3-page Net Analysis). Uses internal flash config and DIO1 GPIO-gated SX1262 RX with CAD CSMA/CA while keeping BLE, Wi-Fi, and SD card storage disabled to avoid SPI3 contention.
- **LoRa → MeshCore:** Standalone MeshCore v1 LoRa transceiver (`EU/UK Narrow` 869.618 MHz, `EU/UK Long`, `US/CA Narrow`, `US/CA Long`, `AU/NZ Narrow`, plus `Custom` RF 410–960 MHz / SF7–12 / BW / CR presets; `Companion`, `Repeater`, and `Passive (RX)` roles; auto-generated Ed25519 identity persisted in `/storage/config.toml` with View/Randomize/Import; X25519 ECDH + AES-128-ECB + 2-byte HMAC-SHA256 encrypted DMs and 8 configurable channels supporting `Ch0` `Public`, `#hashtag` SHA-256 rooms, hex/base64 PSKs, and random 128-bit keys; learned Direct-first routing with Flood fallback & auto-return PATH+ACK; 1/2/3-byte path hash widths; signed Adverts, Discover, Path Trace with per-hop SNR, 4-page Net Analysis, and configurable preamble/routing/advert/auto-add/duty-cycle/region-scope/GPS/SD-sync settings). Keeps SD storage unmounted during active radio TX/RX to avoid SPI3 contention, briefly mounting only on entry/exit or manual save to sync `/sdcard/meshcore/contacts.json`.

### Sub-GHz & LoRa Hotkeys

#### Spectrum (`CC1101 → Spectrum` & `SX1262 → Spectrum`)

| Key | CC1101 Spectrum | SX1262 Spectrum |
| :--- | :--- | :--- |
| `Left` / `Right` (`,` / `/`) | Move frequency cursor 1 bin | Move frequency cursor 1 bin |
| `Ctrl` + `Left` / `Right` | Pan visible frequency window | Pan visible frequency window |
| `Up` / `Down` (`;` / `.`) | Zoom in / out around cursor | Zoom in / out around cursor |
| `Ctrl` + `Up` / `Down` | Step spectrum RX bandwidth up / down | Step spectrum RX bandwidth up / down |
| `P` | Snap cursor to peak | Snap cursor to peak |
| `R` | Start frequency-locked Scan at cursor frequency | Start Stationary Sniff at cursor frequency |
| `M` | — | Cycle spectrum modulation |
| `G` | Cycle AGC preset (`Normal` / `LowNoise` / `MaxGain`) | Toggle RX gain (`Boosted` / `PowerSave`) |
| `Enter` | Open Spectrum Actions menu | Open Spectrum Actions menu |

#### Hopping Scanner (`CC1101 → Scan` & `SX1262 → Scan`)

| Key | CC1101 Scan | SX1262 Scan |
| :--- | :--- | :--- |
| `Up` / `Down` (`Ctrl` = page) | Select captured signal | Select captured signal |
| `V` | Open OOK Waveform square-wave graph (also in **Details**) | — |
| `L` | Lock & switch to Sniffer on selected capture or active preset (also in **Details** / **Waveform**) | Lock & switch to Stationary Sniff on selection |
| `F` | Release frequency lock back to all configured frequencies | — |
| `W` | Cycle sweep mode (`Off` / `RoundRobin` / `Random`) | Cycle sweep mode (`Off` / `RoundRobin` / `Random`) |
| `G` | Cycle AGC preset (`Normal` / `LowNoise` / `MaxGain`) | Toggle RX gain (`Boosted` / `PowerSave`) |
| `X` | Cycle capture mode (`Async RAW` / `FIFO Sync` / `FIFO Bitstream`) | Toggle FSK capture mode (`PacketSync` / `PromiscuousRaw`) |
| `A` | Toggle beep alert on/off | — |
| `R` | Replay selected capture (also in **Details** / **Waveform**) | Replay selected capture (also in **Details**) |
| `S` | Save capture as `.sub` (also in **Details** / **Waveform**) | Save selected capture to SD (`.pcap` / `.sx12`; also in **Details**) |
| `C` | Clear captured list | Clear captured list |
| `Enter` | Open Scan Actions menu | Open Scan Actions menu |

#### OOK Waveform View (`CC1101 → Scan / Sniff → Waveform`)

| Key | Action |
| :--- | :--- |
| `Up` / `Down` (`;` / `.`, `+` / `-`) | Zoom timebase in / out (`1 us/px` – `10 ms/px`) |
| `Left` / `Right` (`,` / `/`, `Ctrl` = full row) | Pan earlier / later along captured pulse train |
| `H` / `P` / `Enter` | Toggle `[HOLD]` / `[LIVE]` / `[ARMED]` capture freeze |
| `Space` | Resume `[LIVE]` follow mode |
| `C` | Clear current waveform and arm hold-next if held |
| `R` / `S` / `L` | Replay signal / Save as `.sub` / Lock channel into Sniff |

#### Stationary Sniffer (`CC1101 → Sniffer` & `SX1262 Sniff`)

| Key | CC1101 Sniffer | SX1262 Sniff |
| :--- | :--- | :--- |
| `Up` / `Down` (`Ctrl` = page) | Select captured signal | Select captured signal |
| `Left` / `Right` | Fine-tune frequency `-0.05` / `+0.05 MHz` | Fine-tune frequency `-0.05` / `+0.05 MHz` |
| `Ctrl` + `Left` / `Right` | Coarse-tune frequency `-1.0` / `+1.0 MHz` | Coarse-tune frequency `-1.0` / `+1.0 MHz` |
| `L` | Return to Scan (also in **Details** / **Waveform** / **Actions → Unlock to Scan**) | — |
| `V` | Open OOK Waveform square-wave graph (also in **Details**) | — |
| `F` | Cycle common preset frequencies | Cycle common preset frequencies |
| `M` | Cycle modulation (`OOK` / `2FSK` / `GFSK`) | Cycle modulation (`LoRa` / `LoRa CAD` / `GFSK` / `FSK` / `MSK` / `GMSK`) |
| `B` | Cycle RX bandwidth | Cycle RX bandwidth |
| `G` | Cycle AGC preset (`Normal` / `LowNoise` / `MaxGain`) | Toggle RX gain (`Boosted` / `PowerSave`) |
| `X` | Cycle capture mode (`Async RAW` / `FIFO Sync` / `FIFO Bitstream`) | Toggle FSK capture mode (`PacketSync` / `PromiscuousRaw`) |
| `A` | Toggle beep alert on/off | — |
| `T` | Open **TX / Replay** settings (also in **Scan** / **Send** / **Details** / **Waveform**) | — |
| `R` | Replay selected capture (also in **Details** / **Waveform**) | Replay selected capture (also in **Details**) |
| `S` | Save capture as `.sub` (also in **Details** / **Waveform**) | Save selected capture to SD (`.pcap` / `.sx12`; also in **Details**) |
| `C` | Clear captured list | Clear captured list |
| `Enter` | Open Sniff Actions menu | Open Sniff Actions menu |

#### Capture Analyzer (`CC1101 → Analyzer`)

| View | Key | Action |
| :--- | :--- | :--- |
| **Session List** | `Up` / `Down` | Select `.rfcap` session |
| **Session List** | `Enter` | Open selected session |
| **Session List** | `T` | Open **TX / Replay** settings |
| **Packet List** | `Up` / `Down` | Select captured packet |
| **Packet List** | `Enter` | Open **Packet Details** |
| **Packet List** | `F` | Cycle filter (`ALL` / `MATCHED` / `RAW`) |
| **Packet List** | `D` | Run offline **Deep Scan** against native + SD decoders |
| **Packet List** | `R` / `T` | Replay selected record / Open **TX / Replay** settings |
| **Packet Details** | `Up` / `Down` | Scroll metadata & `detail.pack` decoded fields |
| **Packet Details** | `R` / `T` | Replay selected record / Open **TX / Replay** settings |
| **Packet Details** | `W` | Open **Waveform** graph (pulse captures) |
| **Packet Details** | `S` | Export selected pulse capture as `.sub` |
| **Waveform** | `Up` / `Down` / `+` / `-` | Zoom timebase in / out |
| **Waveform** | `Left` / `Right` (`Ctrl` = full row) | Pan earlier / later along captured pulse train |
| **Waveform** | `R` / `T` | Replay selected record / Open **TX / Replay** settings |

#### Dedicated LoRa Views (`LoRa → CAD Scanner`, `LoRa → LoRa Sniffer`, `LoRa → Meshtastic` & `LoRa → MeshCore`)

- **CAD Scanner:** `Up` / `Down` select hits (`Left` / `Right` or `Ctrl` page-scrolls), holding `Tab` freezes live updates (`[HOLD]`), and `Enter` opens CAD Actions (`Sniff Channel`, `CAD Region`, `CAD Timeout`, `Clear`, `Back`).
- **LoRa Sniffer:** `Up` / `Down` select packets (`Left` / `Right` or `Ctrl` page-scrolls), and `Enter` opens LoRa Sniffer Actions (`Packet Details`, `Toggle PCAP`, `Clear`, `Back`).
- **Meshtastic:** In **Live Chat**, type printable text directly, press `Tab` / `Shift+Tab` to cycle target channel or DM node, `Up` / `Down` scroll history, `Fn+Up` / `Fn+Down` recall sent messages, `Enter` transmits, and `Esc` goes back. In **Net Analysis**, `Left` / `Right` switch `[1/3]` Mesh Overview, `[2/3]` App Traffic, and `[3/3]` RF Links, while `Enter` opens Mesh Actions (`TX NodeInfo`, `TX Position`, `Reset Stats`, `Clear Nodes`, `Clear Traceroutes`).
- **MeshCore:** In **Live Chat**, type printable text directly, press `Tab` / `Shift+Tab` to cycle enabled channels and DM contacts, `Up` / `Down` scroll history, `Fn+Up` / `Fn+Down` recall sent messages, `Enter` transmits, and `Esc` goes back. In **Contacts**, `Enter` opens Contact Actions (`Chat DM`, `Trace Path`, `Details`, `Clear Path`, `Toggle Fav`, `Delete Contact`). In **Net Analysis**, `Left` / `Right` switch `[1/4]` Overview, `[2/4]` Traffic, `[3/4]` Util, and `[4/4]` Channels, while `Enter` opens MC Actions (`Send Advert`, `Discover Nodes`, `Save Contacts SD`, `Clear Contacts`, `Clear Chat`).

### Infrared (IR)

Uses ESP32-S3 RMT channels (TX default GPIO `44`, RX disabled `-1` by default, configurable via `.pins` / `[hardware_pins]`) (`src/ir/`, `src/ui/ir.rs`):

- **Read:** Captures mark/space pulse timings (16-entry capture ring), decodes `NEC`, `NECext`, `Samsung32`, and `RC5`, and supports **Resend** and **Save (.ir)** (saved as raw `.ir` files).
- **Send (`.ir`):** Opens the file explorer in `/sdcard/infrared` (falling back to `/storage/infrared` or `/`) to browse and transmit Flipper-style `.ir` files (parsed `NEC`/`NECext`/`Samsung32` or raw pulse data; `Ctrl+Enter` opens View/Rename/Delete, `R` refreshes).
- **Settings (`[ir]`):** Carrier frequency (`36`/`38`/`40`/`56` kHz), duty cycle (`25`/`33`/`50`%), repeat count (`1`/`2`/`3`/`5`), RX idle timeout (`8`/`12`/`20`/`30` ms), and RX polarity (`active_low`).

### GPS

Reads NMEA sentences over UART (configured via `GPS_bus.rx` and `gps_baud`, default `115200`) (`src/gps/`, `src/ui/gps.rs`):

- **NMEA Parser:** Validates checksums and parses `GGA`, `RMC`, `GSA`, and `GSV` across GPS, GLONASS, Galileo, BeiDou, and QZSS talkers.
- **Read Location & Record Track:** Displays live fix quality, coordinates, altitude, speed (km/h), course, HDOP, UTC time, and satellite counts, and logs valid fixes to `/sdcard/gps/track_N.csv` at configurable intervals (`1`/`2`/`5`/`10`/`30` s).

---

## Development & Diagnostic Tools

### BLE Pairing Debug Peripheral

`tools/ble_pairing_test.py` runs a Linux BlueZ GATT peripheral to validate temporary pairing flows and encrypted notifications against the Cardputer.

1. **Install Host Dependencies (Debian/Ubuntu):**
   ```sh
   sudo apt install bluez python3-dbus python3-gi
   ```

2. **Start Peripheral:**
   ```sh
   python3 tools/ble_pairing_test.py
   ```
   *Options:* `--adapter hci1`, `--name PairDbg`, `--interval 0.5`.

3. **Diagnostics & Workarounds:**
   - If D-Bus advertising registration fails on Linux 6.12 kernels with `Invalid Parameters (0x0d)`, use kernel 6.12.94+ or the diagnostic mgmt-advertising workaround:
     ```sh
     sudo "$(command -v python3)" tools/ble_pairing_test.py --mgmt-advertising
     ```
   - For controller-level ATT and pairing traces, attach `--btmon`:
     ```sh
     sudo env PATH="$PATH" "$(command -v python3)" tools/ble_pairing_test.py --mgmt-advertising --btmon
     ```

4. **Automated Unit Tests:**
   ```sh
   python3 tools/test_ble_pairing_test.py
   ```

### BLE Service UUID Database

A generated lookup table (`src/ble/service_uuid_db.rs`) provides human-readable names for assigned 16-bit and registered 128-bit GATT services from Nordic Semiconductor's Bluetooth Numbers Database snapshot (`tools/service_uuids.json`).

- **Regenerate table:** `python3 tools/transform_service_uuids.py`
- **Verify consistency:** `python3 tools/transform_service_uuids.py --check`

### RF Decoder Pack Compiler (`rfvm`)

`tools/compile_rf_pack.py` compiles declarative protocol definitions from `tools/rf_decoders.json` into compact binary bytecode packs for the CC1101 SD-offloaded micro-VM (`src/cc1101/rfvm.rs`):

- **Compile packs:** `python3 tools/compile_rf_pack.py` (writes `sdcard/decoders/live.pack` and `sdcard/decoders/detail.pack`)
- **Verify packs & test vectors:** `python3 tools/compile_rf_pack.py --verify` (checks pack structure, sorted `proto_id` index, sync with `tools/rf_decoders.json`, and runs all protocol test vectors through a reference VM)
- **Deploy to device:** Copy `sdcard/decoders/live.pack` and `sdcard/decoders/detail.pack` to `/sdcard/decoders/` on the microSD card.

---

## System & Memory Architecture

### Centralized Limits & Configuration Options

Compile-time capacities, validated setting choices, and application storage paths are defined in `src/constants.rs`:

- **BLE:** Tracks up to 64 devices and 8 service UUIDs per device. GATT discovery stores up to 32 services and 64 characteristics per device (96 combined GATT entries), and up to 16 bonds. BLE device names are limited to 24 bytes (default: `Cardputer`); connection timeout choices are 3, 5, and 10 seconds (default: 10), and scan interval choices are 100, 300, 500, and 1,000 ms.
- **Wi-Fi:** Tracks up to 64 devices, 16 associations, 32 probe requests, and 17 MAC filter entries. Channel-hop intervals are 100, 250, 500, and 1,000 ms, and dwell-extension choices are 0, 1, 3, and 5.
- **Scanner settings:** BLE and Wi-Fi RSSI filters are disabled or set to -90, -80, -70, -60, or -50 dBm; RSSI history retains 60 seconds. Packet dampening choices are 1, 2, 3, or 5 frames; scanner ordering refreshes lazily once per second.
- **Display settings:** Brightness choices are 10%–100% in 10% increments, and idle-dimming timeout choices are 10, 30, 60, and 180 seconds.
- **Storage paths:** Configuration, Wi-Fi profiles, and BLE bonds are stored under `/storage` (`/storage/config.toml`, `/storage/meshtastic.toml`, `/storage/meshcore.toml`, `/storage/wifi.toml`, and `/storage/bonds.toml` with backup `/storage/bonds.toml.bak`). Company databases are read from `/sdcard/company_oui.bin` and `/sdcard/company_sig.bin` (32-byte records including a 2-byte identifier), and SD-offloaded CC1101 protocol packs are read from `/sdcard/decoders/live.pack` and `/sdcard/decoders/detail.pack` (falling back to `/storage/decoders/`). Exports and captures are written under `/sdcard/ble_capture`, `/sdcard/ble_export`, `/sdcard/ble_logs`, `/sdcard/wifi_capture`, `/sdcard/nrf_capture`, `/sdcard/lora_capture`, `/sdcard/captures` (`.rfcap`), `/sdcard/sdr_capture`, `/sdcard/subghz`, `/sdcard/infrared`, and `/sdcard/gps`.

### Configuration (`/storage/config.toml`)

The firmware loads settings from `/storage/config.toml` at boot (creating it with defaults if missing). Any omitted keys fall back to their default values, and legacy flat keys (as well as legacy `[ble]` and `[ble_mitm]` sections) are still accepted when reading existing configs. Legacy `[meshtastic]` and `[meshcore]` sections in `/storage/config.toml` are automatically migrated to `/storage/meshtastic.toml` and `/storage/meshcore.toml` on load. Hardware module pin assignments under `[hardware_pins]` default to `-1` (disabled, except IR TX which defaults to GPIO `44`) and can be applied directly (without rebooting), tested via **Hardware Test**, or reset via **Reset** in the **Modules** menu.

Example `/storage/config.toml` (showing default values):

```toml
[ui]
ui_primary = 57083
ui_secondary = 8452
ui_accent = 16776
ui_accent2 = 16776
menu_font_size = "small"
terminal_font_size = "small"
status_bar_primary = 25807
status_bar_secondary = 8452
status_bar_accent = 64278
status_bar_font_size = "small"
status_bar_left = "clock"
status_bar_right = "battery"
unnamed7 = 0
unnamed8 = 0
unnamed9 = 0
unnamed10 = 0
highlight_1 = 1824
highlight_2 = 57344
highlight_3 = 58848
highlight_4 = 28
highlight_gray = 33840

[display]
channel_analyzer_decay = "medium"
display_brightness = 100
display_idle_dimming_timeout_seconds = 30

[led]
led_mode = "off"
led_color = 65535
led_brightness = 100

[wifi]
wifi_scanner_channel_mask = 8191
wifi_scanner_hop_interval_ms = 250
wifi_capture_channel_mask = 8191
wifi_capture_hop_interval_ms = 250
wifi_dwell_extension_count = 0
wifi_type_filter = 15
wifi_frame_type_filter = 15
wifi_scanner_eviction_strategy = "rssi"
wifi_scanner_entry_timeout_seconds = 5
wifi_mac_filter = "none"
wifi_station_mac = "none"
wifi_hostname = "cpa"
wifi_scan_mode = "passive"
wifi_regulatory_domain = "world"
wifi_oui_lookup = true
wifi_tx_power = "+20dBm"
wifi_scanner_sort = "name"
wifi_scanner_rssi_filter = "none"
wifi_scanner_dampening = 1

[ble_explorer]
mac = "none"
address_type = "public"
sort = "name"
filter = "all"
rssi_filter = "none"
dampening = 1
entry_timeout_seconds = 5
scan_mode = "active"
scan_interval_ms = 100
scan_type = "normal"
oui_lookup = true
sig_lookup = true
tx_power = "+20dBm"

[ble_discovery]
mac = "none"
address_type = "public"
sort = "name"
entry_timeout_seconds = 5
scan_interval_ms = 100
scan_type = "normal"
connection_timeout_seconds = 10
oui_lookup = true
sig_lookup = true
tx_power = "+20dBm"

[ble_server]
tx_power = "+20dBm"
adv_interval_ms = 0
adv_phy = "auto"
adv_channels = "auto"
mac = "none"
address_type = "public"

[ble_mirage]
address_mode = "cloned_target"
address_mac = "none"
tx_power = "+20dBm"
scan_type = "normal"
entry_timeout_seconds = 5
oui_lookup = true
sig_lookup = true

[ble_rssi_tracker]
scan_interval_ms = 100
scan_type = "normal"
tx_power = "+20dBm"

[ble_proxy]
log_enabled = true
mac_mode = "use_current"
connection_timeout_seconds = 10
tx_power = "+20dBm"
mac = "none"
address_type = "public"

[ble_gatt]
att_mtu = 247
connection_timeout_seconds = 10
tx_power = "+20dBm"
mac = "none"
address_type = "public"

[hardware_pins]
cc1101 = { sck = -1, miso = -1, mosi = -1, cs = -1, io0 = -1, io1 = -1, io2 = -1 }
nrf24 = { sck = -1, miso = -1, mosi = -1, cs = -1, io0 = -1, io1 = -1, io2 = -1 }
lora = { sck = -1, miso = -1, mosi = -1, cs = -1, io0 = -1, io1 = -1, io2 = -1 }
pn532 = { sck = -1, miso = -1, mosi = -1, cs = -1, io0 = -1, io1 = -1, io2 = -1 }
st25r = { sck = -1, miso = -1, mosi = -1, cs = -1, io0 = -1, io1 = -1, io2 = -1 }
gps = { rx = -1, tx = -1 }
gps_baud = 115200
uart = { rx = -1, tx = -1 }
ir = { rx = -1, tx = 44 }
i2c = { sda = -1, scl = -1 }
rf_tx = -1
rf_rx = -1
ibutton = -1
power_en = -1
cc1101_rf_switch = { mode = "none", sw0 = -1, sw1 = -1 }

[nrf24]
dwell_us = 200
hop_interval_ms = 80
channel_range = "ism80"
palette = "sdr"
peak_decay = "medium"
freq_display = "freq"
ble_sort = "name"
ble_filter = "all"
ble_dampening = 1
ble_entry_timeout_seconds = 5
ble_channels = "all"
ble_oui_lookup = true
ble_sig_lookup = true
ble_truncated_packets = false
ble_tracker_channel_mode = "hopping"

[sx1262]
band = "eu868"
custom_start_mhz = 868.000
custom_end_mhz = 869.000
dwell_us = 200
hop_interval_ms = 80
palette = "sdr"
peak_decay = "medium"
rx_gain = "boosted"
spectrum_rx_bw = "467khz"
rx_bw = "467khz"
quiet_mode = false
lora_freq_mhz = 868.100
lora_sf = 7
lora_bw = "125khz"
lora_cr = "4/5"
lora_sync_word = "private"
lora_invert_iq = false
lora_tx_power_dbm = 14
cad_region = "eu868"
cad_timeout_ms = 120
sniffer_pcap = false
scan_freq_mask = 31
scan_mod_mask = 63
scan_rx_bw_mask = 184
scan_sweep_mode = "round_robin"
scan_dwell_ms = 300
scan_dwell_ext_ms = 600
fsk_capture_mode = "raw"
fsk_bitrate_bps = 9600
scan_show_activity = true
sniff_freq_khz = 868100
sniff_modulation = "lora"
sniff_rx_bw = "467khz"

[cc1101]
band = "ism433"
dwell_us = 400
hop_interval_ms = 80
palette = "sdr"
peak_decay = "medium"
spectrum_rx_bw = "406"
spectrum_agc_preset = "normal"
rx_bw = "406"
modulation = "ask_ook"
agc_preset = "normal"
scan_freq_khz = 433920
scan_freq_mask = 1
scan_mod_mask = 1
scan_rx_bw_mask = 8
sweep_mode = "round_robin"
scan_dwell_ms = 300
scan_dwell_ext_ms = 600
scan_show_raw = true
capture_mode = "async_raw"
fifo_baud = 4800
sniff_freq_khz = 433920
sniff_modulation = "ask_ook"
sniff_rx_bw = "406"
decoder_mask = 33554431
auto_save = "off"
sd_decoders = true
beep_mode = "decoded"
beep_volume = 50

[ir]
carrier_khz = 38
duty_percent = 33
repeat_count = 1
rx_idle_ms = 12
rx_active_low = true

[sdr]
band = "ism24"
center_freq_mhz = 2442
sample_rate = "16"
rx_gain = "auto"
lpf_bw = "auto"
trigger_threshold_db = -35
trigger_mode = "peak_bin"
palette = "sdr"
peak_decay = "medium"

[wifi_csi]
view_mode = "motion_delta"
channel = 6
target_mode = "auto_active"
target_mac = "none"
keepalive = "10hz"
motion_threshold = 25
beep_enabled = true
beep_volume = 50
palette = "sdr"
peak_decay = "medium"
```

Meshtastic and MeshCore settings are stored in dedicated files on `/storage` (legacy `[meshtastic]` and `[meshcore]` sections inside `/storage/config.toml` are migrated automatically on load).

Example `/storage/meshtastic.toml`:

```toml
[meshtastic]
region = "eu_868"
preset = "long_fast"
role = "client"
freq_slot = 0
hop_limit = 3
tx_power_dbm = 22
ok_to_mqtt = false
use_gps = true
position_interval_secs = 120
node_long_name = "Cardputer"
node_short_name = "CPA"
node_id_override = 0
ch0_role = "primary"
ch0_name = ""
ch0_psk = "01"
```

Example `/storage/meshcore.toml`:

```toml
[meshcore]
radio_preset = "eu_uk_narrow"
custom_freq_khz = 869618
custom_sf = 8
custom_bw = "62.5"
custom_cr = "4/8"
role = "companion"
path_hash_mode = "1byte"
preamble_mode = "auto"
routing_mode = "auto"
auto_return_path = true
verify_signatures = true
advert_mode = "flood"
advert_interval_secs = 900
auto_add_mode = "all"
gps_enabled = false
sd_persist_contacts = true
region_scope = ""
tx_power_dbm = 14
duty_cycle_mode = "standard"
node_name = "CardputerADV"
private_key = ""
active_channel = 0
ch0_enabled = true
ch0_name = "Public"
ch0_key = "8b3387e9c5cdea6ac9e5edbaa115cd72"
# ch1_enabled .. ch7_key optional
```

The ESP32-S3 has no external PSRAM, requiring strict memory management to prevent heap fragmentation during extended scans and packet captures:

- **Contiguous Capture Rings (`src/packet_ring.rs`):** Radio packets are staged in fixed-size byte rings allocated as a single heap block on demand:
  | Capture Target | Ring Buffer Size | Max Queued Records | Max Packet Length |
  | :--- | :---: | :---: | :---: |
  | **BLE (HCI H4)** | 4 KiB | 64 | 260 bytes |
  | **Wi-Fi (802.11)** | 8 KiB | 128 | 2432 bytes |
  SD-card writer threads drain rings into a scratch buffer and flush PCAP records asynchronously without holding capture locks.
- **Drop Policy:** When buffers fill, incoming packets are dropped rather than reallocating memory. Dropped counts are logged to serial.
- **Static BLE Host Arena:** Scan and GATT host futures share a static 36 KiB arena (`RADIO_ARENA_SIZE` in `src/radio.rs`) since scan and GATT sessions are mutually exclusive.
- **Radio & Wi-Fi Worker Threads:** A persistent `radio-worker` coordinator (`src/radio/coordinator.rs`, default `RADIO_WORKER_STACK_SIZE` of 32 KiB for nested GATT discovery futures) supports per-job stack overrides—such as running the Wi-Fi promiscuous sniffer with a 16 KiB stack—while ARP scans execute on the dedicated Wi-Fi worker. Interactive GATT discovery supports up to 64 services and 128 characteristics per service, whereas background definition-scanner verification caps discovery at 32 services and 32 characteristics per service (`MAX_SCANNER_GATT_DISCOVERED_SERVICES` / `MAX_SCANNER_GATT_DISCOVERED_CHARACTERISTICS`).
- **Snapshot & Waterfall Lifetimes:** Large BLE scan/GATT snapshots (`SCAN_RESULTS`, `GATT_RESULTS`) and spectrum waterfall buffers (`NRF24`, `CC1101`, `SX1262`, `ESP Radio`, `Wi-Fi CSI`) are heap-allocated when their workflows start and released when stopped. BLE Explorer frees its `BleScanSnapshot` allocation when entering a device submenu (retaining up to two selected-device snapshots/raw payloads) and restarts a fresh scan on return; GATT pause/resume preserves discovery results. Spectrum/waterfall views render directly into the 4-bit indexed framebuffer instead of allocating a full `Rgb565` framebuffer. In **ESP Radio (SDR)** mode, the 64 KiB hardware MAC dump SRAM bank (`0x3FCD0000..0x3FCE0000`) is reserved exclusively after rebooting into SDR mode (and returned to normal heap otherwise), with a 16 KiB worker stack and preflight checks requiring at least 48 KiB free internal heap and a 20 KiB largest contiguous block.
- **BLE RX Queue:** The BLE HCI RX queue (`RX_PACKETS` in `src/ble/espidf.rs`) uses a custom atomic reference-counted heap allocation (`RxPacketQueue`, 48-packet capacity with a 16-slot control reserve) created while a BLE controller session is active and freed when the controller is deinitialized.
- **IRAM / SDK Configuration:** `sdkconfig.defaults` enables `CONFIG_ESP_WIFI_IRAM_OPT`, `CONFIG_ESP_WIFI_RX_IRAM_OPT`, `CONFIG_ESP_WIFI_CSI_ENABLED`, and `CONFIG_ESP_PHY_ENABLE_CERT_TEST` to support Wi-Fi CSI sensing and receive-only ESP Radio SDR capture.
- **Heap Diagnostics:** Detailed heap stats (`total_free`, `total_largest`, `internal_free`, `internal_largest`) are logged around radio operations to monitor memory health.
