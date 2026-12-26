# Foundry Bluetooth Dice

A personal Foundry VTT v14 module connecting a GoDice d20 through browser Bluetooth and supplying physical results to native Foundry/D&D5e d20 rolls.

## Features

- Configure the GoDice in Foundry **Settings → Configure GoDice**; the floating panel is removed.
- Connection state and reported battery level, plus connect/disconnect controls.
- Independent LED preferences for Straight Roll, Advantage, Disadvantage, Expecting Roll, Registered Result, Natural 20, Natural 1, and Error/Reroll.
- Each event supports one to four selectable colors, flashing on/off, and adjustable flash interval. Use one color for a steady or pulsing single-color effect or multiple colors for a rainbow cycle.
- Native D&D5e d20 roll integration. Physical results flow through the system's native modifiers and chat cards.
- Private waiting chat card while a physical check is pending, with progress counter, **Use Foundry Roll**, and **Cancel** actions.
- Advantage/disadvantage waits for the term's required physical d20 results and lets D&D5e keep-high/keep-low logic determine the final value.
- Physical requests are serialized to avoid assigning one die result to multiple pending rolls; requests time out after two minutes.

## Requirements

- Foundry VTT v14, HTTPS (Forge is HTTPS).
- D&D5e system 6.x.
- Chrome or Edge with Web Bluetooth.
- GoDice d20 and user-initiated Bluetooth pairing.

## Test

1. Enable the module in the world.
2. Open **Settings → Configure GoDice** and connect the die.
3. Check connection and battery status; configure event colors/flash behavior and save.
4. Initiate an ability check, save, attack, initiative, or death save in D&D5e.
5. The private waiting card shows how many physical rolls are required and received. Roll the die the requested number of times. Use Foundry Roll to fall back, or Cancel to abandon the physical request.
6. For advantage/disadvantage, D&D5e applies its normal keep-high/keep-low calculation after the physical results arrive.

## Browser caveats

Bluetooth pairing requires a secure context and explicit user activation. Battery reporting depends on the GoDice firmware responding to its battery request. Test roll flows in the actual world/browser; the integration is experimental.

## Personal-use note

The GoDice JavaScript API is bundled locally to avoid the runtime MIME/loading issue. The upstream API has a separate restrictive license; this repository is intended for private personal use, not public redistribution or production deployment.

## Upstream

- [GoDice JavaScript API](https://github.com/ParticulaCode/GoDiceJavaScriptAPI)
- [Official Foundry GoDice module](https://github.com/ParticulaCode/FoundryVTT-GoDice)
