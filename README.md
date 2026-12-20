# Sailing Widgets

Autopilot, wind and weather forecast widgets for [Freeboard-SK](https://github.com/SignalK/freeboard-sk)
and any other chart plotter that supports Signal K plotter extensions. Install
the plugin from the Signal K App Store; the widgets then appear in the
plotter's widget list. The plugin has no settings of its own.

## Widgets

| Widget | Size | Shows |
| --- | --- | --- |
| **Autopilot** | 2x2 | Pilot state, magnetic heading, target (heading, or wind angle in wind mode), rudder angle bar, and the buttons −10, −1, +1, +10, Standby and Auto. |
| **Autopilot (wide)** | 2x1 | The same in one row, for the edge of the chart. |
| **Wind** | 2x2 | A dial with the bow always up: apparent wind (orange) and true wind (blue) needles, each with a band showing how far it has swung recently (the band fades over about 30 s), close-hauled zones, and AWA, AWS, TWA and TWS in knots. |
| **Wind forecast** | 2x1 | Wind and gusts now with direction, and a 48 h chart of wind and gusts. |
| **Wave forecast** | 2x1 | Significant wave height and period now with direction, and a 48 h chart of both on one scale. |
| **Weather info** | 2x1 | Six tiles: CAPE (thunderstorm energy) with the 48 h maximum, chance of rain and total in the next 24 h, air temperature and its 24 h range, pressure and its 6 h trend, sea surface temperature, cloud cover and visibility. |

Tap or hover a forecast chart to read any hour; it returns to "now" after 5 s.

Units are fixed: knots, feet, °F, millibars, inches of rain and nautical miles.

The widgets follow the plotter's panel opacity, light or dark theme and night
mode. Long-press a widget (not on a button or chart) to open its settings,
where you can give it its own background opacity.

## Requirements

- Signal K server 2.36 or later.
- Freeboard-SK 3.6 or later (or another host of plotter extensions).
- For the autopilot widget: an Autopilot v2 provider plugin set as the server's
  default autopilot. The widget talks to
  `/signalk/v2/api/vessels/self/autopilots/_default`.
- For the forecast widgets: a weather provider for the Signal K weather API,
  such as `@signalk/open-meteo-provider`.
- For CAPE, rain and sea temperature in the info widget: the `openmeteo-signalk` plugin.
- Heading (`navigation.headingMagnetic`), rudder (`steering.rudderAngle`), wind
  and speed data from your instruments, and the boat's position for forecasts.

## Adding a widget

1. Install **Sailing Widgets** from the App Store and restart the server if asked.
   The plugin is enabled by default.
2. In Freeboard-SK, open the widget panel, pick a widget from the list and place it on the chart.
3. Long-press the widget to change its background opacity.

## True wind

The wind widget uses the instruments' true wind (`environment.wind.angleTrueWater`
and `environment.wind.speedTrue`) when it has them. Otherwise it computes true
wind from apparent wind and boat speed through the water (STW), or speed over
ground (SOG) when there is no STW, and labels it "True from STW" or
"True from SOG". With neither, only apparent wind is shown.

## Autopilot safety

The autopilot widget moves the rudder. It is built to do nothing you did not ask for:

- One tap sends one request. It is never retried, queued or repeated; after a
  failure, look at the pilot and decide.
- While a request is out, every button is locked.
- −10, −1, +1 and +10 work only while the pilot is engaged (not in standby)
  and its data is less than 4 s old.
- Auto is disabled when there is no connection or the pilot is already in auto.
- Standby is always available, unless a request is out.
- If the server refuses because you are not logged in, the widget says
  "Log in to Signal K to steer". Log in to Signal K with write access.
- If the pilot does not answer within 5 s, the widget says
  "No answer after … Check the pilot.": the command may or may not have been carried out.
- There is no Tack button.

Always keep the pilot's own controls within reach.

## Development

```shell
npm install
npm test          # all tests
npm run coverage  # tests with coverage, 100% required
```

The plugin (`index.js`) only registers the manifest and serves `public/`. Each
widget lives in its own folder under `public/`, with its pure logic in
`logic.js` (tested in Node) and its page code in `app.js` (tested with jsdom).
`public/shared/` holds the host connection, the settings panel and a bundled
copy of `signalk-plotterext-bus` (MIT, see its licence file).

## Licence

MIT
