# Autonomous coder: local project registry

This is an isolated, manually operated prototype of persistent task state. It does not automate the ChatGPT website, sign into accounts, read chats, submit messages, or execute external operations. It never uses a network connection. A URL is a user-supplied pointer; the registry cannot verify project membership or account access. Do not enter credentials or secret-bearing data.

Run with Python 3.9+ (standard library only). SQLite database defaults to ~/.ai-free-duo/registry.sqlite; use --db for an isolated test. All commands are single-shot; no new daemon or service.

## Example manual handoff

The URL examples below are placeholders; replace with the actual project and chat URLs copied from ChatGPT.

    python3 registry.py project '["Автономный кодер","https://chatgpt.com/g/g-p-example/project"]'
    python3 registry.py task '["Implement change","Regression passes","Do not change Mona"]'

Copy the returned task ID (TASK). Create a chat inside the project manually and copy its link, then:

    python3 registry.py chat '["TASK","leader","https://chatgpt.com/c/example1"]'
    python3 registry.py chat '["TASK","worker","https://chatgpt.com/c/example2"]'
    python3 registry.py resume '["TASK","leader"]'

Copy the returned resume packet into the corresponding ChatGPT chat manually. The project and original task constraints are immutable in this MVP. The current snapshot is stored separately for each role; older snapshots and chats remain in the journal. Both roles' latest snapshots are included when resuming.

Save a progress report using the returned chat ID, expected version (initially 0), structured JSON body and unique event key:

    python3 registry.py snapshot '["TASK","leader","CHAT",0,{"next":"Inspect CI logs","facts":[],"hypotheses":[]},"event-001"]'

When the chat reaches its context limit, manually create a replacement chat within the project and register its URL with the same role. The old chat is archived automatically and its successor points back to it. Run resume and paste the packet into the replacement chat. The account-level limits are not changed by rotation. Stop if the account is limited.

## Operations and verification

    python3 registry.py operation '["TASK","ci-001","Run regression"]'
    python3 registry.py transition '["TASK","ci-001","planned","started"]'
    python3 registry.py transition '["TASK","ci-001","started","waiting"]'
    python3 registry.py transition '["TASK","ci-001","waiting","completed","GitHub run URL"]'
    python3 registry.py transition '["TASK","ci-001","completed","verified","Independent inspection of run and commit"]'
    python3 registry.py checkpoint '["TASK","cp1","Regression passes"]'
    python3 registry.py accept '["TASK","cp1","Verified run URL",true]'

Record intent before an external action. A crash between an action and its confirmation requires reconciliation, not blind repetition. An operation in started, waiting, unknown, planned or completed is unresolved. The registry refuses checkpoint acceptance while unresolved operations exist. Verification here is an explicit operator attestation, not automatic GitHub verification or an authenticated agent signature.

    python3 registry.py pause '["TASK",true]'
    python3 registry.py status '["TASK"]'
    python3 registry.py backup '["/absolute/private/path/new-backup.sqlite"]'

A paused task cannot start new work; outstanding operations may be reconciled. The backup command refuses overwrite and checks SQLite integrity. A snapshot is capped at 64 KiB; the caller must keep it compact. The current implementation keeps original requirements immutable and does not yet support amendments, global task scheduling, automatic progress budgets, UI integration or a verified live chat transport.

## Tests

    cd experiments/duo-relay
    python3 -m unittest -v test_registry
    node --test duo.test.mjs single-session.test.mjs official-trial.test.mjs

No credentials, browser profile, chat contents, or live accounts are required.
