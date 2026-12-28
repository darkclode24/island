![Island for Windows. A compact clock, media thumbnail and title, Pomodoro progress ring, and detached media orb above a coastal sunset.](docs/island.jpg)

<p align="center">
  <strong>A little space at the top of your Windows desktop.</strong><br>
  Hover over the clock to check your calendar, control media, start a Pomodoro, or pin a task.
</p>

<p align="center">
  <a href="https://github.com/darkclode24/island/releases/latest"><strong>Download for Windows</strong></a> &nbsp; · &nbsp;
  <a href="#getting-started">Getting started</a> &nbsp; · &nbsp;
  <a href="#development">Development</a>
</p>

![Island's calendar, media controls, Pomodoro timer, and task list.](docs/screenshots.jpg)

## Getting started

Choose **Setup** for everyday use or **Portable** to try Island without installing it. Both builds are for 64-bit Windows and are unsigned.

Move your pointer away to collapse Island, or drag the collapsed pill horizontally along the top edge. Island hides automatically while a fullscreen app is active.

- **Calendar.** Click the month heading to pick a month or year, and right-click it to return to today. A monthly events panel opens beside the calendar with a collapsible Archived section for past entries. Select a date and type a time followed by a space, like `14:30 Pick up film`, to schedule a reminder.
- **Media.** When media plays, a detached orb with a live waveform appears beside the collapsed pill, and the track thumbnail appears beside the title when no task or event is shown. Open the Media tab for artwork, a seekable timeline, playback controls, and a source switcher when multiple media apps are active.
- **Pomodoro.** Switch between Focus and Break, click the countdown to edit its duration, and click the session dots to adjust the target count with the inline stepper. The expanded progress bar and collapsed perimeter ring both use amber for Focus and green for Break.
- **Tasks.** Switch between In progress and Done, pin a task to keep its title beside the clock, double-click a task to edit it, or click Undo after deleting.

Press **Alt + Shift + I** to hide or show Island. Right-click the tray icon and choose **Settings** to change the shortcut, toggle **Launch at login** or **Auto-hide in fullscreen**, set the horizontal position and top margin, switch between **12-hour** and **24-hour** time, or run **Test pulse**.

In **Settings**, select **Check for updates** to check GitHub. The installed app lets you download a new version and restart when ready. Turn on **Auto-update daily** to download updates in the background and install them when you quit Island. The portable edition can check daily and opens the release page for manual downloads. Both options are off by default.

Island saves tasks, events, timer progress, and settings in your Windows profile. Media controls depend on what your browser or media app shares with Windows.

## Development

With Node.js and npm installed, run these commands on Windows.

```sh
npm ci
npm start
```

`npm start` builds `src/island-helper.exe` from `native/IslandHelper.cs` first (run `npm run build:helper` to rebuild it standalone). Run `npm run check` to check the JavaScript syntax. Use `npm run build` for the installer or `npm run build:portable` for the standalone app. Both write to `dist/`.

Run `npm test` on Windows to rebuild the helper and test fullscreen detection and updates. For each GitHub release, upload the installer, its `.blockmap` file, and the matching `latest.yml` alongside the portable executable and checksums. The installed app uses these files to update.
