import { createApp } from './app';
import { env } from './config/env';

const app = createApp();

app.listen(env.port, () => {
  console.log(`Senseapp IMS Backend running on port ${env.port} (${env.nodeEnv})`);
});
