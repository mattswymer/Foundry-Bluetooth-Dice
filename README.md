# Foundry Bluetooth Dice

A personal Foundry VTT v14 module that connects a GoDice d20 directly through browser Bluetooth and supplies physical results to native Foundry/D&D5e d20 rolls.

## Features

- Floating Bluetooth dice panel with connect/disconnect controls and last-result display.
- Native Foundry/D&D5e d20 integration: when enabled and a GoDice is connected, the physical d20 result is used by the system's existing roll calculation and chat workflow.
- Covers standard D&D5e d20 roll flows such as attacks, ability and skill checks, saving throws, initiative, and death saves, including advantage/disadvantage (roll the physical die for each d20 needed).
- FIFO queue for overlapping requests so a physical result is assigned to only one pending d20.
- LED feedback for connection and pending rolls.
- Per-roll-type LED profiles with a floating editor: animation (none/blink/fade/pulse/rainbow), transition duration, and up to seven editable colors per profile. Profiles are saved locally for the Foundry client.
- Toggle **Native d20: ON/OFF** in the panel. OFF, or when no die is connected, Foundry uses its normal random d20.
- **Initiative bypass: ON/OFF** independently chooses whether initiative is routed to Foundry digital dice (ON, default) or GoDice when connected (OFF). The bypass is designed to avoid making the GM roll a physical die for every NPC in bulk initiative.
- Pending physical rolls time out after two minutes and fall back to Foundry digital dice instead of aborting the originating roll. Disconnect also resolves queued requests digitally. The panel stays available during API loading and includes a Retry API button.
- Stable and tilted-settle readings can fulfill physical requests (tilted readings are currently accepted).

This integration is experimental and must be tested in the user's Foundry world/browser. It currently substitutes physical results for d20 terms only; other dice used for damage or other formulas continue to roll through Foundry normally.

## Requirements

- Foundry VTT v14, served through HTTPS (Forge is HTTPS).
- D&D5e system 6.x recommended.
- Chrome or Microsoft Edge with Web Bluetooth support.
- GoDice d20 charged and available for Bluetooth pairing.
- A user-initiated Bluetooth connection from the panel.

## Install for testing

1. Install the module folder in Foundry (or use the workflow ZIP artifact).
2. Enable **Foundry Bluetooth Dice** in the world.
3. The panel appears near the bottom-right of the screen.
4. Click **Connect d20** and choose the GoDice from the browser Bluetooth picker.
5. Leave **Native d20: ON**.
6. Click a normal D&D5e ability check, save, attack, initiative, or death-save roll. Foundry should wait for the physical die to settle, then complete the normal roll and chat card using that face value and the system's modifiers.
7. For advantage/disadvantage, roll the physical d20 once for each displayed die. Foundry applies keep-high/keep-low normally.
8. Use **Native d20: OFF** to return to Foundry's random d20 rolls without disconnecting the die.

## Browser caveats

Bluetooth pairing requires a secure context and an explicit user gesture. The connect call is made from the panel button click. Browser permission/device selection may need to be repeated after browser or device changes.

## Personal-use note

The GoDice JavaScript API is bundled locally in this personal-use repository to avoid the MIME/loading issue encountered when retrieving it at runtime. The upstream API has a separate restrictive license; this repository is for the user's private personal use and is not intended for public redistribution or production deployment.

## Roadmap

- [x] Initial module scaffold and Bluetooth panel.
- [x] Direct Bluetooth connection request and d20 setup.
- [x] Capture/display physical stable-roll values.
- [x] Fulfill native Foundry/D&D5e d20 rolls using GoDice values.
- [ ] Test native attack/check/save/initiative/death-save flows in the actual Foundry world.
- [ ] Expand physical-die support beyond d20 where compatible hardware is available.
- [ ] Reconnection handling and additional settings.

## Upstream

- [GoDice JavaScript API](https://github.com/ParticulaCode/GoDiceJavaScriptAPI)
- [Official Foundry GoDice module](https://github.com/ParticulaCode/FoundryVTT-GoDice)
