# Foundry Bluetooth D20

A Foundry VTT module that connects a GoDice Bluetooth d20 and routes its physical results into native Foundry rolls. Built and verified for Foundry VTT v14 with the D&D5e system 6.x.

[![Validate](https://github.com/mattswymer/Foundry-Bluetooth-Dice/actions/workflows/validate.yml/badge.svg?branch=main)](https://github.com/mattswymer/Foundry-Bluetooth-Dice/actions/workflows/validate.yml)
[![Latest release](https://img.shields.io/github/v/release/mattswymer/Foundry-Bluetooth-Dice)](https://github.com/mattswymer/Foundry-Bluetooth-Dice/releases/latest)

## Features

- Native d20 fulfillment for D&D5e attack rolls, ability checks, skill checks, saving throws, perception, and death saves.
- Private pending-roll card with contextual label and a digital Foundry fallback.
- Sequential physical rolls for advantage and disadvantage; dnd5e retains its normal keep-high/keep-low logic.
- Initiative bypass to use digital dice instead of requiring a physical roll.
- Standalone physical d20 rolls posted to chat when no Foundry request is pending.
- Configurable LED profiles for roll requests, confirmations, advantage/disadvantage, natural 20, and natural 1.
- Connection status and battery-level display.

## Requirements

- Foundry VTT v14; D&D5e system 6.x
- Chrome or Microsoft Edge with Web Bluetooth support
- Foundry served in a secure browser context (HTTPS; The Forge qualifies)
- GoDice d20

## Install and update

### Install from the manifest

1. In Foundry, open **Setup → Add-on Modules → Install Module**.
2. Paste this into the **Manifest URL** field: `https://github.com/mattswymer/Foundry-Bluetooth-Dice/releases/latest/download/module.json`
3. Click **Install** and enable **Foundry Bluetooth Dice** in your world.

For updates, use Foundry's module update workflow. The manifest URL remains stable and resolves to the latest stable release.

### Configure and connect

1. Open **Game Settings → Foundry Bluetooth D20 → Configure**.
2. Click **Connect** and select your GoDice from the browser Bluetooth chooser.
3. Open **Configure GoDice** to customize and save LED profiles.
4. Make a native D&D5e d20 roll. The private request card identifies the roll and offers **Foundry roll** as a fallback.
5. Roll the physical die. Its result fulfills the native roll with normal dnd5e modifiers and chat-card handling.

Bluetooth pairing requires a secure browser context and direct user gesture; the pairing API is invoked by the Connect button.

## LED profiles

The editor supports Roll Request, Confirmed Roll, Advantage, Disadvantage, Natural 20, and Natural 1. Each profile supports animation, duration, and up to seven colors. Fade and rainbow cycling are software-driven approximations of the GoDice firmware's LED commands.

## Roll behavior and fallback

- Physical results substitute for d20 terms only. Damage dice and other formula dice remain native Foundry rolls.
- Advantage/disadvantage requests the required physical dice sequentially.
- Requests time out after two minutes and resolve with digital dice.
- Disconnecting resolves pending requests digitally.
- A physical roll without a pending request is posted as a standalone GoDice d20 result.

## Troubleshooting

- **Connect is unavailable:** wait for API-ready status, confirm Chrome/Edge and HTTPS, then reopen settings.
- **Bluetooth chooser does not appear:** click Connect directly; pairing requires a user gesture.
- **A roll is waiting:** roll the die or click **Foundry roll** on the private card.
- **Settings are missing:** ensure the module is enabled in the active world and inspect the browser console.

## Development and validation

GitHub Actions checks JavaScript syntax and manifest metadata. Bluetooth, chat integration, and dnd5e roll-context validation require Foundry and a physical die. Release automation is tag-driven (`vX.Y.Z`) and packages the manifest and ZIP as GitHub Release assets.

## Licensing and third-party components

Original project code is licensed under the MIT License; see [LICENSE](LICENSE). The bundled GoDice JavaScript API originates from [ParticulaCode/GoDiceJavaScriptAPI](https://github.com/ParticulaCode/GoDiceJavaScriptAPI). Its upstream repository currently provides no explicit license file. The API is a separate third-party component and is not covered by this project's MIT license. Redistribution permission should be confirmed with the upstream owner before public release.

## Acknowledgments

- [GoDice JavaScript API](https://github.com/ParticulaCode/GoDiceJavaScriptAPI)
- [Official Foundry GoDice module](https://github.com/ParticulaCode/FoundryVTT-GoDice)
