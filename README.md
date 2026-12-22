![Island for Windows. A compact clock, timer, and pinned task above a coastal sunset.](docs/island.jpg)

<p align="center">
  <strong>A little space at the top of your Windows desktop.</strong><br>
  Hover over the clock to check your calendar, control music, start a Pomodoro, or pin a task.
</p>

<p align="center">
  <a href="https://github.com/darkclode24/island/releases/latest"><strong>Download for Windows</strong></a> &nbsp; · &nbsp;
  <a href="#getting-started">Getting started</a> &nbsp; · &nbsp;
  <a href="#development">Development</a>
</p>

![Island's calendar, browser media controls, Pomodoro timer, and task list.](docs/screenshots.jpg)

## Getting started

Choose **Setup** for everyday use or **Portable** to try Island without installing it. Both builds are for 64-bit Windows and are unsigned.

Move your pointer away to collapse Island. Pin a task to keep its title next to the clock, even while the timer runs. To schedule a reminder, select a date and type a time followed by a space, like `14:30 Pick up film`.

Press **Alt + Shift + I** to hide or show Island. Right-click the tray icon and choose **Settings** to change the shortcut, adjust the top margin, switch between 12-hour and 24-hour time, or launch Island at login.

Island saves tasks, events, timer progress, and settings in your Windows profile. Media controls depend on what your browser shares with Windows.

## Development

With Node.js and npm installed, run these commands on Windows.

```sh
npm ci
npm start
```

`npm start` builds `src/island-helper.exe` from `native/IslandHelper.cs` first (run `npm run build:helper` to rebuild it standalone). Run `npm run check` to check the JavaScript syntax. Use `npm run build` for the installer or `npm run build:portable` for the standalone app. Both write to `dist/`.
