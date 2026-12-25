# dsh-localmodel-manager

Manage the local **Ollama** and **Strata** runtimes from one DSH sidebar panel. Click the status dot at the bottom-left of the sidebar to open it; the dot covers both runtimes, and hovering names which one is up (and warns when both share the GPU).

## Panel tabs

- **Ollama**: start/stop the service, watch VRAM and resident models, pick a model, write a model note, and switch the thinking mode.
  - Configure a single fixed model entry `Ollama-model` in DSH's Ollama provider; the model selected in the panel is where it routes. Switching models never requires editing DSH config.
  - With Ollama stopped you can still pick from the on-disk manifest list; pressing **启动** loads the chosen model. **设为当前** only changes the routing target without loading.
  - **模型备注** stores one display-only note per model; notes are never injected into prompts.
- **Strata**: start/stop/restart the Strata background service, send a real test request, and inspect profile and port state.
- **模型数据**: Ollama's native `/api/show` data (Modelfile, parameters, template, system, capabilities) and the tail of the newest serve log, plus native `create` / `copy` / `delete` / `pull` operations. Deletion asks for confirmation.
- **默认提示词**: one plain `prompts/<model>.txt` per rule; edit the file and it takes effect on the next request. The panel previews read-only and opens the OS editor.

## Before you start

1. Run `install.ps1` to deploy the 11435 adapter (defaults to `D:\Ollama`).
2. Add one `Ollama-model` entry to DSH's Ollama provider with `baseURL` set to `http://127.0.0.1:11435/v1`.
3. Open the panel, pick a model, and start. With no model selected, `Ollama-model` returns 503 with a clear message.

## Notes

- Every service binds to `127.0.0.1` only; Ollama has no authentication, so do not expose the ports on a LAN.
- On an 8 GB GPU, do not run Ollama and Strata at the same time.
- Full installation, environment variables, HTTP routes, and troubleshooting live in the repository `README.md`.
