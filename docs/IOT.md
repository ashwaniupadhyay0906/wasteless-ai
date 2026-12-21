# Smart scale, bin and temperature sensors (WAI v.1.02)

1. Kitchen manager → **Integrations → Smart scale & sensors → Add a device**. Choose *Thermometer*, *Waste scale* or
   *Smart bin*. Copy the device key (shown once).
2. The device sends readings to `POST /api/iot/readings` with the header `X-Device-Key: dev_…`.
   Body: `{"value": 4.2}` or `{"readings": [{"value": 4.2}, {"value": 4.4}]}` (unit defaults to °C or kg).
3. Thermometers outside their allowed range send an alert to the kitchen (at most every 30 minutes) and fire the
   `iot.alert` webhook. Readings feed the food safety score and the Food Safety Officer view.
4. A waste scale linked to a menu item counted in **kg** adds the weight to that day's waste (never more than
   what was left over).

## ESP32 + DS18B20 thermometer (Arduino)

```cpp
#include <WiFi.h>
#include <HTTPClient.h>
#include <OneWire.h>
#include <DallasTemperature.h>

const char* WIFI_SSID = "your-wifi";
const char* WIFI_PASS = "your-password";
const char* URL = "https://your-domain/api/iot/readings";
const char* DEVICE_KEY = "dev_xxxxxxxx";   // from Integrations

OneWire oneWire(4);                         // data pin
DallasTemperature sensors(&oneWire);

void setup() {
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) delay(500);
  sensors.begin();
}

void loop() {
  sensors.requestTemperatures();
  float c = sensors.getTempCByIndex(0);
  HTTPClient http;
  http.begin(URL);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Key", DEVICE_KEY);
  http.POST(String("{\"value\":") + String(c, 1) + "}");
  http.end();
  delay(5 * 60 * 1000);                     // every 5 minutes
}
```

For a load-cell waste scale use the HX711 library the same way and send kilograms.
