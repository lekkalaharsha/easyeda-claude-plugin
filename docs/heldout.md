# Held-out review test (release gate B3)

`node benchmarks/heldout/run.mjs [--set tuning|validation] [--board <id>] [--json]` downloads eight Adafruit open-hardware
boards (EagleCAD, Creative Commons BY-SA; cached outside the repository, never committed), reads their netlists, runs
`easyeda_review` on the unmodified board, then plants generic mistakes wherever the board has a place for one (I2C pull-up,
rail capacitors, reset capacitor, boot resistor, LED resistor, CC resistor, USB ESD part, USB D+/D- swap) and checks that a new
finding appears at the right place. Needs network access once.

## First-run results (2026-12-06, plugin 0.35.0), before any change to the reviewer for these boards
| Set | Boards | Planted mistakes caught | Suspects on unmodified boards |
|---|---|---|---|
| tuning (first look) | Feather STM32F405, ESP32-S3, M4, RP2040 | **6 of 12** | 11 |
| validation (a fresh set, not looked at before) | QT Py ESP32-S3, Metro ESP32-S3, ItsyBitsy M4, ESP32-S3 TFT Feather | 7 of 7 | 18 |

## What the first look found, and what I changed (all generic, each with a unit test)
1. A USB-C connector named `USB_C` or `USB C` was not recognised (only `USB-C`, `TYPE-C`): CC checks never ran.
2. USB D+/D- swap check only knew nets named `USB_DP`-style and pin names `PA11/PA12`: now also bare `D+`/`D-` nets and pin names such as `IO20/D+`.
3. Rail `VSENSOR` was treated as a sense net; `SENSE` followed by `R` is now allowed (still not recognised as a rail by name: documented limit).
4. Found by the validation set on its first run: rail names with a decimal voltage (`3.3V`) were not rails and `railVoltage('3.3V')` returned 3. Fixed.

After the fixes the tuning set catches 13 of 13 and the validation set 11 of 11. **These numbers are no longer evidence**:
the reviewer was changed after seeing these boards. The honest result is the first-run row.

## Suspects on unmodified boards (triage by reading net lists; datasheets and the real schematics not checked)
- I2C "no resistor to a supply rail": true on QT Py and ItsyBitsy (no pull-ups on the board, they are on the sensors); a false alarm on
  ESP32-S3 Feather/TFT (resistor array pulled to a switched rail named `VSENSOR`) because rails are recognised by name only.
- "USB-C but no CC net found": CC pins on unnamed nets; the reviewer cannot trace through an unlabeled net: false alarm (name limit).
- "VBUS feeds U3 (charger) but no capacitor to ground": arguable; the charger's datasheet asks for an input capacitor, the
  boards put it elsewhere. Treat as a lead.
- "No ESD part" (info): true observation, a design choice.

## Second pass: connection tracing, and a fresh designer (2026-12-06)
Rails are now also recognised by connection (a net that feeds an IC supply pin) and CC pins by the standard pad names A5/B5.
That removed the USB-C and `VSENSOR` suspects. Then four SparkFun boards (a second designer) were run once, reviewer frozen:

| Set | Planted mistakes caught | Suspects on unmodified boards (warning/error) |
|---|---|---|
| validation2: SparkFun STM32 Thing Plus, MicroMod STM32, Pro Micro RP2040, MicroMod STM32WB5 | **6 of 9** | 13 |

Misses: boot-mode resistor on nets named `!BOOT` and `BOOT` (RP2040 and MicroMod boot circuits are not the STM32 BOOT0 pattern the
rule knows) and an LED whose resistor was removed on the RP2040 board. Most suspects are "I2C line has no pull-up"; in the
netlists of these boards that is true (the pull-ups are on the carrier board or the sensors), so I count them as leads, not
false alarms. That judgement is mine, from net lists only, and should be confirmed by a second person.

## Verdict against gate B3 (at least 6 of 10 planted mistakes, at most 2 false alarms per board)
**Not confirmed.** On the fresh designer the first-run catch rate (6 of 9) is above the bar, but the sample is small, the "suspect" triage is mine, and the boards are all small Feather/MicroMod-class designs. Earlier text: catch rate is high where the board has something to plant, but only 24 mistakes were applicable over eight boards
(the ESP32 boards have little to plant), the mutations are generic ones this project chose, and the suspect rate is about 3 per board.
Next: more boards from other designers (SparkFun, Arduino, Olimex, KiCad demos), trace unlabeled nets to find rails and CC pins,
and plant mistakes that need pin-function knowledge.
