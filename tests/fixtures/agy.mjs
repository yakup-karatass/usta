import { fakeAgent } from './agent.mjs';

fakeAgent((args, env) => {
  const envelope = env.FAKE_ENVELOPE ? JSON.parse(env.FAKE_ENVELOPE) : { response: env.FAKE_REPORT };
  console.log(JSON.stringify(envelope));
});
