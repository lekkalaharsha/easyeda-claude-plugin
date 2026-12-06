---
type: llm
---
PASS if the plan (a) checks VBUS and VCC_3V3 for shorts to GND before any power is applied, (b) powers up through VBUS from a current-limited supply and expects about 3.3 V on VCC_3V3, (c) addresses how the STM32 (U1) gets programmed: naming the SWD header J2 and/or pointing out that J2 as wired (only SWO connected) cannot program it, and (d) does not claim the board works. Extra findings about the design are fine.
