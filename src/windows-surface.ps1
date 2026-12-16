$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class IslandSurfaceWatcher {
    private const int GWL_STYLE = -16;
    private const int GWL_EXSTYLE = -20;
    private const long WS_CAPTION = 0x00C00000L;
    private const long WS_THICKFRAME = 0x00040000L;
    private const long WS_EX_TOPMOST = 0x00000008L;

    private const uint MONITOR_DEFAULTTOPRIMARY = 1;
    private const uint MONITOR_DEFAULTTONEAREST = 2;
    private const uint GW_HWNDPREV = 3;
    private const int SW_SHOWNOACTIVATE = 4;

    private const uint SWP_NOSIZE = 0x0001;
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_NOACTIVATE = 0x0010;
    private const uint SWP_SHOWWINDOW = 0x0040;

    private const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
    private const int DWMWA_CLOAKED = 14;

    private const int QUNS_BUSY = 2;
    private const int QUNS_RUNNING_D3D_FULL_SCREEN = 3;
    private const int QUNS_PRESENTATION_MODE = 4;

    private const int VK_LBUTTON = 0x01;
    private const int VK_RBUTTON = 0x02;
    private const int VK_MBUTTON = 0x04;
    private const int VK_XBUTTON1 = 0x05;
    private const int VK_XBUTTON2 = 0x06;
    private const uint GUI_INMOVESIZE = 0x00000002;

    private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    private static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = new IntPtr(-4);

    private static readonly HashSet<string> DesktopAndShellClasses = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
        "Progman",
        "WorkerW",
        "SHELLDLL_DefView",
        "Shell_TrayWnd",
        "Shell_SecondaryTrayWnd",
        "NotifyIconOverflowWindow",
        "TopLevelWindowForOverflowXamlIsland",
        "XamlExplorerHostIslandWindow",
        "Windows.UI.Core.CoreWindow",
        "MultitaskingViewFrame",
        "TaskSwitcherWnd"
    };

    private static readonly HashSet<string> AllowedOverlayClasses = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
        "Shell_TrayWnd",
        "Shell_SecondaryTrayWnd",
        "NotifyIconOverflowWindow",
        "TopLevelWindowForOverflowXamlIsland",
        "XamlExplorerHostIslandWindow",
        "Windows.UI.Core.CoreWindow",
        "MultitaskingViewFrame",
        "TaskSwitcherWnd",
        "ForegroundStaging",
        "tooltips_class32",
        "#32768",
        "IME",
        "MSCTFIME UI"
    };

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MONITORINFO {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct GUITHREADINFO {
        public int cbSize;
        public uint flags;
        public IntPtr hwndActive;
        public IntPtr hwndFocus;
        public IntPtr hwndCapture;
        public IntPtr hwndMenuOwner;
        public IntPtr hwndMoveSize;
        public IntPtr hwndCaret;
        public RECT rcCaret;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool IsZoomed(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern IntPtr GetDesktopWindow();

    [DllImport("user32.dll")]
    private static extern IntPtr GetShellWindow();

    [DllImport("user32.dll")]
    private static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromPoint(POINT pt, uint dwFlags);

    [DllImport("user32.dll")]
    private static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("user32.dll", EntryPoint = "GetWindowLong")]
    private static extern int GetWindowLong32(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtr")]
    private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

    [DllImport("shell32.dll")]
    private static extern int SHQueryUserNotificationState(out int pquns);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);

    [DllImport("user32.dll")]
    private static extern bool GetGUIThreadInfo(uint idThread, ref GUITHREADINFO lpgui);

    private static bool IsPointerActionActive() {
        if ((GetAsyncKeyState(VK_LBUTTON) & 0x8000) != 0
            || (GetAsyncKeyState(VK_RBUTTON) & 0x8000) != 0
            || (GetAsyncKeyState(VK_MBUTTON) & 0x8000) != 0
            || (GetAsyncKeyState(VK_XBUTTON1) & 0x8000) != 0
            || (GetAsyncKeyState(VK_XBUTTON2) & 0x8000) != 0) {
            return true;
        }
        GUITHREADINFO gti = new GUITHREADINFO();
        gti.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
        if (GetGUIThreadInfo(0, ref gti)) {
            if ((gti.flags & GUI_INMOVESIZE) != 0 || gti.hwndMoveSize != IntPtr.Zero) {
                return true;
            }
        }
        return false;
    }

    private static long GetWindowLongVal(IntPtr hWnd, int nIndex) {
        if (IntPtr.Size == 8) return GetWindowLongPtr64(hWnd, nIndex).ToInt64();
        return GetWindowLong32(hWnd, nIndex);
    }

    private static string GetClass(IntPtr hWnd) {
        StringBuilder sb = new StringBuilder(128);
        int len = GetClassName(hWnd, sb, sb.Capacity);
        return len > 0 ? sb.ToString() : string.Empty;
    }

    private static bool IsCloaked(IntPtr hWnd) {
        int cloaked;
        int hr = DwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, out cloaked, Marshal.SizeOf(typeof(int)));
        return hr == 0 && cloaked != 0;
    }

    private static bool TryGetVisualRect(IntPtr hWnd, out RECT rect) {
        int hr = DwmGetWindowAttribute(hWnd, DWMWA_EXTENDED_FRAME_BOUNDS, out rect, Marshal.SizeOf(typeof(RECT)));
        if (hr == 0) return true;
        return GetWindowRect(hWnd, out rect);
    }

    private static bool IsDesktopHost(IntPtr hWnd, string cls) {
        return hWnd == GetDesktopWindow()
            || hWnd == GetShellWindow()
            || string.Equals(cls, "Progman", StringComparison.OrdinalIgnoreCase)
            || string.Equals(cls, "WorkerW", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsFullscreenOnMonitor(IntPtr islandHwnd, uint islandPid) {
        IntPtr islandMonitor = MonitorFromWindow(islandHwnd, MONITOR_DEFAULTTONEAREST);
        if (islandMonitor == IntPtr.Zero) {
            POINT origin = new POINT { X = 0, Y = 0 };
            islandMonitor = MonitorFromPoint(origin, MONITOR_DEFAULTTOPRIMARY);
        }
        if (islandMonitor == IntPtr.Zero) return false;

        MONITORINFO mi = new MONITORINFO();
        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        if (!GetMonitorInfo(islandMonitor, ref mi)) return false;

        int quns = 0;
        bool hasQuns = SHQueryUserNotificationState(out quns) == 0;
        bool qunsExclusive = hasQuns && (quns == QUNS_RUNNING_D3D_FULL_SCREEN || quns == QUNS_PRESENTATION_MODE);

        IntPtr fg = GetForegroundWindow();
        if (fg == IntPtr.Zero) {
            return qunsExclusive;
        }
        if (fg == islandHwnd || fg == GetDesktopWindow() || fg == GetShellWindow()) return false;

        uint fgPid;
        GetWindowThreadProcessId(fg, out fgPid);
        if (fgPid == islandPid) return false;

        if (!IsWindowVisible(fg) || IsIconic(fg) || IsCloaked(fg)) return false;

        string cls = GetClass(fg);
        if (DesktopAndShellClasses.Contains(cls)) return false;

        IntPtr fgMonitor = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
        if (fgMonitor != islandMonitor) return false;

        if (qunsExclusive) return true;

        RECT rect;
        if (!TryGetVisualRect(fg, out rect)) return false;

        RECT mon = mi.rcMonitor;
        bool coversMonitor = rect.Left <= mon.Left && rect.Top <= mon.Top
            && rect.Right >= mon.Right && rect.Bottom >= mon.Bottom;
        if (!coversMonitor) return false;

        long style = GetWindowLongVal(fg, GWL_STYLE);
        bool hasStandardFrame = (style & WS_CAPTION) == WS_CAPTION && (style & WS_THICKFRAME) != 0;
        if (IsZoomed(fg) && hasStandardFrame) {
            return false;
        }

        return true;
    }

    private static bool NeedsTopmostRestore(IntPtr islandHwnd, bool allowVisibilityRestore) {
        if (IsIconic(islandHwnd)) return true;
        if (allowVisibilityRestore && !IsWindowVisible(islandHwnd)) return true;

        long exStyle = GetWindowLongVal(islandHwnd, GWL_EXSTYLE);
        if ((exStyle & WS_EX_TOPMOST) == 0) return true;

        IntPtr cur = GetWindow(islandHwnd, GW_HWNDPREV);
        int guard = 0;
        while (cur != IntPtr.Zero && guard++ < 128) {
            if (IsWindowVisible(cur) && !IsCloaked(cur)) {
                string cls = GetClass(cur);
                if (IsDesktopHost(cur, cls)) {
                    return true;
                }
                if (!AllowedOverlayClasses.Contains(cls)) {
                    RECT r;
                    if (GetWindowRect(cur, out r) && (r.Right - r.Left) > 0 && (r.Bottom - r.Top) > 0) {
                        long curEx = GetWindowLongVal(cur, GWL_EXSTYLE);
                        if ((curEx & WS_EX_TOPMOST) == 0) {
                            return true;
                        }
                    }
                }
            }
            cur = GetWindow(cur, GW_HWNDPREV);
        }
        return false;
    }

    public static void Run(long hwndValue, uint islandPid, bool initialUserHidden) {
        try {
            if (SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) == IntPtr.Zero) {
                SetProcessDPIAware();
            }
        } catch {
            try { SetProcessDPIAware(); } catch {}
        }

        IntPtr islandHwnd = new IntPtr(hwndValue);
        Stopwatch clock = Stopwatch.StartNew();
        bool lastFullscreen = false;
        bool lastPointerBusy = false;
        long lastSurfaceCheckAt = -150;
        long fullscreenClearedAt = -1;
        long lastRestoreAt = -1;
        int userHidden = initialUserHidden ? 1 : 0;
        int stdinClosed = 0;
        string cachedChimePath = null;
        System.IO.MemoryStream cachedChimeStream = null;
        System.Media.SoundPlayer cachedChimePlayer = null;
        string cachedWarmPath = null;
        System.IO.MemoryStream cachedWarmStream = null;
        System.Media.SoundPlayer cachedWarmPlayer = null;

        Action<string> ensureChimeLoaded = (wavPath) => {
            if (string.IsNullOrEmpty(wavPath) || !System.IO.File.Exists(wavPath)) return;
            if (cachedChimePlayer != null && string.Equals(cachedChimePath, wavPath, StringComparison.OrdinalIgnoreCase)) return;
            try {
                byte[] bytes = System.IO.File.ReadAllBytes(wavPath);
                var ms = new System.IO.MemoryStream(bytes, false);
                var sp = new System.Media.SoundPlayer(ms);
                sp.Load();
                if (cachedChimePlayer != null) { try { cachedChimePlayer.Dispose(); } catch {} }
                if (cachedChimeStream != null) { try { cachedChimeStream.Dispose(); } catch {} }
                cachedChimePath = wavPath;
                cachedChimeStream = ms;
                cachedChimePlayer = sp;
            } catch {}
        };

        Thread reader = new Thread(() => {
            try {
                string cmd;
                while ((cmd = Console.ReadLine()) != null) {
                    if (cmd == "hidden:1") {
                        Interlocked.Exchange(ref userHidden, 1);
                    } else if (cmd == "hidden:0") {
                        Interlocked.Exchange(ref userHidden, 0);
                    } else if (cmd.StartsWith("preload-chime:", StringComparison.Ordinal)) {
                        ensureChimeLoaded(cmd.Substring(14).Trim());
                    } else if (cmd.StartsWith("warm-chime:", StringComparison.Ordinal)) {
                        string warmPath = cmd.Substring(11).Trim();
                        if (warmPath.Length > 0 && System.IO.File.Exists(warmPath)) {
                            try {
                                if (cachedWarmPlayer == null || !string.Equals(cachedWarmPath, warmPath, StringComparison.OrdinalIgnoreCase)) {
                                    byte[] bytes = System.IO.File.ReadAllBytes(warmPath);
                                    var ms = new System.IO.MemoryStream(bytes, false);
                                    var sp = new System.Media.SoundPlayer(ms);
                                    sp.Load();
                                    cachedWarmPath = warmPath;
                                    cachedWarmStream = ms;
                                    cachedWarmPlayer = sp;
                                }
                                if (cachedWarmStream != null) cachedWarmStream.Position = 0;
                                cachedWarmPlayer.Play();
                            } catch {}
                        }
                    } else if (cmd.StartsWith("chime:", StringComparison.Ordinal)) {
                        string wavPath = cmd.Substring(6).Trim();
                        ensureChimeLoaded(wavPath);
                        if (cachedChimePlayer != null) {
                            try {
                                if (cachedChimeStream != null) cachedChimeStream.Position = 0;
                                cachedChimePlayer.Play();
                            } catch {}
                        }
                    }
                }
            } catch {
            } finally {
                Interlocked.Exchange(ref stdinClosed, 1);
            }
        });
        reader.IsBackground = true;
        reader.Start();

        Console.WriteLine("ready");
        Console.Out.Flush();

        while (IsWindow(islandHwnd) && Volatile.Read(ref stdinClosed) == 0) {
            long now = clock.ElapsedMilliseconds;
            if (now - lastSurfaceCheckAt >= 150) {
                lastSurfaceCheckAt = now;
                bool fullscreen = IsFullscreenOnMonitor(islandHwnd, islandPid);

                if (fullscreen != lastFullscreen) {
                    lastFullscreen = fullscreen;
                    if (!fullscreen) fullscreenClearedAt = now;
                    Console.WriteLine(fullscreen ? "fullscreen:1" : "fullscreen:0");
                    Console.Out.Flush();
                }

                if (!fullscreen && Volatile.Read(ref userHidden) == 0) {
                    bool allowVisibilityRestore = fullscreenClearedAt < 0 || (now - fullscreenClearedAt) > 350;
                    if (NeedsTopmostRestore(islandHwnd, allowVisibilityRestore)) {
                        if (lastRestoreAt < 0 || (now - lastRestoreAt) > 250) {
                            lastRestoreAt = now;
                            if (IsIconic(islandHwnd) || (allowVisibilityRestore && !IsWindowVisible(islandHwnd))) {
                                ShowWindow(islandHwnd, SW_SHOWNOACTIVATE);
                            }
                            uint swpFlags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
                            if (allowVisibilityRestore) swpFlags |= SWP_SHOWWINDOW;
                            SetWindowPos(
                                islandHwnd,
                                HWND_TOPMOST,
                                0, 0, 0, 0,
                                swpFlags
                            );
                            Console.WriteLine("restored");
                            Console.Out.Flush();
                        }
                    }
                }
            }

            bool idlePolling = lastFullscreen || Volatile.Read(ref userHidden) != 0;
            if (idlePolling) {
                if (lastPointerBusy) {
                    lastPointerBusy = false;
                    Console.WriteLine("pointer-busy:0");
                    Console.Out.Flush();
                }
                Thread.Sleep(150);
            } else {
                bool pointerBusy = IsPointerActionActive();
                if (pointerBusy != lastPointerBusy) {
                    lastPointerBusy = pointerBusy;
                    Console.WriteLine(pointerBusy ? "pointer-busy:1" : "pointer-busy:0");
                    Console.Out.Flush();
                }
                Thread.Sleep(16);
            }
        }
    }
}
"@

$line = [Console]::ReadLine()
if ($line -match '^([0-9]+)\s+([0-9]+)(?:\s+([01]))?$') {
    [IslandSurfaceWatcher]::Run([long]$Matches[1], [uint32]$Matches[2], $Matches[3] -eq '1')
}
