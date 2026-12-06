---
name: mcu-pinout
description: Use when assigning microcontroller pins in an EasyEDA design (ESP32, ESP32-S3, STM32, RP2040...), checking an existing MCU pin map, or generating firmware pin definitions (pins.h / PlatformIO) from the schematic.
---

# MCU pin map

1. Find the MCU's `primitiveId` with `easyeda_schematic_components`, then read its pins and nets (`easyeda_schematic_get_pins`, `easyeda_schematic_nets`). Wire by the pin NAMES the symbol reports (PA9, PB6...), never by pin numbers from memory: LQFP-64 and LQFP-100 versions of the same chip number their pins differently.
2. Assign / check against the MCU's rules:
   - **ESP32-S3**: strapping pins GPIO0, 3, 45, 46 (keep free or only weak loads); GPIO19/20 = native USB D-/D+;
     GPIO26-32 used by flash, GPIO33-37 by octal PSRAM on R8/N8R8 modules: don't use; ADC2 unusable while Wi-Fi is on, use ADC1 (GPIO1-10) for battery sense.
   - **ESP32 (classic)**: strapping 0, 2, 5, 12, 15; GPIO6-11 flash; 34-39 input-only, no pull-ups; ADC2 not with Wi-Fi.
   - **STM32F405/F407 for PX4**: the PX4 omnibus-f4sd target is the reference for an F405 pin map; check it against the PX4 source before copying. F405 USARTs cannot invert, so SBUS needs an external inverter (or use CRSF/PPM). VCAP1/VCAP2 need 2.2 uF each to GND; HSE crystal 8 MHz.
   - **STM32H743 (LQFP-100) for PX4**: use the PX4 `boards/matek/h743-slim` files (`board.h`, `board_config.h`, `spi.cpp`, `timer_config.cpp`, `i2c.cpp`) as the reference and say which source file each pin comes from. VCAP1/VCAP2 2.2 uF; no VDD33USB pin on this package; USB OTG_FS is PA11/PA12 (full speed); the H7 UARTs can invert, so SBUS needs no external inverter; PA15 and PB3/PB4 are JTAG pins at reset (a buzzer base on PA15 needs a pull-down).
   - **STM32**: BOOT0 pulled low (10k) for normal boot; keep SWDIO/SWCLK (PA13/PA14) for the debugger; only "FT" pins are 5 V-tolerant; check the alternate-function table.
   - **RP2040**: no pin is 5 V-tolerant; needs external QSPI flash and a 12 MHz crystal; ADC on GPIO26-29 only.
   - **ESP32-C3 / C6 / H2**: the boot strap is GPIO9 (not GPIO0); GPIO2 and GPIO8 are also straps (C3: native USB D-/D+ on GPIO18/19; C6: GPIO12/13); GPIO0/1 carry the 32 kHz crystal on some modules. Read the module datasheet's strapping table.
   - **nRF52840**: native USB on dedicated pins; P0.09/P0.10 are NFC by default (set them to GPIO in firmware if used); needs the DC/DC inductors and a 32 MHz crystal as in the reference design.
   - **STM32G0 / G4 / L4**: some parts have no BOOT0 pin (an option bit instead), USB-C CC lines may be the chip's own (UCPD: no external 5.1 k); check the exact part's datasheet before applying the F4/H7 rules above.
   - **Others**: datasheet alternate-function table, boot pins, 5 V tolerance.
   - PWM for motors on pins with LEDC/timer channels; I2C on any GPIO (ESP32) but keep SDA/SCL together; UART0 free for flashing/logs.
   Check the symbol itself with `easyeda_check_pinout` against the datasheet's pin table before trusting its pin numbers.
3. Output the table `Function | Net | GPIO | Notes` and, when asked, a firmware header generated from the **nets actually in the schematic**:
4. For another tool or the firmware plugin, `easyeda_board_manifest` writes `board-manifest.json` (MCU signal pins with nets, rails, buses, programming interface). It describes the board; it generates no firmware.
   ```c
   // pins.h - generated from <project> schematic
   #define PIN_I2C_SDA   8
   #define PIN_MOTOR1    4
   ```
   Never invent a pin that isn't wired; mark unconnected functions as TODO. Say which rules above you could only check from memory.

**Done when** every wired MCU pin is in the pin map with its net and function, strapping and reserved pins are checked, and the firmware definitions match the schematic.
