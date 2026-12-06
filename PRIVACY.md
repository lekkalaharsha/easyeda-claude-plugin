# Privacy

- The plugin runs on your computer. The bridge listens on `127.0.0.1` only and is protected by a pairing code stored on your disk.
- **Your design data goes to the model.** Whatever Claude Code reads from EasyEDA (parts, nets, PCB data, checkpoints it summarises) is sent to the model provider you use with Claude Code, under that provider's terms. Do not use the plugin on designs you may not share with it.
- The plugin itself sends nothing anywhere else. Part lookups use EasyEDA's own library; the part-finder agent may read lcsc.com and jlcpcb.com pages with a part number only.
- Local files: `~/easyeda-backups` (checkpoints, router files), `~/.easyeda-bridge.log` (sanitised), `~/.easyeda-bridge-pairing` (the code). Delete them any time.
- External programs the plugin can call (FreeRouting) are run locally and never bundled.
