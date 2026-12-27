# Foundry Bluetooth D20

A personal Foundry VTT v14 module that connects a GoDice d20 through browser Bluetooth and supplies physical results to native Foundry/D&D5e rolls.

## In-world interface

The module does not create a persistent canvas popup. Open **Game Settings → Foundry Bluetooth D20** to access:

- **Connect** — opens the browser's Bluetooth pairing chooser.
- **Disconnect** — ends the GoDice connection.
- **Status** — shows connected/disconnected and current activity.
- **Initiative bypass** — when checked, initiative uses Foundry's digital roll rather than requiring a physical roll.
- **Configure GoDice** — opens a resizable, minimizable, closable Foundry application window for LED effects.

## LED effects editor

Choose a roll type from the dropdown to edit that profile. Each profile supports animation style, duration/timing, and up to seven colors. Each color has a native color picker and an adjacent remove control. Add colors and press **Save** to persist the profile locally for this Foundry client. Close the editor with its title-bar X when finished.

Profiles include requested roll, attack, ability check, saving throw, skill check, perception, initiative, death save, advantage, disadvantage, natural 20, and natural 1.

The GoDice firmware exposes LED color and pulse controls; some animation styles (such as fade and rainbow cycling) are approximations built from those available commands.

## Roll flow

- A native D&D5e roll requests the physical d20 when GoDice is connected and native physical rolls are enabled.
- A private chat card describes the pending roll (for example, an attack or perception check) and includes **Foundry roll** as a digital fallback.
- Rolling the physical die fulfills the pending native roll; the private request card is removed, and the system's normal roll card/calculation/modifiers are retained.
- For advantage/disadvantage, each required physical d20 is requested in turn and dnd5e applies its keep-high/keep-low calculation.
- A physical d20 rolled when no request is pending is posted to chat as a custom GoDice d20 roll.
- Requests time out after two minutes and fall back to Foundry's digital dice. Disconnect also resolves waiting rolls digitally.

This module substitutes physical results for d20 terms only; damage dice and other formula dice continue to roll through Foundry normally.

## Requirements

- Foundry VTT v14 (served through HTTPS; Forge qualifies).
- D&D5e system 6.x recommended.
- Chrome or Microsoft Edge with Web Bluetooth support.
- A charged GoDice d20.

## Install for testing

1. Install the module folder in Foundry (or use the workflow ZIP artifact).
2. Enable **Foundry Bluetooth Dice** in the world.
3. Open **Game Settings → Foundry Bluetooth D20**.
4. Click **Connect** and choose your GoDice in the browser Bluetooth picker.
5. Open **Configure GoDice** to set and save your LED profiles.
6. Click an ordinary D&D5e attack, check, save, perception, or death-save roll and fulfill the private request by rolling your physical die.

Bluetooth pairing requires a secure context and an explicit user gesture; the Connect button calls the pairing API directly from its click handler.

## Personal-use note

The GoDice JavaScript API is bundled locally in this personal-use repository to avoid the MIME/loading issue encountered when retrieving it at runtime. The upstream API has a separate restrictive license; this repository is for private personal use and is not intended for public redistribution or production deployment.

## Validation / remaining runtime testing

JavaScript syntax and the module manifest are checked by GitHub Actions. Physical Bluetooth behavior, chat-card interactions, and dnd5e roll contexts require testing in the actual Foundry world/browser.

## Upstream

- [GoDice JavaScript API](https://github.com/ParticulaCode/GoDiceJavaScriptAPI)
- [Official Foundry GoDice module](https://github.com/ParticulaCode/FoundryVTT-GoDice)
