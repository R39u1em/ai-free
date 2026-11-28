# Authorization decision — 2026-11-28

Status: BLOCKED for automatic ordinary ChatGPT chat transport and phone-only sign-in. No live accounts have been linked.

Network constraint: use existing Mona infrastructure only. No new VPNs, permanent tunnels, public unauthenticated ports, or background browser processes.

Verified: Mac relay health on loopback port 18766, existing Mona SSH path, and synthetic handoff/review/persistence acceptance. See https://github.com/r3quiem/ai-free-resilience/actions/runs/46151806428 and https://github.com/r3quiem/ai-free-resilience/actions/runs/46141615502.

Official open-source SIWC requires a loopback callback on the browser host and protected local credential storage. The website integration requires a registered client and exact HTTPS callback, and identity sign-in alone does not grant model access. Do not proxy OAuth callbacks or transfer browser cookies to work around these restrictions. Do not split usage across accounts to avoid limits.

Sources:
- https://developers.openai.com/siwc/token-sharing-open-source/sign-in
- https://developers.openai.com/siwc/website
- https://openai.com/policies/sign-in-with-chatgpt-terms/

Next acceptance gate: user-authorized supported model transport with tool access; prove independently that each role can execute its permitted tasks and that usage limits are respected. Prefer testing two logical roles with one eligible connection or a manual two-chat experiment first. A locally authorized SIWC connection does not automatically inherit consumer ChatGPT tools. No claim of live autonomous operation until demonstrated.

No deployment changes accompany this decision.
