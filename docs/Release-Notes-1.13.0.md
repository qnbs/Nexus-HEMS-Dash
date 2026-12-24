# Nexus-HEMS 1.13.0

> **Tested only in the simulation.** No version of Nexus-HEMS has been tested with real devices so
> far, and it has no safety certificate (VDE, IEC, CE). Do not use it to control real batteries,
> wallboxes or heat pumps.

## What you will notice

- **A demo that lives.** The [demo](https://qnbs.github.io/Nexus-HEMS-Dash/) shows a moving energy
  flow, says clearly that everything is made up, and suggests three things to try.
- **Two small sample plugins** show the share of solar power and tell you when electricity is cheap.
- **Shorter pages on the phone.** The tariff page and the hardware catalogue need about four screens
  instead of nine and forty.
- **The same numbers everywhere.** Prices are in cents, power is in kilowatts, and German numbers
  have a comma.
- **Light themes you can read.** Text, prices and charts have enough contrast.
- **Questions in plain words.** Before a command runs, the app asks “Charge the battery with 3 kW?”.
- **The emergency stop button** opens its dialog directly. It disconnects the app; the devices keep
  running with their last setting.
- **The desktop apps start again.** Older versions closed right after the start.
- **A new logo** for the web, desktop and phone.

## What is safer

- **Battery commands are blocked for real devices**, with every adapter. In the simulation you can
  still try everything.
- **One rule for the battery:** a positive power means charging, a negative one discharging.
- **No command without a record.** With real devices, the server writes down a command before it is
  sent. If it cannot, the command is rejected. Only “stop charging” always goes through.
- Known vulnerabilities in the libraries we use are fixed.

## Before you update a server

Some settings and answers of the server have changed, for example the health check, the folder of
the audit files and the user of the frontend container. Read the *Upgrade notes* in the
[changelog](../CHANGELOG.md).

## Known limits

- In Kubernetes, buffered measurements are lost with the pod unless you configure a volume (#452).
- The browser keeps the last 5,000 command entries only (#442). The records on the server count.
- The desktop apps are not signed with a paid certificate, so Windows and macOS show a warning.
