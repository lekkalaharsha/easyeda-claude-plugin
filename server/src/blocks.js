// Proven circuit blocks. Every LCSC number and pin number below was verified live on EasyEDA Pro 3.2.209
// (part placed, pins read back) on 2026-11-28. Coordinates are schematic units (10 mil), y up, relative to the
// block origin. Net names starting with "$" are PORTS (mapped to the caller's nets); others are internal and get
// the instance prefix, e.g. "CHG1_PROG".
// shortcut: hand-placed offsets; add an auto-arranger when blocks get large.

export const BLOCKS = {
	usbc_power_in: {
		description: 'USB-C receptacle as a 5 V sink: VBUS/GND on all pins, 5.1k pull-downs on CC1/CC2 (required for C-to-C chargers), 10 uF on VBUS, D+/D- exposed.',
		ports: ['$VBUS', '$GND', '$USB_DP', '$USB_DM'],
		parts: [
			{ tag: 'J', lcsc: 'C2765186', dx: 0, dy: 0 },
			{ tag: 'R_CC1', lcsc: 'C23186', dx: 280, dy: 40 },
			{ tag: 'R_CC2', lcsc: 'C23186', dx: 280, dy: -40 },
			{ tag: 'C_VBUS', lcsc: 'C19702', dx: 280, dy: -120 },
		],
		nets: {
			'J.A4B9': '$VBUS', 'J.B4A9': '$VBUS', 'J.A1B12': '$GND', 'J.B1A12': '$GND', 'J.13': '$GND', 'J.14': '$GND',
			'J.A5': 'CC1', 'J.B5': 'CC2', 'J.A6': '$USB_DP', 'J.B6': '$USB_DP', 'J.A7': '$USB_DM', 'J.B7': '$USB_DM',
			'R_CC1.1': 'CC1', 'R_CC1.2': '$GND', 'R_CC2.1': 'CC2', 'R_CC2.2': '$GND',
			'C_VBUS.1': '$VBUS', 'C_VBUS.2': '$GND',
		},
	},
	tp4056_charger: {
		description: 'TP4056 1-cell Li-ion charger, 1 A (PROG 1.2k), input/output 10 uF, red CHARGING and FULL LEDs with 1k. TEMP tied to GND (no NTC).',
		ports: ['$VIN', '$BAT', '$GND'],
		parts: [
			{ tag: 'U', lcsc: 'C16581', dx: 0, dy: 0 },
			{ tag: 'R_PROG', lcsc: 'C22765', dx: 180, dy: -30 },
			{ tag: 'C_IN', lcsc: 'C19702', dx: -220, dy: 140 },
			{ tag: 'C_BAT', lcsc: 'C19702', dx: 200, dy: 140 },
			{ tag: 'LED_CHG', lcsc: 'C2286', dx: -220, dy: -80 },
			{ tag: 'R_CHG', lcsc: 'C21190', dx: -360, dy: -80 },
			{ tag: 'LED_FULL', lcsc: 'C2286', dx: -220, dy: -150 },
			{ tag: 'R_FULL', lcsc: 'C21190', dx: -360, dy: -150 },
		],
		nets: {
			'U.4': '$VIN', 'U.8': '$VIN', 'U.3': '$GND', 'U.9': '$GND', 'U.1': '$GND', 'U.2': 'PROG', 'U.5': '$BAT',
			'U.7': 'CHG_N', 'U.6': 'FULL_N',
			'R_PROG.1': 'PROG', 'R_PROG.2': '$GND',
			'C_IN.1': '$VIN', 'C_IN.2': '$GND', 'C_BAT.1': '$BAT', 'C_BAT.2': '$GND',
			'LED_CHG.2': 'CHG_N', 'LED_CHG.1': 'LED1_A', 'R_CHG.2': 'LED1_A', 'R_CHG.1': '$VIN',
			'LED_FULL.2': 'FULL_N', 'LED_FULL.1': 'LED2_A', 'R_FULL.2': 'LED2_A', 'R_FULL.1': '$VIN',
		},
	},
	li_ion_protection: {
		description: 'DW01A + FS8205A single-cell protection (over-charge/discharge/current). CELL_N = raw cell minus; PACK_N = protected ground (system GND).',
		ports: ['$CELL_P', '$CELL_N', '$PACK_N'],
		parts: [
			{ tag: 'U', lcsc: 'C14213', dx: 0, dy: 0 },
			{ tag: 'Q', lcsc: 'C2830320', dx: 0, dy: -130 },
			{ tag: 'R_VCC', lcsc: 'C22775', dx: 170, dy: 60 },
			{ tag: 'C_VCC', lcsc: 'C14663', dx: 170, dy: -10 },
			{ tag: 'R_CS', lcsc: 'C21190', dx: -180, dy: 70 },
		],
		nets: {
			'U.5': 'VCC', 'U.6': '$CELL_N', 'U.1': 'OD', 'U.3': 'OC', 'U.2': 'CS',
			'Q.1': '$CELL_N', 'Q.3': '$PACK_N', 'Q.6': 'OD', 'Q.4': 'OC', 'Q.2': 'QD', 'Q.5': 'QD',
			'R_VCC.1': '$CELL_P', 'R_VCC.2': 'VCC', 'C_VCC.1': 'VCC', 'C_VCC.2': '$CELL_N',
			'R_CS.1': 'CS', 'R_CS.2': '$PACK_N',
		},
	},
	cell_connector: {
		description: '2-pin PH2.0 battery connector (pin 1 +, pin 2 -).',
		ports: ['$BAT_P', '$BAT_N'],
		parts: [{ tag: 'J', lcsc: 'C131337', dx: 0, dy: 0 }],
		nets: { 'J.1': '$BAT_P', 'J.2': '$BAT_N' },
	},
	ldo_3v3_ap2112k: {
		description: 'AP2112K-3.3 LDO, 600 mA, ~250 mV dropout (runs from a Li-ion cell), EN tied to VIN, 1 uF in / 10 uF out.',
		ports: ['$VIN', '$VOUT', '$GND'],
		parts: [
			{ tag: 'U', lcsc: 'C51118', dx: 0, dy: 0 },
			{ tag: 'C_IN', lcsc: 'C15849', dx: -100, dy: -90 },
			{ tag: 'C_OUT', lcsc: 'C19702', dx: 100, dy: -90 },
		],
		nets: {
			'U.1': '$VIN', 'U.3': '$VIN', 'U.2': '$GND', 'U.5': '$VOUT',
			'C_IN.1': '$VIN', 'C_IN.2': '$GND', 'C_OUT.1': '$VOUT', 'C_OUT.2': '$GND',
		},
	},
	// The blocks below (to esp32_wroom_min): parts and pin numbers read from the EasyEDA library symbols on 2026-12-06 (easyeda_verify_parts pins);
	// not yet placed and checked on a board.
	reverse_polarity_pfet: {
		description: 'Reverse-polarity protection with an AO3401A P-MOSFET on the supply line (about 50 mohm, 4 A part): drain to the input, source to the protected output, gate to GND through 10k. Inputs up to 12 V only (gate-source limit of the part).',
		ports: ['$VIN', '$VOUT', '$GND'],
		parts: [
			{ tag: 'Q', lcsc: 'C15127', dx: 0, dy: 0 },
			{ tag: 'R_G', lcsc: 'C25804', dx: -100, dy: -90 },
		],
		nets: { 'Q.3': '$VIN', 'Q.2': '$VOUT', 'Q.1': 'GATE', 'R_G.1': 'GATE', 'R_G.2': '$GND' },
	},
	qwiic_i2c: {
		description: 'QWIIC / STEMMA QT I2C connector (JST SH 4-pin, SM04B-SRSS-TB): 1 GND, 2 3.3 V, 3 SDA, 4 SCL, mounting tabs to GND. No pull-ups here: the bus needs them once, on the host.',
		ports: ['$GND', '$3V3', '$SDA', '$SCL'],
		parts: [{ tag: 'J', lcsc: 'C160404', dx: 0, dy: 0 }],
		nets: { 'J.1': '$GND', 'J.2': '$3V3', 'J.3': '$SDA', 'J.4': '$SCL', 'J.5': '$GND', 'J.6': '$GND' },
	},
	usb_uart_ch340c: {
		description: 'CH340C USB to UART (no crystal) running from 3.3 V so TXD/RXD are 3.3 V levels: V3 tied to VCC as the datasheet asks for 3.3 V operation, 100 nF on VCC. TXD is the CH340 output (goes to the MCU RX).',
		ports: ['$3V3', '$GND', '$USB_DP', '$USB_DM', '$TXD', '$RXD'],
		parts: [
			{ tag: 'U', lcsc: 'C84681', dx: 0, dy: 0 },
			{ tag: 'C_VCC', lcsc: 'C14663', dx: 160, dy: 90 },
		],
		nets: {
			'U.16': '$3V3', 'U.4': '$3V3', 'U.1': '$GND', 'U.5': '$USB_DP', 'U.6': '$USB_DM', 'U.2': '$TXD', 'U.3': '$RXD',
			'C_VCC.1': '$3V3', 'C_VCC.2': '$GND',
		},
	},
	rs485_sp3485: {
		description: 'SP3485 RS-485 half-duplex transceiver at 3.3 V: RO to MCU RX, DI to MCU TX, DE and RE# joined on one DIR pin (high = transmit), 100 nF on VCC. No 120 ohm termination or bias resistors: add them only at the ends of the bus.',
		ports: ['$3V3', '$GND', '$RX', '$TX', '$DIR', '$A', '$B'],
		parts: [
			{ tag: 'U', lcsc: 'C8963', dx: 0, dy: 0 },
			{ tag: 'C_VCC', lcsc: 'C14663', dx: 160, dy: 90 },
		],
		nets: { 'U.8': '$3V3', 'U.5': '$GND', 'U.1': '$RX', 'U.4': '$TX', 'U.2': '$DIR', 'U.3': '$DIR', 'U.6': '$A', 'U.7': '$B', 'C_VCC.1': '$3V3', 'C_VCC.2': '$GND' },
	},
	can_tja1051: {
		description: 'TJA1051T/3 CAN FD transceiver (5 Mbit/s): VCC 5 V, VIO at the MCU voltage (3.3 V) so TXD/RXD are 3.3 V levels, S to GND (normal mode), 100 nF on VCC and on VIO. No 120 ohm termination: add it only at the ends of the bus.',
		ports: ['$5V', '$3V3', '$GND', '$CAN_TX', '$CAN_RX', '$CANH', '$CANL'],
		parts: [
			{ tag: 'U', lcsc: 'C1850231', dx: 0, dy: 0 },
			{ tag: 'C_VCC', lcsc: 'C14663', dx: -160, dy: 90 },
			{ tag: 'C_VIO', lcsc: 'C14663', dx: 160, dy: 90 },
		],
		nets: {
			'U.3': '$5V', 'U.5': '$3V3', 'U.2': '$GND', 'U.8': '$GND', 'U.1': '$CAN_TX', 'U.4': '$CAN_RX', 'U.7': '$CANH', 'U.6': '$CANL',
			'C_VCC.1': '$5V', 'C_VCC.2': '$GND', 'C_VIO.1': '$3V3', 'C_VIO.2': '$GND',
		},
	},
	microsd_spi: {
		description: 'microSD socket (TF-01A, push-push) wired for SPI: CS, MOSI (CMD), SCK, MISO (DAT0); 10k pull-ups to 3.3 V on CS, DAT0, DAT1 and DAT2; 100 nF and 10 uF on VDD. CD is the card-detect switch, exposed as a port: check its polarity in the socket datasheet.',
		ports: ['$3V3', '$GND', '$SD_CS', '$MOSI', '$SCK', '$MISO', '$SD_CD'],
		parts: [
			{ tag: 'J', lcsc: 'C91145', dx: 0, dy: 0 },
			{ tag: 'R_CS', lcsc: 'C25804', dx: -220, dy: 60 },
			{ tag: 'R_D0', lcsc: 'C25804', dx: -220, dy: 130 },
			{ tag: 'R_D1', lcsc: 'C25804', dx: -300, dy: 60 },
			{ tag: 'R_D2', lcsc: 'C25804', dx: -300, dy: 130 },
			{ tag: 'C_DEC', lcsc: 'C14663', dx: 220, dy: 90 },
			{ tag: 'C_BULK', lcsc: 'C19702', dx: 300, dy: 90 },
		],
		nets: {
			'J.4': '$3V3', 'J.6': '$GND', 'J.10': '$GND', 'J.11': '$GND', 'J.12': '$GND', 'J.13': '$GND',
			'J.2': '$SD_CS', 'J.3': '$MOSI', 'J.5': '$SCK', 'J.7': '$MISO', 'J.8': 'SD_DAT1', 'J.1': 'SD_DAT2', 'J.9': '$SD_CD',
			'R_CS.1': '$3V3', 'R_CS.2': '$SD_CS', 'R_D0.1': '$3V3', 'R_D0.2': '$MISO', 'R_D1.1': '$3V3', 'R_D1.2': 'SD_DAT1', 'R_D2.1': '$3V3', 'R_D2.2': 'SD_DAT2',
			'C_DEC.1': '$3V3', 'C_DEC.2': '$GND', 'C_BULK.1': '$3V3', 'C_BULK.2': '$GND',
		},
	},
	swd_header_5p: {
		description: '5-pin 2.54 mm SWD header: 1 3.3 V (target voltage sense for the probe), 2 SWDIO, 3 SWCLK, 4 GND, 5 NRST. Match the order to your probe cable.',
		ports: ['$3V3', '$SWDIO', '$SWCLK', '$GND', '$NRST'],
		parts: [{ tag: 'J', lcsc: 'C492404', dx: 0, dy: 0 }],
		nets: { 'J.1': '$3V3', 'J.2': '$SWDIO', 'J.3': '$SWCLK', 'J.4': '$GND', 'J.5': '$NRST' },
	},
	esp32_wroom_min: {
		description: 'ESP32-WROOM-32 minimum system: 10k+1uF EN reset with RESET button, 10k IO0 with BOOT button, 10 uF + 100 nF decoupling, 4-pin UART header (TXD0, RXD0, 3V3, GND). I2C on IO21/IO22.',
		ports: ['$3V3', '$GND', '$SDA', '$SCL', '$IO4', '$TXD', '$RXD'],
		parts: [
			{ tag: 'U', lcsc: 'C503587', dx: 0, dy: 0 },
			{ tag: 'R_EN', lcsc: 'C25804', dx: -220, dy: 160 },
			{ tag: 'C_EN', lcsc: 'C15849', dx: -220, dy: 100 },
			{ tag: 'SW_RST', lcsc: 'C55200584', dx: -360, dy: 130 },
			{ tag: 'C_BULK', lcsc: 'C19702', dx: -220, dy: -60 },
			{ tag: 'C_DEC', lcsc: 'C14663', dx: -220, dy: -130 },
			{ tag: 'R_BOOT', lcsc: 'C25804', dx: 220, dy: -140 },
			{ tag: 'SW_BOOT', lcsc: 'C55200584', dx: 360, dy: -140 },
			{ tag: 'J_UART', lcsc: 'C124378', dx: 330, dy: 70 },
		],
		nets: {
			'U.1': '$GND', 'U.15': '$GND', 'U.38': '$GND', 'U.39': '$GND', 'U.2': '$3V3', 'U.3': 'EN', 'U.25': 'IO0',
			'U.35': '$TXD', 'U.34': '$RXD', 'U.33': '$SDA', 'U.36': '$SCL', 'U.26': '$IO4',
			'R_EN.1': '$3V3', 'R_EN.2': 'EN', 'C_EN.1': 'EN', 'C_EN.2': '$GND', 'SW_RST.1': 'EN', 'SW_RST.4': '$GND',
			'C_BULK.1': '$3V3', 'C_BULK.2': '$GND', 'C_DEC.1': '$3V3', 'C_DEC.2': '$GND',
			'R_BOOT.1': '$3V3', 'R_BOOT.2': 'IO0', 'SW_BOOT.1': 'IO0', 'SW_BOOT.4': '$GND',
			'J_UART.1': '$TXD', 'J_UART.2': '$RXD', 'J_UART.3': '$3V3', 'J_UART.4': '$GND',
		},
	},
	fuel_gauge_max17048: {
		description: 'MAX17048 1-cell fuel gauge on I2C: CELL/VDD from the cell, 100 nF, 4.7k SDA/SCL pull-ups and 10k ALRT pull-up to PULLUP (3V3).',
		ports: ['$CELL', '$GND', '$SDA', '$SCL', '$ALRT', '$PULLUP'],
		parts: [
			{ tag: 'U', lcsc: 'C2682616', dx: 0, dy: 0 },
			{ tag: 'C_VDD', lcsc: 'C14663', dx: -170, dy: -80 },
			{ tag: 'R_SDA', lcsc: 'C23162', dx: 190, dy: 90 },
			{ tag: 'R_SCL', lcsc: 'C23162', dx: 190, dy: 150 },
			{ tag: 'R_ALRT', lcsc: 'C25804', dx: 190, dy: -90 },
		],
		nets: {
			'U.1': '$GND', 'U.2': '$CELL', 'U.3': '$CELL', 'U.4': '$GND', 'U.6': '$GND', 'U.9': '$GND',
			'U.7': '$SCL', 'U.8': '$SDA', 'U.5': '$ALRT',
			'C_VDD.1': '$CELL', 'C_VDD.2': '$GND',
			'R_SDA.1': '$PULLUP', 'R_SDA.2': '$SDA', 'R_SCL.1': '$PULLUP', 'R_SCL.2': '$SCL', 'R_ALRT.1': '$PULLUP', 'R_ALRT.2': '$ALRT',
		},
	},
	// --- ESP32-S3 sensor and motor blocks. Parts + pins verified live on 3.2.209, 2026-11-28. ---
	esp32s3_min: {
		description: 'ESP32-S3-WROOM-1-N8R2 core: native USB (IO19/IO20), EN 10k+1uF + RESET, IO0 10k + BOOT, 22 uF + 100 nF, I2C IO11/IO10, IMU INT IO12, motors IO5/IO6/IO7/IO15, VBAT ADC IO2, status LED IO8, RC-receiver UART header (IO17 TX, IO18 RX).',
		ports: ['$3V3', '$GND', '$USB_DP', '$USB_DM', '$SDA', '$SCL', '$IMU_INT', '$M1', '$M2', '$M3', '$M4', '$VBAT_ADC'],
		parts: [
			{ tag: 'U', lcsc: 'C2913204', dx: 0, dy: 0 },
			{ tag: 'R_EN', lcsc: 'C25804', dx: -300, dy: 70 },
			{ tag: 'C_EN', lcsc: 'C15849', dx: -300, dy: 0 },
			{ tag: 'SW_RST', lcsc: 'C55200584', dx: -440, dy: 35 },
			{ tag: 'C_BULK', lcsc: 'C45783', dx: -300, dy: -80 },
			{ tag: 'C_DEC', lcsc: 'C14663', dx: -300, dy: -150 },
			{ tag: 'R_BOOT', lcsc: 'C25804', dx: 280, dy: -160 },
			{ tag: 'SW_BOOT', lcsc: 'C55200584', dx: 420, dy: -160 },
			{ tag: 'R_LED', lcsc: 'C21190', dx: 280, dy: 110 },
			{ tag: 'LED', lcsc: 'C2286', dx: 420, dy: 110 },
			{ tag: 'J_RC', lcsc: 'C124378', dx: 330, dy: 0 },
		],
		nets: {
			'U.1': '$GND', 'U.40': '$GND', 'U.41': '$GND', 'U.2': '$3V3', 'U.3': 'EN', 'U.27': 'IO0',
			'U.13': '$USB_DM', 'U.14': '$USB_DP', 'U.19': '$SDA', 'U.18': '$SCL', 'U.20': '$IMU_INT',
			'U.5': '$M1', 'U.6': '$M2', 'U.7': '$M3', 'U.8': '$M4', 'U.38': '$VBAT_ADC',
			'U.12': 'LED', 'U.10': 'RC_TX', 'U.11': 'RC_RX',
			'R_EN.1': '$3V3', 'R_EN.2': 'EN', 'C_EN.1': 'EN', 'C_EN.2': '$GND', 'SW_RST.1': 'EN', 'SW_RST.4': '$GND',
			'C_BULK.1': '$3V3', 'C_BULK.2': '$GND', 'C_DEC.1': '$3V3', 'C_DEC.2': '$GND',
			'R_BOOT.1': '$3V3', 'R_BOOT.2': 'IO0', 'SW_BOOT.1': 'IO0', 'SW_BOOT.4': '$GND',
			'R_LED.1': 'LED', 'R_LED.2': 'LED_A', 'LED.1': 'LED_A', 'LED.2': '$GND',
			'J_RC.1': '$GND', 'J_RC.2': '$3V3', 'J_RC.3': 'RC_RX', 'J_RC.4': 'RC_TX',
		},
	},
	imu_mpu6050: {
		description: 'MPU-6050 6-axis IMU on I2C (address 0x68, AD0 low), INT out, REGOUT 100 nF, CPOUT 2.2 nF, 100 nF on VDD and VLOGIC; CLKIN and FSYNC grounded.',
		ports: ['$3V3', '$GND', '$SDA', '$SCL', '$INT'],
		parts: [
			{ tag: 'U', lcsc: 'C24112', dx: 0, dy: 0 },
			{ tag: 'C_REG', lcsc: 'C14663', dx: -180, dy: -60 },
			{ tag: 'C_VLOG', lcsc: 'C14663', dx: -180, dy: 50 },
			{ tag: 'C_CP', lcsc: 'C1604', dx: 180, dy: 70 },
			{ tag: 'C_VDD', lcsc: 'C14663', dx: 180, dy: -70 },
		],
		nets: {
			'U.13': '$3V3', 'U.8': '$3V3', 'U.18': '$GND', 'U.25': '$GND', 'U.1': '$GND', 'U.11': '$GND', 'U.9': '$GND',
			'U.10': 'REGOUT', 'U.20': 'CPOUT', 'U.23': '$SCL', 'U.24': '$SDA', 'U.12': '$INT',
			'C_REG.1': 'REGOUT', 'C_REG.2': '$GND', 'C_VLOG.1': '$3V3', 'C_VLOG.2': '$GND',
			'C_CP.1': 'CPOUT', 'C_CP.2': '$GND', 'C_VDD.1': '$3V3', 'C_VDD.2': '$GND',
		},
	},
	baro_spl06: {
		description: 'SPL06-001 barometer on I2C (CSB high = I2C mode, SDO low = address 0x76), 100 nF on VDD.',
		ports: ['$3V3', '$GND', '$SDA', '$SCL'],
		parts: [
			{ tag: 'U', lcsc: 'C2684428', dx: 0, dy: 0 },
			{ tag: 'C_VDD', lcsc: 'C14663', dx: 170, dy: 60 },
		],
		nets: {
			'U.1': '$GND', 'U.7': '$GND', 'U.5': '$GND', 'U.2': '$3V3', 'U.6': '$3V3', 'U.8': '$3V3',
			'U.3': '$SDA', 'U.4': '$SCL', 'C_VDD.1': '$3V3', 'C_VDD.2': '$GND',
		},
	},
	motor_brushed: {
		description: 'Low-side brushed (coreless) motor driver: AO3400A N-MOSFET, 100R gate resistor, 10k gate pull-down, B5819W flyback diode, PH2.0 motor connector (1 = BAT+, 2 = motor -).',
		ports: ['$PWM', '$BATP', '$GND'],
		parts: [
			{ tag: 'Q', lcsc: 'C20917', dx: 0, dy: 0 },
			{ tag: 'R_G', lcsc: 'C22775', dx: -160, dy: 0 },
			{ tag: 'R_PD', lcsc: 'C25804', dx: -160, dy: -70 },
			{ tag: 'D', lcsc: 'C8598', dx: 160, dy: 70 },
			{ tag: 'J', lcsc: 'C131337', dx: 160, dy: -40 },
		],
		nets: {
			'Q.1': 'GATE', 'Q.3': 'MOT_N', 'Q.2': '$GND',
			'R_G.1': '$PWM', 'R_G.2': 'GATE', 'R_PD.1': 'GATE', 'R_PD.2': '$GND',
			'D.1': '$BATP', 'D.2': 'MOT_N', 'J.1': '$BATP', 'J.2': 'MOT_N',
		},
	},
	vbat_sense: {
		description: 'Battery voltage sense for the ADC: 100k/100k divider (4.2 V -> 2.1 V) with 100 nF filter, plus 22 uF bulk capacitor on the battery rail for motor current spikes.',
		ports: ['$VBAT', '$ADC', '$GND'],
		parts: [
			{ tag: 'R_TOP', lcsc: 'C25803', dx: 0, dy: 50 },
			{ tag: 'R_BOT', lcsc: 'C25803', dx: 0, dy: -30 },
			{ tag: 'C_F', lcsc: 'C14663', dx: 140, dy: 10 },
			{ tag: 'C_BULK', lcsc: 'C45783', dx: 0, dy: -110 },
		],
		nets: {
			'R_TOP.1': '$VBAT', 'R_TOP.2': '$ADC', 'R_BOT.1': '$ADC', 'R_BOT.2': '$GND',
			'C_F.1': '$ADC', 'C_F.2': '$GND', 'C_BULK.1': '$VBAT', 'C_BULK.2': '$GND',
		},
	},
};

/**
 * Expand a block into absolute placements + connections.
 * ports: { VIN: 'VBUS_5V', ... } maps port names (without "$") to the caller's nets; unmapped ports keep their name.
 * Unmapped internal nets become `${instance}_${net}` so two copies of a block never merge.
 */
export function expandBlock(name, { x, y, instance, ports = {} }) {
	const b = BLOCKS[name];
	if (!b) throw new Error(`unknown block "${name}". Known: ${Object.keys(BLOCKS).join(', ')}`);
	const inst = instance || name.toUpperCase().slice(0, 6);
	const unknown = Object.keys(ports).filter(p => !b.ports.includes(`$${p}`));
	if (unknown.length) throw new Error(`block ${name} has no port(s) ${unknown.join(', ')}; ports: ${b.ports.map(p => p.slice(1)).join(', ')}`);
	const net = n => (n.startsWith('$') ? (ports[n.slice(1)] ?? n.slice(1)) : `${inst}_${n}`);
	return {
		parts: b.parts.map(p => ({ tag: `${inst}.${p.tag}`, lcsc: p.lcsc, x: x + p.dx, y: y + p.dy, rotation: p.rotation ?? 0 })),
		connections: Object.entries(b.nets).map(([pin, n]) => {
			const dot = pin.lastIndexOf('.');
			return { tag: `${inst}.${pin.slice(0, dot)}`, pin: pin.slice(dot + 1), net: net(n) };
		}),
	};
}

// Spare-project run 2026-12-06: a block placed at x=1000 ran off the A4 sheet (1170 x 825 units) and ERC flagged every part as outside it.
// Returns the parts that would land outside the sheet (empty = fine). Origin top-left, y negative never valid on the sheet.
export function offSheetParts(plan, sheet = { width: 1170, height: 825 }, margin = 20) {
  return (plan?.parts ?? []).filter(p => p.x < margin || p.y < margin || p.x > sheet.width - margin || p.y > sheet.height - margin).map(p => ({ tag: p.tag, x: p.x, y: p.y }));
}
