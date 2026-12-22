# Sailing Widgets

Autopilot, wind and weather forecast widgets for the **Widget Panel in
[Freeboard-SK](https://github.com/SignalK/freeboard-sk) 3.6** and later. They
are plotter extensions: install the plugin from the Signal K App Store and the
widgets appear in Freeboard-SK's widget list, ready to place in the Widget
Panel or on the chart. The plugin has no settings of its own.

![Autopilot and wind widgets in the Freeboard-SK 3.6 Widget Panel](./docs/screenshots/autopilot-and-wind.jpg)

## Compatibility

| | Version |
| --- | --- |
| Freeboard-SK | **3.6.0 or later** (the Widget Panel, which replaced the Instrument Panel, is new in 3.6.0). Tested with 3.6.0. |
| Signal K Server | 2.36.0 or later (Plotter Extensions category in the App Store). Tested with 2.38.0. |
| Node.js | 22 or later |

The widgets use the Plotter Extensions API version 1 (`signalk-plotterext-bus`
0.34.0, bundled), so other plotters that host plotter extensions can show them too.

## Widgets

| Widget | Size | Shows |
| --- | --- | --- |
| **Autopilot** | 2x2 | Pilot state, heading and target in degrees true when `navigation.magneticVariation` is known (else magnetic, marked °M), or the wind angle in wind mode, rudder angle bar, and the buttons −10, −1, +1, +10, Standby and Auto. |
| **Autopilot (wide)** | 2x1 | The same in one row, for the edge of the chart. |
| **Wind** | 2x2 | A dial with the bow always up: apparent wind (amber) and true wind (blue) needles, each with a band showing how far it has swung recently (the band fades over about 30 s), red and green close-hauled zones, and AWA, AWS, TWA and TWS in knots. |
| **Wind (small)** | 1x1 | The same dial, needles and bands with apparent wind speed in the middle, for a single cell. |
| **Wind forecast** | 2x1 | Wind and gusts now with direction, and a 48 h chart of wind and gusts. |
| **Wave forecast** | 2x1 | Significant wave height and period now with direction, and a 48 h chart of both on one scale. |
| **Weather info** | 2x1 | Six tiles: CAPE (thunderstorm energy) with the 48 h maximum, chance of rain and total in the next 24 h, air temperature and its 24 h range, pressure and its 6 h trend, sea surface temperature, cloud cover and visibility. |

<p>
<img src="./docs/screenshots/closeup-autopilot-wind.jpg" alt="Autopilot and Wind widgets" width="300">
<img src="./docs/screenshots/closeup-weather.jpg" alt="Wind forecast, Wave forecast and Weather info widgets" width="300">
</p>

Tap or hover a forecast chart to read any hour; it returns to "now" after 5 s.

Units are fixed: knots, feet, °F, millibars, inches of rain and nautical miles.

The widgets follow Freeboard-SK's panel opacity, light or dark theme and night
mode (red on black). Each widget can also have its own background opacity.

![Wind forecast, Wave forecast and Weather info in the Widget Panel](./docs/screenshots/weather.jpg)

## Requirements

- For the autopilot widgets: an Autopilot v2 provider plugin, such as
  [`@signalk/signalk-autopilot`](https://www.npmjs.com/package/@signalk/signalk-autopilot)
  with "Enable Autopilot V2 API" on, set as the server's default autopilot. The
  widget talks to `/signalk/v2/api/vessels/self/autopilots/_default`.
- For the forecast widgets: a weather provider for the Signal K weather API,
  such as [`@signalk/open-meteo-provider`](https://www.npmjs.com/package/@signalk/open-meteo-provider),
  and the boat's position (`navigation.position`).
- For CAPE, rain and sea temperature in the Weather info widget: the
  [`openmeteo-signalk`](https://www.npmjs.com/package/openmeteo-signalk) plugin.
- Heading (`navigation.headingMagnetic`), rudder (`steering.rudderAngle`), wind
  (`environment.wind.*`) and speed (`navigation.speedThroughWater` or
  `navigation.speedOverGround`) from your instruments.

## Adding a widget in Freeboard-SK 3.6

1. Install **Sailing Widgets** from the App Store and restart the server if asked.
   The plugin is enabled by default.
2. In Freeboard-SK, tap **Widgets** at the top of the right-hand toolbar. The
   Widget Panel slides in.
3. Press and hold an empty space on a page (or right-click it) and choose a
   widget. On a 2-column page the 2x2 widgets fill the panel's width.
4. To change a widget's background opacity, tap the gear beside the page title,
   then **Edit widget**, and tap the widget. You can also press and hold the
   widget outside its buttons and chart.

The same widgets can be placed directly on the chart as Screen Widgets.

Screenshots show demo data: the Signal K autopilot plugin's emulator, simulated
instruments and a live Open-Meteo forecast for the British Virgin Islands.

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
