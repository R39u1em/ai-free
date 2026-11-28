# AI Free Duo relay (experiment)

Isolated proof of concept for leader/worker handoff. No browser automation, no session cookies, no DeepSeek, no local LLM. This experiment does not yet connect to live ChatGPT accounts: use manually initiated chat turns and submit their replies manually. An approved automatic transport can be added independently of the state machine.

Run with Node 18+:
```sh
node --test experiments/duo-relay/duo.test.mjs
DUO_PORT=18765 node experiments/duo-relay/server.mjs
```

The service binds only to 127.0.0.1. State is isolated at ~/.ai-free-duo/state.json (override with DUO_STATE).

- GET /health: health check.
- GET /task: current state, next role and prompt.
- POST /task JSON: goal, criteria, optional maxRounds (default 4).
- POST /turn JSON: version (from current state), role, text; during review also decision (accept, revise, block); on accept, evidence is required.

The leader must independently inspect GitHub commits and CI/test results using its authorized tools. The MVP only checks that an evidence field exists; it does not authenticate evidence, verify GitHub results or prove that two different accounts produced the messages. No actual autonomous account trial has been performed. Do not expose this service publicly; it has no authentication and is intended for local testing.
