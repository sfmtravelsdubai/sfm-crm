import { connect, createApp } from "./app.js";
import { config } from "./config.js";
await connect();
createApp().listen(config.port, (err) => {
  if (err) throw err;
  console.log(`SFM CRM API on http://localhost:${config.port}`);
});
