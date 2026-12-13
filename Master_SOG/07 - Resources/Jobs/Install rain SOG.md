---
status: active
project: meta
type: guide
---
# Install rain SOG

**The job:** Put `ai-team/sog` 0.6.4 on this PC the way the rain install note specifies, so `/sog` runs inside WSL.

The canonical steps live in the clone: `/root/projects/SOG/docs/install-local.md`. This note is only what that file does not know about this machine.

## Where it is (2026-12-13)

- WSL Ubuntu's only account is root, so `$HOME` is `/root`.
- SOG: `/root/projects/SOG` (tag in `VERSION`: 0.6.4), from `git.rain.network/ai-team/sog`.
- Toni: `/root/projects/toni`, used only for `bin/baseline-scan`.
- Links, all three `linked`: `/root/.claude/skills/sog`, `agents/sog-lens.md`, `agents/sog-judge.md`.
- `python3 -m unittest discover -s /root/projects/SOG/tests` → `OK` (171 tests, 3 skipped).
- `sog-doctor`: core rows ok. `FAIL` on the Grok key file. `warn` on the Aizig snapshot and on Claude 2.1.241 (the VM is 2.1.346). Pogo and mail are optional.

## Lessons

- **SSH to `git.rain.network` is denied** (`Permission denied (publickey)`). Clone over HTTPS with a credential helper that reads `GITLAB_TOKEN` from `~/.config/rain/secrets.env`. Clear the helper list first (`credential.helper=` then the script) so the token is not written into `.git/config`.
- **Do not pass the token as `git -c http.extraHeader=...`.** That puts the token on the process command line. `ps` then copies it into the terminal log. Use the helper. After any leak, rotate the GitLab token. Do not repeat the value.
- **`PRIVATE-TOKEN` on `http.extraheader` did not authenticate git.** GitLab's git HTTP wants the oauth2 username plus the token as the password, which is what the helper sends.
- **The Claude on PATH is the Windows npm shim** (`AppData\Roaming\npm\claude`). It reads `C:\Users\BaptistaManuel\.claude`, not `/root/.claude`. Native Windows cannot run the guards (`fcntl`, `env -S`). Do not link SOG into the Windows `.claude`. Run a Linux Claude Code inside Ubuntu, then open a new session.
- **The xAI key is typed at a hidden prompt** into `/root/.config/sog/xai.env` (mode 600). Never paste it in chat. The quick start in the clone says the key pasted in chat on 2026-12-13 should be rotated.
- Flint is optional. The server answers, and without a token the live lens cannot see prod. Ask Paul for a PC token. Do not copy the VM's.

Related: [[Launch the SOG Stack]] is the local command centre, a different program.
