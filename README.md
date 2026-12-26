# Foundry Bluetooth Dice

A personal experimental Foundry VTT module for connecting a GoDice d20 directly through browser Bluetooth—without the GoDice phone connector or WebSocket relay.

## Current milestone: direct connection smoke test

The initial prototype provides:
- A compact floating control panel.
- Browser Bluetooth device picker for GoDice.
- d20 mode selection.
- LED feedback on connection and roll start.
- Captures stable physical d20 outcomes and displays the last result.

**This milestone does not yet inject physical results into Foundry's native Roll / D&D5e workflow.** Native roll fulfillment is the next milestone after direct connection and roll detection are verified.

## Requirements

- Foundry VTT v14, served through HTTPS (Forge is HTTPS).
- Chrome or Microsoft Edge with Web Bluetooth support.
- GoDice charged and available for Bluetooth pairing.
- A user-initiated Bluetooth connection from the panel.

## Install for testing

1. Place the module folder in your Foundry `Data/modules/foundry-bluetooth-dice` directory (or install from a release manifest once a release is published).
2. Enable **Foundry Bluetooth Dice** in the world.
3. The panel appears near the bottom-right of the screen.
4. Click **Connect d20** and choose your GoDice from the browser Bluetooth picker.
5. Roll the die and verify the physical result is displayed.

The module loads the GoDice JavaScript API from the upstream project's raw GitHub source at runtime. The API is not copied into this repository.

## Browser caveats

Bluetooth pairing requires a secure context and an explicit user gesture. The connect call is made from the panel button click. Browser permission/device selection may need to be repeated after browser or device changes.

## Licensing note

This module's original code is intended for personal, non-commercial experimentation. The upstream GoDice JavaScript API is governed by Particula Ltd.'s separate API License Agreement, which is restrictive and does not grant redistribution or public production deployment rights. See [the upstream API license](https://github.com/ParticulaCode/GoDiceJavaScriptAPI/blob/main/LICENSE.md). Do not bundle or redistribute that API. This repository does not include it.

## Roadmap

- [x] Initial module scaffold and Bluetooth panel.
- [x] Direct Bluetooth connection request and d20 setup.
- [x] Capture/display physical stable-roll values.
- [ ] Verify prototype against the actual GoDice hardware and Foundry browser.
- [ ] Native Foundry roll fulfillment (d20 checks, attacks, saves, initiative).
- [ ] LED feedback tied to pending Foundry rolls.
- [ ] Reconnection handling, settings, and polish.

## Upstream

- [GoDice JavaScript API](https://github.com/ParticulaCode/GoDiceJavaScriptAPI)
- [Official Foundry GoDice module](https://github.com/ParticulaCode/FoundryVTT-GoDice)
