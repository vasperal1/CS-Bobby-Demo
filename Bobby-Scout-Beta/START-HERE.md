# Start here: Bobby Scout for Windows

Bobby is an independent, local CS2 demo viewer and scouting tool. This is a **private Windows x64 preview**, not a paid or hosted service.

## First run

1. Extract the **entire ZIP** to a folder you own. Keep the files together and don't run the launcher from inside the ZIP.
2. Open **Start Bobby Scout.exe**. No separate Python install is needed. On first run, review the setup prompt; type **Y** only if you want it to download the runtime and parser packages. First setup needs internet. Bobby doesn't require administrator access.
3. Keep the launcher window open. Bobby opens in your default browser at a private address on this computer. Choose **Use synthetic sample**, then **Confirm & Scout**, to try the viewer without supplying a recording.
4. To scout your own demo, choose a file or **Choose a folder to remember**, select a recording, then press **Confirm & Scout**. Nothing is parsed just by listing a folder. Close the launcher when finished; reopen it to use the remembered folder again.

If Windows or your organization blocks the unsigned executable, stop. Don't bypass antivirus, reputation checks, or managed-device rules. See the [Windows quick start](WINDOWS-QUICKSTART.md) for supported files, replay evidence, and troubleshooting.

## What this preview supports

- Up to five trusted CS2 recordings you're authorized to use: .dem (up to 512 MiB) or .dem.zst (up to 256 MiB compressed, 512 MiB expanded).
- Dust II, Mirage, Ancient, Anubis, and CS2 Cache. Some recording builds only show event evidence, not plotted positions. The viewer is not the official game radar or continuous replay.
- **Pistol rounds** or **Regulation rounds**, with replay jump points, observed loadout filters, and available +5-second setup evidence. Overtime isn't included in the analysis. Gear and positions describe what was observed; they don't prove buy intent or why a play worked.
- Local parsing, no account, no analytics upload, and no payment. Bobby deletes normal parse scratch files; a crash can leave a temporary copy. Keep your original recording.

## Get a demo or recover from a failed first run

For a recent FACEIT match you can access, use **Watch Demo** in the match room to download it. If the downloaded file is a .dem.zst, select it as-is in Bobby; you don't need to unzip it or move it into CS2. See [FACEIT's download instructions](https://support.faceit.com/hc/en-us/articles/10622392832412-How-to-download-and-watch-a-CS2-demo). Use authorized completed matches only. If you don't have a file yet, start with the bundled synthetic sample.

If startup stops, keep the launcher window open, note the first error line, and try again once. If you contact the person who supplied the preview, tell them your Windows version and the first error, with account names, local paths, and private demo details omitted. Don't send a demo unless you've separately agreed to share it. Don't delete your recordings or disable device protections to make Bobby run.

If you already manage your own Python environment, see [advanced manual setup](docs/manual-windows-setup.md). Most users should use the launcher above.

### Replay minimaps

The desktop app automatically uses one illustrated backdrop for each supported map: Dust II, Anubis, Mirage, Ancient, and Cache. No in-game settings or build selection are needed. Bobby shows replay dots only where it can align positions to the illustration. Otherwise you can still see the map and seek recorded event times, but you won’t see guessed dots.

Look for **Local desktop package: Replay Review Preview (maps-a5)**. **Offline sample only** means you opened the HTML sample instead of the desktop launcher. If Bobby cannot verify the desktop edition, extract the complete ZIP into a fresh folder and open that copy of the launcher. Beneath Replay, Bobby reports the background and the dots separately. If something is missing, the diagnostic text is enough to report it; don't share private filenames, paths, address-bar contents, or recordings.

### Review a trade

Choose **Regulation rounds** before Scout. The worksheet keeps team, map, side and source round in one place. When a selected round has a source-verified trade example, open **Trade observed** under Round Story and select either moment. **Back to evidence** takes you back to the matching control without changing the replay tick. A missing card does not mean the death went untraded. This is a private preview, not a trade rate or a claim about the team's intent.

### Compare opening evidence

Some rounds offer an exact +5 and +10 second setup comparison for the same observed players. Use either jump to see the positions recorded at that moment. The comparison is not a path or a classification of a default, lurk, or rotation.

If a teammate later damages the player who got the opening kill and the recording supports both event times, look for **Teammate hit the opening killer**. That is not a trade kill. The absence of this example does not prove nobody followed up.

### Review flash follow-up

In **Regulation rounds**, **Damage during recorded flash window** appears when the demo links an opposing player's blind window to a firearm hit by the thrower or a teammate. Open it to jump to the detonation and the hit. This is timing evidence, not proof that the flash caused the hit or that the player couldn't see. No card does not mean nobody followed up.

### Verify a finding without sorting through timestamps

Open a finding to see only the replay links it can support. In **Contact and utility details**, choose the recorded contact or utility item to see its available proof. The replay slider moves between recorded samples in the selected source round; it is not continuous playback. On a narrow window, **Back to evidence** returns to the link you used without changing the current tick.

### Opening kill conversion

Choose one map and recorded team. Pick a historical side in **Regulation rounds**; **Pistol rounds** uses the selected team's CT pistol rounds. **Opening kill conversion** counts verified rounds that team won among verified rounds where it got the first opposing kill and the winner is known. It does not combine different lineups or replay builds, or count unresolved rounds or overlapping recordings as losses. The detail shows up to one exact example, preferring a loss when one is available in the group. Browsing filters can hide that example without changing the count.
