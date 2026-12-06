---
name: datasheet-check
description: Use when checking an EasyEDA schematic against component datasheets - "check against the datasheet", "is this wired right", reviewing an IC's application circuit, pin functions, or required external parts. Not for checking whether a library symbol/footprint itself is right (use custom-part-verification).
---

# Datasheet check

For each IC (skip passives):
1. Get its pins and nets: `easyeda_schematic_get_pins` / `easyeda_schematic_nets`. Get the LCSC number from `easyeda_schematic_components`.
2. Read the datasheet if the user gave it or it can be fetched (LCSC product page links the PDF). If you can't read it, say
   which facts come from memory and mark them "verify".
3. Compare pin by pin with the datasheet's **typical application circuit**:
   - every power/ground pin connected (including exposed pad / EP),
   - required external parts present with the right values (program/feedback resistors, bootstrap caps, crystal load caps),
   - enable/reset/boot pins pulled to a defined level (ESP32: EN RC 10k/1uF, IO0 pull-up + boot button),
   - open-drain outputs have pull-ups (I2C SDA/SCL 2.2-10k, CHRG/STDBY status pins),
   - address/config pins strapped to the intended value (I2C address conflicts!),
   - absolute maximum ratings not exceeded by any net voltage.
   For a full pin table copied from the datasheet use `easyeda_check_pinout` (it lists mismatched, missing and unlisted pins); use `easyeda_calc` for load capacitors (`crystal_caps`), feedback dividers and LED resistors.
4. Report: `Ref | Pin | Found | Datasheet says | Fix`, plus a list of facts you could not verify.

**Done when** every IC in scope has had its pins and required external parts compared with its datasheet, and each mismatch or unverifiable fact is in the report.
