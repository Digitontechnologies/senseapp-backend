"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const app_1 = require("./app");
const env_1 = require("./config/env");
const app = (0, app_1.createApp)();
app.listen(env_1.env.port, () => {
    console.log(`Senseapp IMS Backend running on port ${env_1.env.port} (${env_1.env.nodeEnv})`);
});
//# sourceMappingURL=server.js.map