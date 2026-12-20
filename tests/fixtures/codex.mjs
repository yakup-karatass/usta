import fs from 'node:fs';
import { fakeAgent } from './agent.mjs';

await fakeAgent((args, env) => {
  if (env.FAKE_REPORT !== undefined) {
    const output = args.indexOf('-o');
    if (output < 0) throw new Error('missing -o');
    fs.writeFileSync(args[output + 1], env.FAKE_REPORT);
    console.log(env.FAKE_REPORT);
  }
});
