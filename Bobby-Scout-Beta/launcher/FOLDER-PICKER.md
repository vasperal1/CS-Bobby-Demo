# Native Windows remembered-folder candidate

This launcher integrates a folder-chooser subprocess and per-process library
session. It is not a release bundle. Build the candidate with the [same
verified Go SDK](BUILD.md) and change the output name to
`Bobby-FolderLauncher-Candidate.exe`. Do not replace a tested release until
the backend, UI, and native Windows test pass together.

| Launcher boundary | Exact contract |
| --- | --- |
| Picker subprocess | Python starts the absolute path in `BOBBY_PICKER_EXE` with the sole argument `--bobby-choose-folder`. No path is accepted in argv or as input on stdin. Use a finite timeout; Windows displays a native modal folder picker. The chooser does not start the application or install dependencies. |
| Picker result | One UTF-8 JSON object on stdout: `{"status":"selected","path":"C:\\…"}` or `{"status":"cancelled"}`. Turn nonzero exit into a generic path-free UI error. The selected path is passed privately to the backend, not returned through HTTP. |
| Saved root | `BOBBY_LIBRARY_CONFIG` names Local AppData's `BobbyScout\demo-library.json`. The launcher does not read this file, create a folder allowlist, scan a folder, or parse a demo. The backend owns those actions and only ever saves a path from this chooser. |
| Local session | `BOBBY_LIBRARY_TOKEN` is 32 random bytes rendered in hex and generated after runtime setup. The browser gets it only in the `#bobby_token=…` fragment of the verified ephemeral loopback URL. The UI strips the fragment, sends it as `X-Bobby-Library-Token`, and never puts the token or the absolute path in logs or an API response. Exact Host and Origin checks are still required. |
| Fallback | No silent picker or stored-root access from the manual Python launcher. If opening the browser fails, the native launcher prints only the non-secret local URL for manual file upload; re-open the launcher for its folder session. |

Sources: Microsoft [IFileOpenDialog](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nn-shobjidl_core-ifileopendialog),
[options](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/ne-shobjidl_core-_fileopendialogoptions),
and [filesystem path display mode](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/ne-shobjidl_core-sigdn).

## Clean Windows manual smoke test

Use a disposable local folder, e.g. `Bobby Smoke É`, with a **copy** of one
authorized, completed demo and an ordinary text file named `Not a demo.dem`.
Put a second dummy .dem in a subfolder. Do not use the original recording.
For the stale checks, work on the disposable copies only.

1. **Choose.** Start the integrated candidate, open Choose folder, then cancel:
   no folder should be configured. Choose the test folder. It should show the
   two top-level names, sizes and dates, but not the nested file, a new parsed
   match, or a parser error for the text file. The browser URL must not retain
   the token fragment. Confirm the picker can receive focus on Windows Terminal
   and classic Console.
2. **Close and reopen.** Close the launcher and browser tab, then start again.
   The same folder and metadata should return without another picker or parse;
   opening an old tab must not regain folder access. Press Refresh folder and
   cancel a new Choose folder: both should leave the approved folder intact.
3. **Explicit import.** Select the real demo copy but don't confirm; no new
   round or worker should appear. Confirm it and verify the known recording can
   be scouted. The dummy should raise an invalid-demo error **only** after an
   explicit separate confirmation.
4. **Stale selection and root.** Select a fresh row, replace that file at the
   same filename, then confirm without refreshing. Expect a refresh-required
   response and no new analysis. Rename the remembered folder and create a new
   folder at the old path. Refresh or restart: the replacement must not be
   authorized automatically. Reconnect deliberately to the moved folder.
5. **Disconnect.** Disconnect and restart again. Expect "no folder configured";
   the files and subfolder must be unchanged. Manual upload must still work.

If the native picker never becomes visible, wait for the request's timed-out
message or cancel it. It must not silently pick a folder.
