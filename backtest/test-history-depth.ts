const ws = new WebSocket(
  "wss://api.derivws.com/trading/v1/options/ws/public"
);

const dates = [
  "2026-11-07T00:00:00Z",
  "2026-10-25T00:00:00Z",
  "2026-10-20T00:00:00Z",
  "2026-10-15T00:00:00Z"
];

let index = 0;

ws.onopen = () => {
  console.log("Connected to Deriv");
  requestNext();
};

function requestNext() {
  if (index >= dates.length) {
    ws.close();
    return;
  }

  const date = dates[index];
  const reqId = index + 1;

  console.log("\nTesting end date:", date);

  ws.send(JSON.stringify({
    ticks_history: "frxEURUSD",
    style: "candles",
    granularity: 900,
    count: 1000,
    end: Math.floor(Date.parse(date) / 1000),
    adjust_start_time: 1,
    req_id: reqId
  }));
}

ws.onmessage = (event) => {
  const response = JSON.parse(event.data);

  if (response.req_id !== index + 1) return;

  if (response.error) {
    console.log("ERROR:", response.error);
  } else {
    const candles = response.candles || [];

    console.log("Count:", candles.length);

    if (candles.length) {
      console.log(
        "First:",
        new Date(candles[0].epoch * 1000).toISOString()
      );

      console.log(
        "Last:",
        new Date(candles[candles.length - 1].epoch * 1000).toISOString()
      );
    }
  }

  index++;
  setTimeout(requestNext, 1500);
};

ws.onerror = (error) => {
  console.log("WebSocket error:", error);
};
