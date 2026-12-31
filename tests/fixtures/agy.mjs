import fs from 'node:fs';
import { fakeAgent } from './agent.mjs';

await fakeAgent((args, env) => {
  // FAKE_ENVELOPES answers successive turns in order and records every turn's arguments.
  if (env.FAKE_ENVELOPES) {
    const file = env.FAKE_ARGV + '.turns';
    const turns = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
    turns.push(args);
    fs.writeFileSync(file, JSON.stringify(turns));
    return console.log(JSON.stringify(JSON.parse(env.FAKE_ENVELOPES)[turns.length - 1]));
  }
  const envelope = env.FAKE_ENVELOPE ? JSON.parse(env.FAKE_ENVELOPE) : { response: env.FAKE_REPORT };
  console.log(JSON.stringify(envelope));
});
