const ws = new WebSocket(
  "wss://api.derivws.com/trading/v1/options/ws/public"
);

const end = Math.floor(
  Date.parse("2026-11-07T00:00:00Z") / 1000
);

const timeout = setTimeout(() => {
  console.log("REQUEST TIMED OUT");
  ws.close();
}, 20000);

ws.onopen = () => {
  console.log("Connected to Deriv");

  ws.send(JSON.stringify({
    ticks_history: "frxEURUSD",
    style: "candles",
    granularity: 900,
    count: 1000,
    end,
    adjust_start_time: 1,
    req_id: 1001
  }));
};

ws.onmessage = (event) => {
  const response = JSON.parse(event.data);

  if (response.req_id !== 1001) return;

  clearTimeout(timeout);

  if (response.error) {
    console.log("API ERROR:", response.error);
  } else {
    const candles = response.candles || [];

    console.log("Candles received:", candles.length);

    if (candles.length > 0) {
      console.log(
        "First candle:",
        new Date(candles[0].epoch * 1000).toISOString()
      );

      console.log(
        "Last candle:",
        new Date(candles[candles.length - 1].epoch * 1000).toISOString()
      );

      console.log("Sample candle:", candles[0]);
    }
  }

  ws.close();
};

ws.onerror = (error) => {
  clearTimeout(timeout);
  console.log("WebSocket error:", error);
};
