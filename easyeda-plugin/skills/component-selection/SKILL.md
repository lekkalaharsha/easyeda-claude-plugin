---
name: component-selection
description: Use when choosing or replacing a part for an EasyEDA design (regulator, MOSFET, connector, sensor, passives), or when the user asks "which part should I use", "find an LCSC part", "is this part OK / in stock". Not for auditing a part that is already placed (use custom-part-verification).
---

# Choosing parts (LCSC / JLCPCB)

1. Write the requirement first: function, voltage/current with margin (parts >= 1.5x the worst case; caps >= 2x the rail),
   package the user can assemble (0603 minimum for hand soldering, 0402 only for JLC assembly), temperature range.
2. Find candidates with `easyeda_find_part` (part number + package, or an LCSC number; several parts at once: the part-finder agent). Never use an LCSC number from memory without a tool confirming it.
   - `found`: use the top candidate unless it carries a `warning`.
   - `warning: unofficial library entry` (C99... numbers, no manufacturer/class/datasheet; seen live for IST8310 and TF-01A): pick the real LCSC part listed next to it.
   - `warning: discontinued` (LCSC marks it "停产"; seen live on QMC5883L C976032): prefer an active variant (e.g. the `-TR` part) or another part, and tell the user.
   - `only-alternatives`: there is NO exact match; an alternative is a different part (memory, pins, package). Show the differences and let the user choose.
   - `not-found` for several common parts at once (seen live: STM32F405RGT6, ICM-42688-P, BMI088 all missing): EasyEDA Pro is probably in **offline mode with a local library**. Ask the user to switch to online mode and reconnect, then search again. Online, the same parts were found at once.
   - Not in the library: the part-finder agent searches lcsc.com / jlcpcb.com for the LCSC number and re-checks it in EasyEDA. A part that exists online but not in EasyEDA is `online-only`: put a red note on the sheet where it belongs with `easyeda_schematic_add_note` (`<Ref> <MPN>: not in EasyEDA library - LCSC <C#> <url>, place by hand`) and list it in the report.
   Pick by exact LCSC number (`Cxxxxx`). Prefer JLC **basic** parts (no extra assembly fee), then extended parts.
3. `easyeda_verify_parts` with every candidate (at most 12 LCSC numbers per call: batch them). Reject any that is: not found, discontinued, the wrong type
   (seen live: a number guessed as N-MOSFET was a P-MOSFET), or whose pin names don't match the plan (real pins: `pins: true` on EasyEDA 3.2; on 4.1 place the part and use `easyeda_schematic_get_pins`).
4. Check the datasheet for what the library doesn't show (datasheet-check skill): absolute maximums, Vgs(th) at the gate drive
   you have, LDO dropout at the load current, MLCC DC-bias derating (a 10 uF 0603 at 5 V is ~4 uF).
5. Never claim stock or price you didn't get from a tool; say "verify on lcsc.com" instead.

To change a part that is already placed, use `easyeda_schematic_replace_part` (checkpoint first), not a property edit.

Report as: `Ref | LCSC # | Part | Why | Basic/Extended | Risk`.

**Done when** each chosen part has an LCSC number checked with `easyeda_verify_parts`, a stated reason, its basic/extended class and its risks, and nothing was substituted without the user saying yes.
