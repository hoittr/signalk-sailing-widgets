# Changelog

## 1.2.0

- Autopilot widget: heading and target are shown in degrees true (magnetic plus `navigation.magneticVariation`), marked °T. Without a variation reading they stay magnetic, marked °M. Pilots report both in magnetic; the course buttons are relative and unchanged.
- Autopilot widget: messages (errors included) now cover the heading and target while they show, wrapping as needed, instead of being cut off; in the wide 2x1 widget a message used to push the heading and target out of the cell.

## 1.1.0

- New Wind (small) widget, 1x1: the boat-relative wind dial with both needles, the fading bands and apparent wind speed, without the corner readouts or dial numbers.

## 1.0.0

First release, for the Widget Panel in Freeboard-SK 3.6.0 and later (tested with Freeboard-SK 3.6.0 and Signal K Server 2.38.0).

- Autopilot widget (2x2 and wide 2x1) for the server's default Autopilot v2 provider: -10, -1, +1, +10, Standby and Auto, with heading, target and rudder angle.
- Wind widget (2x2): boat-relative dial with apparent and true wind needles and fading min/max bands. True wind is computed from apparent wind and boat speed when the instruments do not supply it.
- Weather widgets (2x1): wind forecast, wave forecast and weather info tiles for the boat's position.
- Settings panel per widget for the background opacity.
