using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Media;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Windows.Foundation;
using Windows.Media.Control;
using Windows.Storage.Streams;

[assembly: AssemblyTitle("Island Helper")]
[assembly: AssemblyProduct("Island")]
[assembly: AssemblyCompany("Island")]
[assembly: AssemblyDescription("Native Windows helper for Island surface monitoring and media integration.")]
[assembly: AssemblyVersion("1.2.1.0")]
[assembly: AssemblyFileVersion("1.2.1.0")]

namespace IslandHelper
{
    internal static class JsonWriter
    {
        public static void AppendEscapedString(StringBuilder sb, string value)
        {
            if (value == null)
            {
                sb.Append("null");
                return;
            }
            sb.Append('"');
            for (int i = 0; i < value.Length; i++)
            {
                char c = value[i];
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20)
                        {
                            sb.Append("\\u");
                            sb.Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        }
                        else
                        {
                            sb.Append(c);
                        }
                        break;
                }
            }
            sb.Append('"');
        }

        public static void AppendProp(StringBuilder sb, string name, string value, ref bool first)
        {
            if (!first) sb.Append(',');
            first = false;
            AppendEscapedString(sb, name);
            sb.Append(':');
            AppendEscapedString(sb, value);
        }

        public static void AppendProp(StringBuilder sb, string name, bool value, ref bool first)
        {
            if (!first) sb.Append(',');
            first = false;
            AppendEscapedString(sb, name);
            sb.Append(value ? ":true" : ":false");
        }

        public static void AppendProp(StringBuilder sb, string name, long value, ref bool first)
        {
            if (!first) sb.Append(',');
            first = false;
            AppendEscapedString(sb, name);
            sb.Append(':');
            sb.Append(value.ToString(CultureInfo.InvariantCulture));
        }

        public static void AppendProp(StringBuilder sb, string name, double value, ref bool first)
        {
            if (!first) sb.Append(',');
            first = false;
            AppendEscapedString(sb, name);
            sb.Append(':');
            if (double.IsNaN(value) || double.IsInfinity(value))
            {
                sb.Append("null");
            }
            else
            {
                sb.Append(value.ToString("0.###", CultureInfo.InvariantCulture));
            }
        }

        public static void AppendRawProp(StringBuilder sb, string name, string rawJson, ref bool first)
        {
            if (!first) sb.Append(',');
            first = false;
            AppendEscapedString(sb, name);
            sb.Append(':');
            sb.Append(rawJson);
        }
    }

    internal static class Ipc
    {
        private static readonly object WriteLock = new object();

        public static void Emit(string jsonLine)
        {
            lock (WriteLock)
            {
                try
                {
                    Console.Out.WriteLine(jsonLine);
                    Console.Out.Flush();
                }
                catch
                {
                }
            }
        }

        public static void EmitSimple(string channel, string type)
        {
            StringBuilder sb = new StringBuilder(64);
            sb.Append("{\"ch\":");
            JsonWriter.AppendEscapedString(sb, channel);
            sb.Append(",\"type\":");
            JsonWriter.AppendEscapedString(sb, type);
            sb.Append('}');
            Emit(sb.ToString());
        }

        public static void EmitBool(string channel, string type, bool value)
        {
            StringBuilder sb = new StringBuilder(80);
            sb.Append("{\"ch\":");
            JsonWriter.AppendEscapedString(sb, channel);
            sb.Append(",\"type\":");
            JsonWriter.AppendEscapedString(sb, type);
            sb.Append(",\"value\":");
            sb.Append(value ? "true" : "false");
            sb.Append('}');
            Emit(sb.ToString());
        }

        public static void EmitError(string channel, string message)
        {
            StringBuilder sb = new StringBuilder(128);
            sb.Append("{\"ch\":");
            JsonWriter.AppendEscapedString(sb, channel);
            sb.Append(",\"type\":\"error\",\"message\":");
            JsonWriter.AppendEscapedString(sb, message ?? string.Empty);
            sb.Append('}');
            Emit(sb.ToString());
        }
    }

    internal static class SurfaceWatcher
    {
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

        private static readonly HashSet<string> DesktopAndShellClasses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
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

        private static readonly HashSet<string> AllowedOverlayClasses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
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
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MONITORINFO
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct GUITHREADINFO
        {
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

        [DllImport("user32.dll")]
        private static extern bool GetCursorPos(out POINT lpPoint);

        private static readonly object ChimeLock = new object();
        private static string _cachedChimePath;
        private static MemoryStream _cachedChimeStream;
        private static SoundPlayer _cachedChimePlayer;
        private static string _cachedWarmPath;
        private static MemoryStream _cachedWarmStream;
        private static SoundPlayer _cachedWarmPlayer;

        private static int _generation;
        private static int _userHidden;
        private static int _hideInFullscreen = 1;
        private static int _paused;
        private static int _forceSurfaceCheck;
        private static int _stopping;

        public static void InitDpi()
        {
            try
            {
                if (SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) == IntPtr.Zero)
                {
                    SetProcessDPIAware();
                }
            }
            catch
            {
                try { SetProcessDPIAware(); } catch { }
            }
        }

        public static void HandleCommand(string cmd)
        {
            if (string.IsNullOrEmpty(cmd)) return;

            if (cmd.StartsWith("init ", StringComparison.Ordinal))
            {
                string[] parts = cmd.Substring(5).Trim().Split(new char[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
                long hwndVal;
                uint pidVal;
                if (parts.Length >= 2 && long.TryParse(parts[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out hwndVal)
                    && uint.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out pidVal))
                {
                    bool initHidden = parts.Length >= 3 && parts[2] == "1";
                    bool initHideFs = parts.Length >= 4 ? parts[3] == "1" : true;
                    bool initPaused = parts.Length >= 5 && parts[4] == "1";
                    Start(hwndVal, pidVal, initHidden, initHideFs, initPaused);
                }
            }
            else if (cmd == "stop")
            {
                Stop();
            }
            else if (cmd == "hidden:1")
            {
                Interlocked.Exchange(ref _userHidden, 1);
            }
            else if (cmd == "hidden:0")
            {
                Interlocked.Exchange(ref _userHidden, 0);
            }
            else if (cmd == "hide-fullscreen:1")
            {
                Interlocked.Exchange(ref _hideInFullscreen, 1);
                Interlocked.Exchange(ref _forceSurfaceCheck, 1);
            }
            else if (cmd == "hide-fullscreen:0")
            {
                Interlocked.Exchange(ref _hideInFullscreen, 0);
                Interlocked.Exchange(ref _forceSurfaceCheck, 1);
            }
            else if (cmd == "paused:1")
            {
                Interlocked.Exchange(ref _paused, 1);
            }
            else if (cmd == "paused:0")
            {
                Interlocked.Exchange(ref _paused, 0);
                Interlocked.Exchange(ref _forceSurfaceCheck, 1);
            }
            else if (cmd.StartsWith("preload-chime:", StringComparison.Ordinal))
            {
                EnsureChimeLoaded(cmd.Substring(14).Trim());
            }
            else if (cmd.StartsWith("warm-chime:", StringComparison.Ordinal))
            {
                WarmChime(cmd.Substring(11).Trim());
            }
            else if (cmd.StartsWith("chime:", StringComparison.Ordinal))
            {
                PlayChime(cmd.Substring(6).Trim());
            }
        }

        private static void EnsureChimeLoaded(string wavPath)
        {
            if (string.IsNullOrEmpty(wavPath) || !File.Exists(wavPath)) return;
            lock (ChimeLock)
            {
                if (_cachedChimePlayer != null && string.Equals(_cachedChimePath, wavPath, StringComparison.OrdinalIgnoreCase))
                {
                    return;
                }
                try
                {
                    byte[] bytes = File.ReadAllBytes(wavPath);
                    MemoryStream ms = new MemoryStream(bytes, false);
                    SoundPlayer sp = new SoundPlayer(ms);
                    sp.Load();
                    DisposePlayer(ref _cachedChimePlayer, ref _cachedChimeStream);
                    _cachedChimePath = wavPath;
                    _cachedChimeStream = ms;
                    _cachedChimePlayer = sp;
                }
                catch
                {
                }
            }
        }

        private static void WarmChime(string warmPath)
        {
            if (string.IsNullOrEmpty(warmPath) || !File.Exists(warmPath)) return;
            lock (ChimeLock)
            {
                try
                {
                    if (_cachedWarmPlayer == null || !string.Equals(_cachedWarmPath, warmPath, StringComparison.OrdinalIgnoreCase))
                    {
                        byte[] bytes = File.ReadAllBytes(warmPath);
                        MemoryStream ms = new MemoryStream(bytes, false);
                        SoundPlayer sp = new SoundPlayer(ms);
                        sp.Load();
                        DisposePlayer(ref _cachedWarmPlayer, ref _cachedWarmStream);
                        _cachedWarmPath = warmPath;
                        _cachedWarmStream = ms;
                        _cachedWarmPlayer = sp;
                    }
                    if (_cachedWarmStream != null) _cachedWarmStream.Position = 0;
                    _cachedWarmPlayer.Play();
                }
                catch
                {
                }
            }
        }

        private static void PlayChime(string wavPath)
        {
            EnsureChimeLoaded(wavPath);
            lock (ChimeLock)
            {
                if (_cachedChimePlayer != null)
                {
                    try
                    {
                        if (_cachedChimeStream != null) _cachedChimeStream.Position = 0;
                        _cachedChimePlayer.Play();
                    }
                    catch
                    {
                    }
                }
            }
        }

        private static void DisposePlayer(ref SoundPlayer player, ref MemoryStream stream)
        {
            if (player != null)
            {
                try { player.Dispose(); } catch { }
                player = null;
            }
            if (stream != null)
            {
                try { stream.Dispose(); } catch { }
                stream = null;
            }
        }

        public static void DisposeAll()
        {
            Stop();
            lock (ChimeLock)
            {
                DisposePlayer(ref _cachedChimePlayer, ref _cachedChimeStream);
                DisposePlayer(ref _cachedWarmPlayer, ref _cachedWarmStream);
                _cachedChimePath = null;
                _cachedWarmPath = null;
            }
        }

        public static void Stop()
        {
            Interlocked.Increment(ref _generation);
            Interlocked.Exchange(ref _stopping, 1);
        }

        private static void Start(long hwndValue, uint islandPid, bool initialUserHidden, bool initialHideInFullscreen, bool initialPaused)
        {
            int myGen = Interlocked.Increment(ref _generation);
            Interlocked.Exchange(ref _stopping, 0);
            Interlocked.Exchange(ref _userHidden, initialUserHidden ? 1 : 0);
            Interlocked.Exchange(ref _hideInFullscreen, initialHideInFullscreen ? 1 : 0);
            Interlocked.Exchange(ref _paused, initialPaused ? 1 : 0);
            Interlocked.Exchange(ref _forceSurfaceCheck, 1);

            Thread t = new Thread(delegate()
            {
                try
                {
                    RunLoop(myGen, new IntPtr(hwndValue), islandPid);
                }
                catch (Exception ex)
                {
                    Ipc.EmitError("surface", ex.Message);
                }
            });
            t.IsBackground = true;
            t.Name = "IslandSurfaceWatcher";
            t.Start();
        }

        private static bool IsCursorNearMonitorTop(IntPtr islandHwnd, int thresholdPx)
        {
            POINT pt;
            if (!GetCursorPos(out pt)) return false;
            IntPtr islandMonitor = MonitorFromWindow(islandHwnd, MONITOR_DEFAULTTONEAREST);
            if (islandMonitor == IntPtr.Zero)
            {
                POINT origin = new POINT { X = 0, Y = 0 };
                islandMonitor = MonitorFromPoint(origin, MONITOR_DEFAULTTOPRIMARY);
            }
            if (islandMonitor == IntPtr.Zero) return false;
            MONITORINFO mi = new MONITORINFO();
            mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            if (!GetMonitorInfo(islandMonitor, ref mi)) return false;
            RECT mon = mi.rcMonitor;
            return pt.X >= mon.Left && pt.X <= mon.Right
                && pt.Y >= mon.Top - 8 && pt.Y <= mon.Top + thresholdPx;
        }

        private static bool IsPointerActionActive()
        {
            if ((GetAsyncKeyState(VK_LBUTTON) & 0x8000) != 0
                || (GetAsyncKeyState(VK_RBUTTON) & 0x8000) != 0
                || (GetAsyncKeyState(VK_MBUTTON) & 0x8000) != 0
                || (GetAsyncKeyState(VK_XBUTTON1) & 0x8000) != 0
                || (GetAsyncKeyState(VK_XBUTTON2) & 0x8000) != 0)
            {
                return true;
            }
            GUITHREADINFO gti = new GUITHREADINFO();
            gti.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
            if (GetGUIThreadInfo(0, ref gti))
            {
                if ((gti.flags & GUI_INMOVESIZE) != 0 || gti.hwndMoveSize != IntPtr.Zero)
                {
                    return true;
                }
            }
            return false;
        }

        private static long GetWindowLongVal(IntPtr hWnd, int nIndex)
        {
            if (IntPtr.Size == 8) return GetWindowLongPtr64(hWnd, nIndex).ToInt64();
            return GetWindowLong32(hWnd, nIndex);
        }

        private static string GetClass(IntPtr hWnd)
        {
            StringBuilder sb = new StringBuilder(128);
            int len = GetClassName(hWnd, sb, sb.Capacity);
            return len > 0 ? sb.ToString() : string.Empty;
        }

        private static bool IsCloaked(IntPtr hWnd)
        {
            int cloaked;
            int hr = DwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, out cloaked, Marshal.SizeOf(typeof(int)));
            return hr == 0 && cloaked != 0;
        }

        private static bool TryGetVisualRect(IntPtr hWnd, out RECT rect)
        {
            int hr = DwmGetWindowAttribute(hWnd, DWMWA_EXTENDED_FRAME_BOUNDS, out rect, Marshal.SizeOf(typeof(RECT)));
            if (hr == 0) return true;
            return GetWindowRect(hWnd, out rect);
        }

        private static bool IsDesktopHost(IntPtr hWnd, string cls)
        {
            return hWnd == GetDesktopWindow()
                || hWnd == GetShellWindow()
                || string.Equals(cls, "Progman", StringComparison.OrdinalIgnoreCase)
                || string.Equals(cls, "WorkerW", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsFullscreenStyleAndBounds(RECT rect, RECT mon, RECT work, long style, bool zoomed)
        {
            bool coversMonitor = rect.Left <= mon.Left && rect.Top <= mon.Top
                && rect.Right >= mon.Right && rect.Bottom >= mon.Bottom;
            if (!coversMonitor) return false;

            bool hasCaption = (style & WS_CAPTION) == WS_CAPTION;
            bool hasThickFrame = (style & WS_THICKFRAME) != 0;
            if (zoomed && hasCaption && hasThickFrame)
            {
                return false;
            }
            bool autoHideTaskbarWorkArea = Math.Abs(work.Left - mon.Left) <= 2
                && Math.Abs(work.Top - mon.Top) <= 2
                && Math.Abs(work.Right - mon.Right) <= 2
                && Math.Abs(work.Bottom - mon.Bottom) <= 2;
            // Entering fullscreen from a maximized window drops caption and thickframe
            // while retaining IsZoomed and WS_MAXIMIZEBOX (a capability, not a frame).
            if (zoomed && autoHideTaskbarWorkArea && (hasCaption || hasThickFrame))
            {
                return false;
            }

            return true;
        }

        private static bool UpdateFullscreenState(bool fullscreen, ref bool? lastFullscreen, ref long fullscreenClearedAt, long now)
        {
            if (lastFullscreen.HasValue && fullscreen == lastFullscreen.Value)
            {
                return false;
            }
            if (lastFullscreen == true && !fullscreen)
            {
                fullscreenClearedAt = now;
            }
            lastFullscreen = fullscreen;
            return true;
        }

        private static bool IsFullscreenOnMonitor(IntPtr islandHwnd, uint islandPid)
        {
            IntPtr islandMonitor = MonitorFromWindow(islandHwnd, MONITOR_DEFAULTTONEAREST);
            if (islandMonitor == IntPtr.Zero)
            {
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
            if (fg == IntPtr.Zero)
            {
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

            return IsFullscreenStyleAndBounds(rect, mi.rcMonitor, mi.rcWork, GetWindowLongVal(fg, GWL_STYLE), IsZoomed(fg));
        }

        private static bool NeedsTopmostRestore(IntPtr islandHwnd, bool allowVisibilityRestore)
        {
            if (IsIconic(islandHwnd)) return true;
            if (allowVisibilityRestore && !IsWindowVisible(islandHwnd)) return true;

            long exStyle = GetWindowLongVal(islandHwnd, GWL_EXSTYLE);
            if ((exStyle & WS_EX_TOPMOST) == 0) return true;

            IntPtr cur = GetWindow(islandHwnd, GW_HWNDPREV);
            int guard = 0;
            while (cur != IntPtr.Zero && guard++ < 128)
            {
                if (IsWindowVisible(cur) && !IsCloaked(cur))
                {
                    string cls = GetClass(cur);
                    if (IsDesktopHost(cur, cls))
                    {
                        return true;
                    }
                    if (!AllowedOverlayClasses.Contains(cls))
                    {
                        RECT r;
                        if (GetWindowRect(cur, out r) && (r.Right - r.Left) > 0 && (r.Bottom - r.Top) > 0)
                        {
                            long curEx = GetWindowLongVal(cur, GWL_EXSTYLE);
                            if ((curEx & WS_EX_TOPMOST) == 0)
                            {
                                return true;
                            }
                        }
                    }
                }
                cur = GetWindow(cur, GW_HWNDPREV);
            }
            return false;
        }

        private static void RunLoop(int myGen, IntPtr islandHwnd, uint islandPid)
        {
            Stopwatch clock = Stopwatch.StartNew();
            bool? lastFullscreen = null;
            bool lastPointerBusy = false;
            long lastSurfaceCheckAt = -150;
            long fullscreenClearedAt = -1;
            long lastRestoreAt = -1;

            Ipc.EmitSimple("surface", "ready");

            while (Volatile.Read(ref _generation) == myGen && Volatile.Read(ref _stopping) == 0 && !Program.IsExiting && IsWindow(islandHwnd))
            {
                if (Volatile.Read(ref _paused) != 0)
                {
                    if (lastPointerBusy)
                    {
                        lastPointerBusy = false;
                        Ipc.EmitBool("surface", "pointer-busy", false);
                    }
                    Thread.Sleep(350);
                    continue;
                }

                long now = clock.ElapsedMilliseconds;
                bool forceCheck = Interlocked.Exchange(ref _forceSurfaceCheck, 0) != 0;
                if (forceCheck || now - lastSurfaceCheckAt >= 150)
                {
                    lastSurfaceCheckAt = now;
                    bool fullscreen = IsFullscreenOnMonitor(islandHwnd, islandPid);

                    if (UpdateFullscreenState(fullscreen, ref lastFullscreen, ref fullscreenClearedAt, now))
                    {
                        Ipc.EmitBool("surface", "fullscreen", fullscreen);
                    }

                    bool suppressForFullscreen = fullscreen && Volatile.Read(ref _hideInFullscreen) != 0;
                    if (!suppressForFullscreen && Volatile.Read(ref _userHidden) == 0)
                    {
                        bool allowVisibilityRestore = fullscreenClearedAt < 0 || (now - fullscreenClearedAt) > 350;
                        if (NeedsTopmostRestore(islandHwnd, allowVisibilityRestore))
                        {
                            if (lastRestoreAt < 0 || (now - lastRestoreAt) > 250)
                            {
                                lastRestoreAt = now;
                                if (IsIconic(islandHwnd) || (allowVisibilityRestore && !IsWindowVisible(islandHwnd)))
                                {
                                    ShowWindow(islandHwnd, SW_SHOWNOACTIVATE);
                                }
                                uint swpFlags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
                                if (allowVisibilityRestore) swpFlags |= SWP_SHOWWINDOW;
                                SetWindowPos(islandHwnd, HWND_TOPMOST, 0, 0, 0, 0, swpFlags);
                                Ipc.EmitSimple("surface", "restored");
                            }
                        }
                    }
                }

                bool idlePolling = (lastFullscreen == true && Volatile.Read(ref _hideInFullscreen) != 0) || Volatile.Read(ref _userHidden) != 0;
                if (idlePolling)
                {
                    if (lastPointerBusy)
                    {
                        lastPointerBusy = false;
                        Ipc.EmitBool("surface", "pointer-busy", false);
                    }
                    Thread.Sleep(250);
                }
                else
                {
                    bool pointerBusy = IsPointerActionActive();
                    if (pointerBusy != lastPointerBusy)
                    {
                        lastPointerBusy = pointerBusy;
                        Ipc.EmitBool("surface", "pointer-busy", pointerBusy);
                    }
                    if (pointerBusy)
                    {
                        Thread.Sleep(16);
                    }
                    else if (IsCursorNearMonitorTop(islandHwnd, 160))
                    {
                        Thread.Sleep(24);
                    }
                    else
                    {
                        Thread.Sleep(120);
                    }
                }
            }

            if (lastPointerBusy && Volatile.Read(ref _generation) == myGen)
            {
                Ipc.EmitBool("surface", "pointer-busy", false);
            }
        }
    }

    internal static class AudioProbe
    {
        [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
        private class MMDeviceEnumeratorCom { }

        [Guid("7991EEC9-7E89-4D85-8390-6C703CEC60C0"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMNotificationClient
        {
            [PreserveSig] int OnDeviceStateChanged([MarshalAs(UnmanagedType.LPWStr)] string pwstrDeviceId, int dwNewState);
            [PreserveSig] int OnDeviceAdded([MarshalAs(UnmanagedType.LPWStr)] string pwstrDeviceId);
            [PreserveSig] int OnDeviceRemoved([MarshalAs(UnmanagedType.LPWStr)] string pwstrDeviceId);
            [PreserveSig] int OnDefaultDeviceChanged(int flow, int role, [MarshalAs(UnmanagedType.LPWStr)] string pwstrDefaultDeviceId);
            [PreserveSig] int OnPropertyValueChanged([MarshalAs(UnmanagedType.LPWStr)] string pwstrDeviceId, IntPtr key);
        }

        [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDeviceEnumerator
        {
            [PreserveSig] int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
            [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
            [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);
            [PreserveSig] int RegisterEndpointNotificationCallback(IMMNotificationClient pClient);
            [PreserveSig] int UnregisterEndpointNotificationCallback(IMMNotificationClient pClient);
        }

        [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDevice
        {
            [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
            [PreserveSig] int OpenPropertyStore(int stgmAccess, out IntPtr ppProperties);
            [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
            [PreserveSig] int GetState(out int pdwState);
        }

        [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioSessionManager2
        {
            [PreserveSig] int GetAudioSessionControl(IntPtr AudioSessionGuid, int StreamFlags, out IntPtr SessionControl);
            [PreserveSig] int GetSimpleAudioVolume(IntPtr AudioSessionGuid, int StreamFlags, out IntPtr AudioVolume);
            [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
        }

        [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioSessionEnumerator
        {
            [PreserveSig] int GetCount(out int SessionCount);
            [PreserveSig] int GetSession(int SessionCount, out IAudioSessionControl Session);
        }

        [Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioSessionControl
        {
            [PreserveSig] int GetState(out int pRetVal);
        }

        [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioSessionControl2
        {
            [PreserveSig] int GetState(out int pRetVal);
            [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
            [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
            [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
            [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
            [PreserveSig] int GetGroupingParam(out Guid pRetVal);
            [PreserveSig] int SetGroupingParam(ref Guid Override, ref Guid EventContext);
            [PreserveSig] int RegisterAudioSessionNotification(IntPtr NewNotifications);
            [PreserveSig] int UnregisterAudioSessionNotification(IntPtr NewNotifications);
            [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
            [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
            [PreserveSig] int GetProcessId(out uint pRetVal);
            [PreserveSig] int IsSystemSoundsSession();
            [PreserveSig] int SetDuckingPreference(bool optOut);
        }

        [Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioMeterInformation
        {
            [PreserveSig] int GetPeakValue(out float pfPeak);
        }

        [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface ISimpleAudioVolume
        {
            [PreserveSig] int SetMasterVolume(float fLevel, ref Guid EventContext);
            [PreserveSig] int GetMasterVolume(out float pfLevel);
            [PreserveSig] int SetMute(bool bMute, ref Guid EventContext);
            [PreserveSig] int GetMute(out bool pbMute);
        }

        [ComVisible(true)]
        private sealed class NotificationClient : IMMNotificationClient
        {
            public int OnDeviceStateChanged(string pwstrDeviceId, int dwNewState) { return 0; }
            public int OnDeviceAdded(string pwstrDeviceId) { return 0; }
            public int OnDeviceRemoved(string pwstrDeviceId) { return 0; }
            public int OnDefaultDeviceChanged(int flow, int role, string pwstrDefaultDeviceId)
            {
                // eRender == 0, eMultimedia == 1, eConsole == 0
                if (flow == 0 && (role == 1 || role == 0))
                {
                    Interlocked.Exchange(ref _deviceDirty, 1);
                }
                return 0;
            }
            public int OnPropertyValueChanged(string pwstrDeviceId, IntPtr key) { return 0; }
        }

        private sealed class PidCacheEntry
        {
            public string Name;
            public long ResolvedAtMs;
        }

        public sealed class AudioSnapshot
        {
            public float MasterPeak;
            public readonly Dictionary<string, float> ProcessPeaks = new Dictionary<string, float>(StringComparer.OrdinalIgnoreCase);
        }

        private static readonly Guid IID_IAudioSessionManager2 = new Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");
        private static readonly Guid IID_IAudioMeterInformation = new Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064");
        private static readonly object CacheLock = new object();
        private static readonly Stopwatch PidClock = Stopwatch.StartNew();
        private static readonly Dictionary<uint, PidCacheEntry> PidNameCache = new Dictionary<uint, PidCacheEntry>();

        private static IMMDeviceEnumerator _enumerator;
        private static NotificationClient _notificationClient;
        private static bool _callbackRegistered;
        private static IMMDevice _device;
        private static IAudioMeterInformation _meter;
        private static IAudioSessionManager2 _sessionManager;
        private static int _deviceDirty = 1;

        private static void ReleaseCom(object obj)
        {
            if (obj != null)
            {
                try { Marshal.ReleaseComObject(obj); } catch { }
            }
        }

        private static void ReleaseDeviceInterfacesLocked()
        {
            if (_sessionManager != null)
            {
                ReleaseCom(_sessionManager);
                _sessionManager = null;
            }
            if (_meter != null)
            {
                ReleaseCom(_meter);
                _meter = null;
            }
            if (_device != null)
            {
                ReleaseCom(_device);
                _device = null;
            }
        }

        public static void DisposeAll()
        {
            lock (CacheLock)
            {
                ReleaseDeviceInterfacesLocked();
                if (_enumerator != null)
                {
                    if (_callbackRegistered && _notificationClient != null)
                    {
                        try { _enumerator.UnregisterEndpointNotificationCallback(_notificationClient); } catch { }
                        _callbackRegistered = false;
                    }
                    ReleaseCom(_enumerator);
                    _enumerator = null;
                }
                _notificationClient = null;
                PidNameCache.Clear();
                Interlocked.Exchange(ref _deviceDirty, 1);
            }
        }

        private static bool EnsureInterfacesLocked()
        {
            if (Interlocked.Exchange(ref _deviceDirty, 0) != 0)
            {
                ReleaseDeviceInterfacesLocked();
            }

            if (_enumerator == null)
            {
                try
                {
                    _enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
                    if (_notificationClient == null) _notificationClient = new NotificationClient();
                    int cbHr = _enumerator.RegisterEndpointNotificationCallback(_notificationClient);
                    _callbackRegistered = (cbHr == 0);
                }
                catch
                {
                    DisposeAll();
                    return false;
                }
            }

            if (_device == null)
            {
                IMMDevice dev;
                int hr = _enumerator.GetDefaultAudioEndpoint(0, 1, out dev);
                if (hr != 0 || dev == null)
                {
                    ReleaseDeviceInterfacesLocked();
                    return false;
                }
                _device = dev;
            }

            if (_meter == null)
            {
                Guid meterGuid = IID_IAudioMeterInformation;
                object meterObj;
                int hr = _device.Activate(ref meterGuid, 23, IntPtr.Zero, out meterObj);
                if (hr == 0 && meterObj != null)
                {
                    _meter = (IAudioMeterInformation)meterObj;
                }
                else
                {
                    if (meterObj != null) ReleaseCom(meterObj);
                    ReleaseDeviceInterfacesLocked();
                    return false;
                }
            }

            if (_sessionManager == null)
            {
                Guid mgrGuid = IID_IAudioSessionManager2;
                object mgrObj;
                int hr = _device.Activate(ref mgrGuid, 23, IntPtr.Zero, out mgrObj);
                if (hr == 0 && mgrObj != null)
                {
                    _sessionManager = (IAudioSessionManager2)mgrObj;
                }
                else
                {
                    if (mgrObj != null) ReleaseCom(mgrObj);
                    ReleaseDeviceInterfacesLocked();
                    return false;
                }
            }

            return true;
        }

        private static string GetProcessNameCached(uint pid, long nowMs)
        {
            PidCacheEntry entry;
            if (PidNameCache.TryGetValue(pid, out entry) && (nowMs - entry.ResolvedAtMs) < 15000)
            {
                return entry.Name;
            }
            string name = null;
            try
            {
                using (Process proc = Process.GetProcessById((int)pid))
                {
                    name = proc.ProcessName;
                }
            }
            catch
            {
            }
            PidNameCache[pid] = new PidCacheEntry { Name = name, ResolvedAtMs = nowMs };
            return name;
        }

        private static void PrunePidCache(HashSet<uint> activePids, long nowMs)
        {
            if (PidNameCache.Count <= activePids.Count + 8) return;
            List<uint> removeKeys = null;
            foreach (KeyValuePair<uint, PidCacheEntry> kv in PidNameCache)
            {
                if (!activePids.Contains(kv.Key) && (nowMs - kv.Value.ResolvedAtMs) > 15000)
                {
                    if (removeKeys == null) removeKeys = new List<uint>();
                    removeKeys.Add(kv.Key);
                }
            }
            if (removeKeys != null)
            {
                for (int i = 0; i < removeKeys.Count; i++)
                {
                    PidNameCache.Remove(removeKeys[i]);
                }
            }
        }

        public static AudioSnapshot Sample(bool includeSessions)
        {
            AudioSnapshot snap = new AudioSnapshot();
            lock (CacheLock)
            {
                for (int attempt = 0; attempt < 2; attempt++)
                {
                    if (!EnsureInterfacesLocked()) return snap;
                    bool invalidateAndRetry = false;
                    IAudioSessionEnumerator sessionEnum = null;
                    try
                    {
                        float masterPeak;
                        int mHr = _meter.GetPeakValue(out masterPeak);
                        if (mHr != 0)
                        {
                            invalidateAndRetry = true;
                        }
                        else
                        {
                            snap.MasterPeak = masterPeak;
                        }

                        if (!invalidateAndRetry && includeSessions)
                        {
                            int eHr = _sessionManager.GetSessionEnumerator(out sessionEnum);
                            if (eHr != 0 || sessionEnum == null)
                            {
                                invalidateAndRetry = true;
                            }
                            else
                            {
                                int count;
                                if (sessionEnum.GetCount(out count) == 0 && count > 0)
                                {
                                    long nowMs = PidClock.ElapsedMilliseconds;
                                    HashSet<uint> activePids = new HashSet<uint>();
                                    for (int i = 0; i < count; i++)
                                    {
                                        IAudioSessionControl ctrl = null;
                                        try
                                        {
                                            if (sessionEnum.GetSession(i, out ctrl) != 0 || ctrl == null) continue;
                                            int state;
                                            if (ctrl.GetState(out state) != 0 || state != 1) continue;
                                            IAudioSessionControl2 ctrl2 = ctrl as IAudioSessionControl2;
                                            if (ctrl2 == null) continue;
                                            uint pid;
                                            if (ctrl2.GetProcessId(out pid) != 0 || pid == 0) continue;
                                            activePids.Add(pid);

                                            bool muted = false;
                                            float volume = 1f;
                                            ISimpleAudioVolume vol = ctrl as ISimpleAudioVolume;
                                            if (vol != null)
                                            {
                                                vol.GetMute(out muted);
                                                vol.GetMasterVolume(out volume);
                                            }
                                            if (muted || volume <= 0.001f) continue;

                                            float peak = 0f;
                                            IAudioMeterInformation meter = ctrl as IAudioMeterInformation;
                                            if (meter != null) meter.GetPeakValue(out peak);
                                            float effective = peak * volume;

                                            string name = GetProcessNameCached(pid, nowMs);
                                            if (string.IsNullOrEmpty(name)) continue;

                                            float prev;
                                            if (!snap.ProcessPeaks.TryGetValue(name, out prev) || effective > prev)
                                            {
                                                snap.ProcessPeaks[name] = effective;
                                            }
                                        }
                                        catch
                                        {
                                        }
                                        finally
                                        {
                                            ReleaseCom(ctrl);
                                        }
                                    }
                                    PrunePidCache(activePids, nowMs);
                                }
                            }
                        }
                    }
                    catch
                    {
                        invalidateAndRetry = true;
                    }
                    finally
                    {
                        ReleaseCom(sessionEnum);
                    }

                    if (!invalidateAndRetry) return snap;

                    ReleaseDeviceInterfacesLocked();
                    snap.MasterPeak = 0f;
                    snap.ProcessPeaks.Clear();
                }
            }
            return snap;
        }
    }

    internal static class StartAppsResolver
    {
        private static readonly Guid BHID_EnumItems = new Guid("94f60519-2850-4924-aa5a-d15e84868039");
        private static readonly Guid IID_IShellItem = new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
        private static readonly Guid IID_IEnumShellItems = new Guid("70629033-e363-4a28-a567-0db78006e6d7");
        private static readonly Guid IID_IShellItem2 = new Guid("7e9fb0d3-919f-4307-ab2e-9b1860310c93");

        [StructLayout(LayoutKind.Sequential, Pack = 4)]
        private struct PROPERTYKEY
        {
            public Guid fmtid;
            public uint pid;
        }

        private static readonly PROPERTYKEY PKEY_AppUserModel_ID = new PROPERTYKEY
        {
            fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"),
            pid = 5
        };

        [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IShellItem
        {
            [PreserveSig] int BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
            [PreserveSig] int GetParent(out IShellItem ppsi);
            [PreserveSig] int GetDisplayName(uint sigdnName, out IntPtr ppszName);
            [PreserveSig] int GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
            [PreserveSig] int Compare(IShellItem psi, uint hint, out int piOrder);
        }

        [ComImport, Guid("7e9fb0d3-919f-4307-ab2e-9b1860310c93"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IShellItem2
        {
            [PreserveSig] int BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
            [PreserveSig] int GetParent(out IShellItem ppsi);
            [PreserveSig] int GetDisplayName(uint sigdnName, out IntPtr ppszName);
            [PreserveSig] int GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
            [PreserveSig] int Compare(IShellItem psi, uint hint, out int piOrder);
            [PreserveSig] int GetPropertyStore(int flags, ref Guid riid, out IntPtr ppv);
            [PreserveSig] int GetPropertyStoreWithCreateObject(int flags, [MarshalAs(UnmanagedType.IUnknown)] object punkCreateObject, ref Guid riid, out IntPtr ppv);
            [PreserveSig] int GetPropertyStoreForKeys(IntPtr rgKeys, uint cKeys, int flags, ref Guid riid, out IntPtr ppv);
            [PreserveSig] int GetPropertyDescriptionList(ref PROPERTYKEY keyType, ref Guid riid, out IntPtr ppv);
            [PreserveSig] int Update(IntPtr pbc);
            [PreserveSig] int GetProperty(ref PROPERTYKEY key, out object ppropvar);
            [PreserveSig] int GetCLSID(ref PROPERTYKEY key, out Guid pclsid);
            [PreserveSig] int GetFileTime(ref PROPERTYKEY key, out System.Runtime.InteropServices.ComTypes.FILETIME pft);
            [PreserveSig] int GetInt32(ref PROPERTYKEY key, out int pi);
            [PreserveSig] int GetString(ref PROPERTYKEY key, out IntPtr ppsz);
        }

        [ComImport, Guid("70629033-e363-4a28-a567-0db78006e6d7"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IEnumShellItems
        {
            [PreserveSig] int Next(uint celt, [Out, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 0)] IShellItem[] rgelt, out uint pceltFetched);
            [PreserveSig] int Skip(uint celt);
            [PreserveSig] int Reset();
            [PreserveSig] int Clone(out IEnumShellItems ppenum);
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, out IShellItem ppv);

        public static Dictionary<string, string> Load()
        {
            Dictionary<string, string> map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            IShellItem folder = null;
            IEnumShellItems enumerator = null;
            IntPtr enumPtr = IntPtr.Zero;
            try
            {
                Guid itemGuid = IID_IShellItem;
                if (SHCreateItemFromParsingName("shell:AppsFolder", IntPtr.Zero, ref itemGuid, out folder) != 0 || folder == null)
                {
                    return map;
                }
                Guid bhid = BHID_EnumItems;
                Guid enumGuid = IID_IEnumShellItems;
                if (folder.BindToHandler(IntPtr.Zero, ref bhid, ref enumGuid, out enumPtr) != 0 || enumPtr == IntPtr.Zero)
                {
                    return map;
                }
                enumerator = (IEnumShellItems)Marshal.GetObjectForIUnknown(enumPtr);
                Marshal.Release(enumPtr);
                enumPtr = IntPtr.Zero;

                IShellItem[] batch = new IShellItem[1];
                uint fetched;
                PROPERTYKEY key = PKEY_AppUserModel_ID;
                while (enumerator.Next(1, batch, out fetched) == 0 && fetched == 1)
                {
                    IShellItem item = batch[0];
                    batch[0] = null;
                    if (item == null) continue;
                    try
                    {
                        IShellItem2 item2 = item as IShellItem2;
                        if (item2 == null) continue;

                        IntPtr aumidPtr = IntPtr.Zero;
                        IntPtr namePtr = IntPtr.Zero;
                        try
                        {
                            if (item2.GetString(ref key, out aumidPtr) == 0 && aumidPtr != IntPtr.Zero)
                            {
                                string aumid = Marshal.PtrToStringUni(aumidPtr);
                                if (!string.IsNullOrEmpty(aumid) && item2.GetDisplayName(0, out namePtr) == 0 && namePtr != IntPtr.Zero)
                                {
                                    string name = Marshal.PtrToStringUni(namePtr);
                                    if (!string.IsNullOrEmpty(name))
                                    {
                                        map[aumid] = name;
                                    }
                                }
                            }
                        }
                        finally
                        {
                            if (aumidPtr != IntPtr.Zero) Marshal.FreeCoTaskMem(aumidPtr);
                            if (namePtr != IntPtr.Zero) Marshal.FreeCoTaskMem(namePtr);
                        }
                    }
                    catch
                    {
                    }
                    finally
                    {
                        try { Marshal.ReleaseComObject(item); } catch { }
                    }
                }
            }
            catch
            {
            }
            finally
            {
                if (enumPtr != IntPtr.Zero) Marshal.Release(enumPtr);
                if (enumerator != null) { try { Marshal.ReleaseComObject(enumerator); } catch { } }
                if (folder != null) { try { Marshal.ReleaseComObject(folder); } catch { } }
            }
            return map;
        }
    }

    internal static class MediaWatcher
    {
        private sealed class AppInfo
        {
            public string Name;
            public string Kind;
            public string[] Procs;
        }

        private sealed class AppRule
        {
            public readonly Regex Pattern;
            public readonly AppInfo Info;
            public AppRule(string pattern, string name, string kind, string[] procs)
            {
                Pattern = new Regex(pattern, RegexOptions.IgnoreCase | RegexOptions.Compiled);
                Info = new AppInfo { Name = name, Kind = kind, Procs = procs };
            }
        }

        private sealed class CachedMeta
        {
            public string Title;
            public string Artist;
            public string Album;
            public IRandomAccessStreamReference Thumb;
            public DateTime AtUtc;
        }

        private sealed class ValidMeta
        {
            public string Title;
            public string Artist;
            public string Album;
            public DateTime AtUtc;
        }

        private sealed class SessionEntry
        {
            public GlobalSystemMediaTransportControlsSession Session;
            public string Source;
            public int SourceIndex;
            public AppInfo App;
            public GlobalSystemMediaTransportControlsSessionPlaybackInfo Playback;
            public string Status;
            public string Id;
        }

        private sealed class Candidate
        {
            public string Id;
            public string Source;
            public AppInfo App;
            public string Name;
            public string Kind;
            public GlobalSystemMediaTransportControlsSession Session;
            public GlobalSystemMediaTransportControlsSessionPlaybackInfo Playback;
            public string Status;
            public bool IsPlaying;
            public bool IsChanging;
            public bool IsPaused;
            public bool IsCurrent;
            public bool Audible;
            public double AudioPeak;
            public string Title;
            public string Artist;
            public string Album;
            public IRandomAccessStreamReference Thumbnail;
            public bool MetaFromCache;
            public bool CanPlay;
            public bool CanPause;
            public bool CanPrev;
            public bool CanNext;
            public bool HasControls;
            public int Score;
        }

        private sealed class TimelineData
        {
            public double Position;
            public double Duration;
            public long UpdatedAt;
            public double Rate;
            public bool HasSeek;
            public double SeekMin;
            public double SeekMax;
        }

        private sealed class SeekRange
        {
            public long Start;
            public long End;
        }

        private sealed class ArtworkData
        {
            public string Hash;
            public string DataUrl;
        }

        private sealed class SessionSubscription
        {
            public GlobalSystemMediaTransportControlsSession Session;
            public TypedEventHandler<GlobalSystemMediaTransportControlsSession, MediaPropertiesChangedEventArgs> MediaPropsHandler;
            public TypedEventHandler<GlobalSystemMediaTransportControlsSession, PlaybackInfoChangedEventArgs> PlaybackHandler;
            public TypedEventHandler<GlobalSystemMediaTransportControlsSession, TimelinePropertiesChangedEventArgs> TimelineHandler;
            public bool Subscribed;
        }

        private static readonly Regex SelfPattern = new Regex(@"(^app\.island\.desktop$|^island(\.exe)?$)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
        private static readonly Regex BrowserNamePattern = new Regex(@"(Firefox|Zen|Floorp|Waterfox|LibreWolf|Chrome|Edge|Brave|Opera|Vivaldi|Arc|Browser)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
        private static readonly Regex MusicNamePattern = new Regex(@"(Music|Spotify|Audio|Tidal|Sound|Radio|Podcast|Beat|Tune)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
        private static readonly Regex WhitespaceNewlinePattern = new Regex(@"[\r\n\t]+", RegexOptions.Compiled);
        private static readonly Regex MultiSpacePattern = new Regex(@"\s{2,}", RegexOptions.Compiled);
        private static readonly Regex StoreSuffixPattern = new Regex(@"_[a-z0-9]{13}$", RegexOptions.IgnoreCase | RegexOptions.Compiled);
        private static readonly Regex LeadingVendorPattern = new Regex(@"^[A-Za-z0-9]+\.", RegexOptions.Compiled);

        private static readonly AppRule[] AppRules = new AppRule[]
        {
            new AppRule(@"(MicrosoftEdge|MSEdge)", "Edge", "browser", new string[] { "msedge", "msedgewebview2" }),
            new AppRule(@"(^|[\.\\!_])Chrome(Beta|Canary|Dev|Stable|SXS)?(\.exe|[\.!_]|$)", "Chrome", "browser", new string[] { "chrome" }),
            new AppRule(@"(^|[\.\\!_])Chromium(\.exe|[\.!_]|$)", "Chromium", "browser", new string[] { "chrome", "chromium" }),
            new AppRule(@"(Mozilla|Firefox)", "Firefox", "browser", new string[] { "firefox" }),
            new AppRule(@"Brave", "Brave", "browser", new string[] { "brave" }),
            new AppRule(@"Opera.*GX", "Opera GX", "browser", new string[] { "opera" }),
            new AppRule(@"Opera", "Opera", "browser", new string[] { "opera" }),
            new AppRule(@"Vivaldi", "Vivaldi", "browser", new string[] { "vivaldi" }),
            new AppRule(@"(TheBrowserCompany\.Arc|^Arc(\.exe|[\.!_]|$))", "Arc", "browser", new string[] { "Arc" }),
            new AppRule(@"(^|[\.\\!_])Zen(Browser)?(\.exe|[\.!_]|$)", "Zen", "browser", new string[] { "zen" }),
            new AppRule(@"Waterfox", "Waterfox", "browser", new string[] { "waterfox" }),
            new AppRule(@"LibreWolf", "LibreWolf", "browser", new string[] { "librewolf" }),
            new AppRule(@"Floorp", "Floorp", "browser", new string[] { "floorp" }),
            new AppRule(@"Thorium", "Thorium", "browser", new string[] { "thorium" }),
            new AppRule(@"Helium", "Helium", "browser", new string[] { "helium", "chrome" }),
            new AppRule(@"Comet", "Comet", "browser", new string[] { "comet" }),
            new AppRule(@"(^|[\.\\!_])Dia(\.exe|[\.!_]|$)", "Dia", "browser", new string[] { "dia" }),
            new AppRule(@"Yandex", "Yandex", "browser", new string[] { "browser" }),
            new AppRule(@"DuckDuckGo", "DuckDuckGo", "browser", new string[] { "DuckDuckGo" }),
            new AppRule(@"Spotify", "Spotify", "music", new string[] { "Spotify" }),
            new AppRule(@"(AppleMusic|iTunes)", "Apple Music", "music", new string[] { "AppleMusic", "iTunes" }),
            new AppRule(@"(youtube[-_. ]?music|ytmdesktop|pear[-_. ]?desktop)", "YouTube Music", "music", new string[] { "YouTube Music", "youtube-music", "YouTube Music Desktop App" }),
            new AppRule(@"Tidal", "Tidal", "music", new string[] { "TIDAL" }),
            new AppRule(@"Qobuz", "Qobuz", "music", new string[] { "Qobuz" }),
            new AppRule(@"Deezer", "Deezer", "music", new string[] { "Deezer" }),
            new AppRule(@"SoundCloud", "SoundCloud", "music", new string[] { "SoundCloud" }),
            new AppRule(@"Amazon.*Music", "Amazon Music", "music", new string[] { "Amazon Music" }),
            new AppRule(@"Plexamp", "Plexamp", "music", new string[] { "Plexamp" }),
            new AppRule(@"foobar2000", "foobar2000", "music", new string[] { "foobar2000" }),
            new AppRule(@"MusicBee", "MusicBee", "music", new string[] { "MusicBee" }),
            new AppRule(@"AIMP", "AIMP", "music", new string[] { "AIMP" }),
            new AppRule(@"Winamp", "Winamp", "music", new string[] { "winamp" }),
            new AppRule(@"(ZuneMusic|Windows\.Media\.Player|MediaPlayer)", "Media Player", "music", new string[] { "Microsoft.Media.Player", "wmplayer" }),
            new AppRule(@"ZuneVideo", "Movies & TV", "video", new string[] { "Video.UI" }),
            new AppRule(@"(^|[\.\\!_])vlc(\.exe|[\.!_]|$)", "VLC", "video", new string[] { "vlc" }),
            new AppRule(@"(^|[\.\\!_])mpv(\.exe|[\.!_]|$)", "mpv", "video", new string[] { "mpv" }),
            new AppRule(@"PotPlayer", "PotPlayer", "video", new string[] { "PotPlayerMini64", "PotPlayerMini", "PotPlayer64", "PotPlayer" }),
            new AppRule(@"mpc-(hc|be)", "MPC", "video", new string[] { "mpc-hc64", "mpc-hc", "mpc-be64", "mpc-be" }),
            new AppRule(@"Discord", "Discord", "music", new string[] { "Discord", "DiscordPTB", "DiscordCanary", "Vesktop" }),
            new AppRule(@"Telegram", "Telegram", "music", new string[] { "Telegram" }),
            new AppRule(@"WhatsApp", "WhatsApp", "music", new string[] { "WhatsApp" })
        };

        private const int MaxArtworkInputBytes = 4194304;
        private const int MaxArtworkDimension = 100;

        private static readonly BlockingCollection<string> CommandQueue = new BlockingCollection<string>();
        private static readonly object StateLock = new object();
        private static readonly Dictionary<string, AppInfo> AppCache = new Dictionary<string, AppInfo>(StringComparer.Ordinal);
        private static Dictionary<string, string> _startAppsMap;
        private static bool _startAppsLoaded;

        private static readonly HashSet<string> DirtyMetaSessions = new HashSet<string>(StringComparer.Ordinal);
        private static int _eventsHooked;
        private static int _sessionsEventDirty = 1;
        private static int _selectedArtworkDirty;
        private static int _mediaReadyFlag;
        private static int _started;

        private static void EmitInvalidate()
        {
            if (Program.IsExiting || Interlocked.CompareExchange(ref _mediaReadyFlag, 0, 0) == 0) return;
            Ipc.Emit("{\"ch\":\"media\",\"type\":\"invalidate\"}");
        }

        private static GlobalSystemMediaTransportControlsSessionManager _manager;
        private static TypedEventHandler<GlobalSystemMediaTransportControlsSessionManager, SessionsChangedEventArgs> _sessionsChangedHandler;
        private static TypedEventHandler<GlobalSystemMediaTransportControlsSessionManager, CurrentSessionChangedEventArgs> _currentChangedHandler;
        private static readonly Dictionary<string, SessionSubscription> Subscriptions = new Dictionary<string, SessionSubscription>(StringComparer.Ordinal);

        private static ImageCodecInfo _jpegCodec;
        private static SHA256 _sha256;

        public static void Start()
        {
            if (Interlocked.Exchange(ref _started, 1) != 0) return;
            Thread t = new Thread(RunWorker);
            t.IsBackground = true;
            t.Name = "IslandMediaWatcher";
            t.Start();
        }

        public static void Enqueue(string command)
        {
            if (string.IsNullOrEmpty(command)) return;
            try
            {
                CommandQueue.Add(command);
            }
            catch
            {
            }
        }

        public static void Shutdown()
        {
            try { CommandQueue.CompleteAdding(); } catch { }
            UnsubscribeManager();
            AudioProbe.DisposeAll();
        }

        private static MethodInfo _asTaskGeneric;
        private static MethodInfo _asStreamMethod;
        private static readonly Dictionary<Type, MethodInfo> AsTaskClosedCache = new Dictionary<Type, MethodInfo>();
        private static readonly object ReflectionLock = new object();

        private static MethodInfo GetAsTaskMethod(Type resultType)
        {
            lock (ReflectionLock)
            {
                MethodInfo closed;
                if (AsTaskClosedCache.TryGetValue(resultType, out closed)) return closed;
                if (_asTaskGeneric == null)
                {
                    Assembly wr = Assembly.Load("System.Runtime.WindowsRuntime, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089");
                    Type ext = wr.GetType("System.WindowsRuntimeSystemExtensions");
                    MethodInfo[] methods = ext.GetMethods(BindingFlags.Public | BindingFlags.Static);
                    for (int i = 0; i < methods.Length; i++)
                    {
                        MethodInfo m = methods[i];
                        if (m.Name == "AsTask" && m.IsGenericMethodDefinition)
                        {
                            ParameterInfo[] ps = m.GetParameters();
                            if (ps.Length == 1 && ps[0].ParameterType.Name == "IAsyncOperation`1")
                            {
                                _asTaskGeneric = m;
                                break;
                            }
                        }
                    }
                }
                if (_asTaskGeneric == null) return null;
                closed = _asTaskGeneric.MakeGenericMethod(resultType);
                AsTaskClosedCache[resultType] = closed;
                return closed;
            }
        }

        private static Stream OpenManagedStream(IRandomAccessStreamWithContentType nativeStream)
        {
            if (nativeStream == null) return null;
            if (_asStreamMethod == null)
            {
                lock (ReflectionLock)
                {
                    if (_asStreamMethod == null)
                    {
                        Assembly wr = Assembly.Load("System.Runtime.WindowsRuntime, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089");
                        Type ext = wr.GetType("System.IO.WindowsRuntimeStreamExtensions");
                        MethodInfo[] methods = ext.GetMethods(BindingFlags.Public | BindingFlags.Static);
                        for (int i = 0; i < methods.Length; i++)
                        {
                            MethodInfo m = methods[i];
                            if (m.Name == "AsStream" && m.GetParameters().Length == 1)
                            {
                                _asStreamMethod = m;
                                break;
                            }
                        }
                    }
                }
            }
            if (_asStreamMethod == null) return null;
            return (Stream)_asStreamMethod.Invoke(null, new object[] { nativeStream });
        }

        private static T WaitWinRt<T>(IAsyncOperation<T> operation, int timeoutMs)
        {
            if (operation == null) return default(T);
            try
            {
                MethodInfo m = GetAsTaskMethod(typeof(T));
                if (m == null) return default(T);
                Task<T> task = (Task<T>)m.Invoke(null, new object[] { operation });
                if (task.Wait(timeoutMs)) return task.GetAwaiter().GetResult();
            }
            catch
            {
            }
            return default(T);
        }

        private static string NormalizeAppLabel(string label)
        {
            if (string.IsNullOrWhiteSpace(label)) return null;
            string clean = label.Trim();
            if (clean.StartsWith("Google Chrome", StringComparison.OrdinalIgnoreCase)) return "Chrome";
            if (clean.StartsWith("Microsoft Edge", StringComparison.OrdinalIgnoreCase)) return "Edge";
            if (clean.StartsWith("Mozilla Firefox", StringComparison.OrdinalIgnoreCase)) return "Firefox";
            if (clean.StartsWith("Brave", StringComparison.OrdinalIgnoreCase)) return "Brave";
            if (clean.StartsWith("Opera GX", StringComparison.OrdinalIgnoreCase)) return "Opera GX";
            if (clean.StartsWith("Opera", StringComparison.OrdinalIgnoreCase)) return "Opera";
            if (string.Equals(clean, "Zen", StringComparison.OrdinalIgnoreCase) || string.Equals(clean, "Zen Browser", StringComparison.OrdinalIgnoreCase)) return "Zen";
            if (clean.StartsWith("Spotify", StringComparison.OrdinalIgnoreCase)) return "Spotify";
            if (clean.StartsWith("Apple Music", StringComparison.OrdinalIgnoreCase)) return "Apple Music";
            if (clean.StartsWith("YouTube Music", StringComparison.OrdinalIgnoreCase)) return "YouTube Music";
            if (clean.StartsWith("VLC media player", StringComparison.OrdinalIgnoreCase)) return "VLC";
            if (clean.StartsWith("Windows Media Player", StringComparison.OrdinalIgnoreCase)) return "Media Player";
            return clean;
        }

        private static void EnsureStartAppsLoaded()
        {
            if (_startAppsLoaded) return;
            _startAppsLoaded = true;
            _startAppsMap = StartAppsResolver.Load();
        }

        private static AppInfo ResolveAppInfo(string source)
        {
            if (string.IsNullOrWhiteSpace(source)) return null;
            AppInfo cached;
            if (AppCache.TryGetValue(source, out cached)) return cached;

            if (SelfPattern.IsMatch(source))
            {
                AppCache[source] = null;
                return null;
            }

            AppInfo info = null;
            for (int i = 0; i < AppRules.Length; i++)
            {
                if (AppRules[i].Pattern.IsMatch(source))
                {
                    info = AppRules[i].Info;
                    break;
                }
            }

            if (info == null)
            {
                EnsureStartAppsLoaded();
                string startName = null;
                if (_startAppsMap != null)
                {
                    _startAppsMap.TryGetValue(source, out startName);
                }
                if (!string.IsNullOrEmpty(startName))
                {
                    string nice = NormalizeAppLabel(startName);
                    string kind = BrowserNamePattern.IsMatch(nice) ? "browser"
                        : (MusicNamePattern.IsMatch(nice) ? "music" : "video");
                    string procGuess = nice.Replace(" ", "");
                    string[] procs;
                    if (nice == "Firefox") procs = new string[] { "firefox" };
                    else if (nice == "Zen") procs = new string[] { "zen" };
                    else if (nice == "Floorp") procs = new string[] { "floorp" };
                    else if (nice == "Waterfox") procs = new string[] { "waterfox" };
                    else if (nice == "LibreWolf") procs = new string[] { "librewolf" };
                    else procs = new string[] { procGuess };
                    info = new AppInfo { Name = nice, Kind = kind, Procs = procs };
                }
                else
                {
                    string raw = source;
                    if (raw.Contains("\\")) raw = Path.GetFileName(raw);
                    if (raw.Contains("!"))
                    {
                        string[] excl = raw.Split('!');
                        raw = excl[excl.Length - 1];
                    }
                    string exeStem = raw.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)
                        ? raw.Substring(0, raw.Length - 4)
                        : raw;
                    string clean = LeadingVendorPattern.Replace(StoreSuffixPattern.Replace(exeStem, ""), "").Trim();
                    if (string.IsNullOrWhiteSpace(clean) || clean == "App")
                    {
                        string part = source.Split('_')[0];
                        string[] dots = part.Split('.');
                        string last = dots[dots.Length - 1];
                        if (last.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) last = last.Substring(0, last.Length - 4);
                        clean = last.Trim();
                    }
                    if (string.IsNullOrWhiteSpace(clean)) clean = "Media";
                    info = new AppInfo { Name = clean, Kind = "music", Procs = new string[] { exeStem } };
                }
            }

            AppCache[source] = info;
            return info;
        }

        private static string CleanText(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) return string.Empty;
            string s = WhitespaceNewlinePattern.Replace(value, " ");
            return MultiSpacePattern.Replace(s, " ").Trim();
        }

        private static string DetectMime(byte[] bytes)
        {
            if (bytes == null || bytes.Length < 12) return null;
            if (bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47
                && bytes[4] == 0x0D && bytes[5] == 0x0A && bytes[6] == 0x1A && bytes[7] == 0x0A)
                return "image/png";
            if (bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF)
                return "image/jpeg";
            if (bytes[0] == 0x52 && bytes[1] == 0x49 && bytes[2] == 0x46 && bytes[3] == 0x46
                && bytes[8] == 0x57 && bytes[9] == 0x45 && bytes[10] == 0x42 && bytes[11] == 0x50)
                return "image/webp";
            if (bytes[0] == 0x42 && bytes[1] == 0x4D)
                return "image/bmp";
            return null;
        }

        private static ImageCodecInfo GetJpegCodec()
        {
            if (_jpegCodec != null) return _jpegCodec;
            ImageCodecInfo[] codecs = ImageCodecInfo.GetImageEncoders();
            for (int i = 0; i < codecs.Length; i++)
            {
                if (codecs[i].FormatID == ImageFormat.Jpeg.Guid)
                {
                    _jpegCodec = codecs[i];
                    return _jpegCodec;
                }
            }
            return null;
        }

        private static bool HasTransparency(Bitmap bmp)
        {
            PixelFormat pf = bmp.PixelFormat;
            if (pf != PixelFormat.Format32bppArgb && pf != PixelFormat.Format32bppPArgb
                && pf != PixelFormat.Format16bppArgb1555 && pf != PixelFormat.Format64bppArgb
                && pf != PixelFormat.Format64bppPArgb)
            {
                return false;
            }
            Rectangle rect = new Rectangle(0, 0, bmp.Width, bmp.Height);
            BitmapData data = bmp.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            try
            {
                int stride = Math.Abs(data.Stride);
                byte[] pixels = new byte[stride * bmp.Height];
                Marshal.Copy(data.Scan0, pixels, 0, pixels.Length);
                for (int y = 0; y < bmp.Height; y++)
                {
                    int row = y * stride;
                    for (int x = 0; x < bmp.Width; x++)
                    {
                        if (pixels[row + x * 4 + 3] < 250) return true;
                    }
                }
            }
            finally
            {
                bmp.UnlockBits(data);
            }
            return false;
        }

        private static byte[] DownscaleArtwork(byte[] rawBytes, string rawMime, out string outMime)
        {
            outMime = rawMime;
            if (rawMime == "image/webp")
            {
                return rawBytes;
            }
            try
            {
                using (MemoryStream srcStream = new MemoryStream(rawBytes, false))
                using (Image img = Image.FromStream(srcStream, false, false))
                {
                    int w = img.Width;
                    int h = img.Height;
                    if (w <= 0 || h <= 0) return rawBytes;

                    int targetW = w;
                    int targetH = h;
                    if (w > MaxArtworkDimension || h > MaxArtworkDimension)
                    {
                        double scale = Math.Min((double)MaxArtworkDimension / w, (double)MaxArtworkDimension / h);
                        targetW = Math.Max(1, (int)Math.Round(w * scale));
                        targetH = Math.Max(1, (int)Math.Round(h * scale));
                    }

                    using (Bitmap bmp = new Bitmap(targetW, targetH, PixelFormat.Format32bppArgb))
                    {
                        using (Graphics g = Graphics.FromImage(bmp))
                        {
                            g.CompositingMode = CompositingMode.SourceCopy;
                            g.CompositingQuality = CompositingQuality.HighQuality;
                            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                            g.SmoothingMode = SmoothingMode.HighQuality;
                            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                            using (ImageAttributes attrs = new ImageAttributes())
                            {
                                attrs.SetWrapMode(WrapMode.TileFlipXY);
                                g.DrawImage(img, new Rectangle(0, 0, targetW, targetH), 0, 0, w, h, GraphicsUnit.Pixel, attrs);
                            }
                        }

                        bool transparent = HasTransparency(bmp);
                        using (MemoryStream dst = new MemoryStream(8192))
                        {
                            if (transparent)
                            {
                                bmp.Save(dst, ImageFormat.Png);
                                outMime = "image/png";
                                return dst.ToArray();
                            }
                            ImageCodecInfo jpeg = GetJpegCodec();
                            if (jpeg != null)
                            {
                                using (Bitmap rgb = new Bitmap(targetW, targetH, PixelFormat.Format24bppRgb))
                                {
                                    using (Graphics gRgb = Graphics.FromImage(rgb))
                                    {
                                        gRgb.DrawImage(bmp, 0, 0, targetW, targetH);
                                    }
                                    using (EncoderParameters ep = new EncoderParameters(1))
                                    {
                                        ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 85L);
                                        rgb.Save(dst, jpeg, ep);
                                        outMime = "image/jpeg";
                                        return dst.ToArray();
                                    }
                                }
                            }
                            bmp.Save(dst, ImageFormat.Png);
                            outMime = "image/png";
                            return dst.ToArray();
                        }
                    }
                }
            }
            catch
            {
                outMime = rawMime;
                return rawBytes;
            }
        }

        private static string ComputeArtworkHash(byte[] bytes)
        {
            if (_sha256 == null) _sha256 = SHA256.Create();
            byte[] digest = _sha256.ComputeHash(bytes);
            StringBuilder sb = new StringBuilder(32);
            sb.Append(bytes.Length.ToString(CultureInfo.InvariantCulture));
            sb.Append(':');
            for (int i = 0; i < 8 && i < digest.Length; i++)
            {
                sb.Append(digest[i].ToString("X2", CultureInfo.InvariantCulture));
            }
            return sb.ToString();
        }

        private static ArtworkData GetArtworkData(IRandomAccessStreamReference reference, string skipHash1, string skipHash2, out string computedHash)
        {
            computedHash = null;
            if (reference == null) return null;
            IRandomAccessStreamWithContentType nativeStream = WaitWinRt(reference.OpenReadAsync(), 1200);
            if (nativeStream == null) return null;

            using (Stream stream = OpenManagedStream(nativeStream))
            {
                if (stream == null)
                {
                    IDisposable disposable = nativeStream as IDisposable;
                    if (disposable != null)
                    {
                        try { disposable.Dispose(); } catch { }
                    }
                    return null;
                }
                long length = stream.Length;
                if (length < 12 || length > MaxArtworkInputBytes) return null;
                byte[] bytes = new byte[(int)length];
                int readTotal = 0;
                while (readTotal < bytes.Length)
                {
                    int n = stream.Read(bytes, readTotal, bytes.Length - readTotal);
                    if (n <= 0) break;
                    readTotal += n;
                }
                if (readTotal != bytes.Length) return null;

                string mime = DetectMime(bytes);
                if (mime == null) return null;

                string hash = ComputeArtworkHash(bytes);
                computedHash = hash;
                if ((skipHash1 != null && string.Equals(hash, skipHash1, StringComparison.Ordinal))
                    || (skipHash2 != null && string.Equals(hash, skipHash2, StringComparison.Ordinal)))
                {
                    return null;
                }

                string outMime;
                byte[] encoded = DownscaleArtwork(bytes, mime, out outMime);
                return new ArtworkData
                {
                    Hash = hash,
                    DataUrl = "data:" + outMime + ";base64," + Convert.ToBase64String(encoded)
                };
            }
        }

        private static SeekRange GetSeekRange(GlobalSystemMediaTransportControlsSessionTimelineProperties timeline, GlobalSystemMediaTransportControlsSessionPlaybackInfo playback)
        {
            if (timeline == null || playback == null || playback.Controls == null || !playback.Controls.IsPlaybackPositionEnabled)
            {
                return null;
            }
            long start = Math.Max(timeline.StartTime.Ticks, timeline.MinSeekTime.Ticks);
            long end = Math.Min(timeline.EndTime.Ticks, timeline.MaxSeekTime.Ticks);
            if (end > start)
            {
                return new SeekRange { Start = start, End = end };
            }
            return null;
        }

        private static TimelineData GetTimeline(GlobalSystemMediaTransportControlsSession session, GlobalSystemMediaTransportControlsSessionPlaybackInfo playback)
        {
            try
            {
                GlobalSystemMediaTransportControlsSessionTimelineProperties timeline = session.GetTimelineProperties();
                if (timeline == null || timeline.EndTime == TimeSpan.MaxValue) return null;

                double duration = (timeline.EndTime - timeline.StartTime).TotalSeconds;
                if (duration <= 0 || duration > 864000) return null;

                double position = (timeline.Position - timeline.StartTime).TotalSeconds;
                if (position < 0) position = 0;
                if (position > duration) position = duration;

                long updatedAt = 0;
                try
                {
                    long ms = timeline.LastUpdatedTime.ToUnixTimeMilliseconds();
                    if (ms > 946684800000L) updatedAt = ms;
                }
                catch
                {
                }

                double rate = 1.0;
                if (playback != null && playback.PlaybackRate.HasValue)
                {
                    double r = playback.PlaybackRate.Value;
                    if (r > 0 && r <= 16) rate = r;
                }

                SeekRange seek = GetSeekRange(timeline, playback);
                TimelineData td = new TimelineData
                {
                    Position = Math.Round(position, 3),
                    Duration = Math.Round(duration, 3),
                    UpdatedAt = updatedAt,
                    Rate = rate
                };
                if (seek != null)
                {
                    td.HasSeek = true;
                    td.SeekMin = Math.Round((seek.Start - timeline.StartTime.Ticks) / 10000000.0, 3);
                    td.SeekMax = Math.Round((seek.End - timeline.StartTime.Ticks) / 10000000.0, 3);
                }
                return td;
            }
            catch
            {
                return null;
            }
        }

        private static void UnsubscribeSession(SessionSubscription sub)
        {
            if (sub == null || sub.Session == null || !sub.Subscribed) return;
            sub.Subscribed = false;
            if (sub.MediaPropsHandler != null)
            {
                try { sub.Session.MediaPropertiesChanged -= sub.MediaPropsHandler; } catch { }
            }
            if (sub.PlaybackHandler != null)
            {
                try { sub.Session.PlaybackInfoChanged -= sub.PlaybackHandler; } catch { }
            }
            if (sub.TimelineHandler != null)
            {
                try { sub.Session.TimelinePropertiesChanged -= sub.TimelineHandler; } catch { }
            }
        }

        private static void UnsubscribeAllSessions()
        {
            lock (StateLock)
            {
                foreach (SessionSubscription sub in Subscriptions.Values)
                {
                    UnsubscribeSession(sub);
                }
                Subscriptions.Clear();
                DirtyMetaSessions.Clear();
            }
        }

        private static bool SameComObject(object a, object b)
        {
            if (object.ReferenceEquals(a, b)) return true;
            if (a == null || b == null) return false;
            IntPtr pa = IntPtr.Zero;
            IntPtr pb = IntPtr.Zero;
            try
            {
                pa = Marshal.GetIUnknownForObject(a);
                pb = Marshal.GetIUnknownForObject(b);
                return pa == pb;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (pa != IntPtr.Zero) Marshal.Release(pa);
                if (pb != IntPtr.Zero) Marshal.Release(pb);
            }
        }

        private static void UnsubscribeManager()
        {
            UnsubscribeAllSessions();
            GlobalSystemMediaTransportControlsSessionManager mgr;
            TypedEventHandler<GlobalSystemMediaTransportControlsSessionManager, SessionsChangedEventArgs> sessionsHandler;
            TypedEventHandler<GlobalSystemMediaTransportControlsSessionManager, CurrentSessionChangedEventArgs> currentHandler;
            lock (StateLock)
            {
                mgr = _manager;
                sessionsHandler = _sessionsChangedHandler;
                currentHandler = _currentChangedHandler;
                _sessionsChangedHandler = null;
                _currentChangedHandler = null;
                _manager = null;
            }
            if (mgr != null)
            {
                if (sessionsHandler != null)
                {
                    try { mgr.SessionsChanged -= sessionsHandler; } catch { }
                }
                if (currentHandler != null)
                {
                    try { mgr.CurrentSessionChanged -= currentHandler; } catch { }
                }
            }
            Interlocked.Exchange(ref _eventsHooked, 0);
        }

        private static bool AcquireManager()
        {
            UnsubscribeManager();
            try
            {
                GlobalSystemMediaTransportControlsSessionManager mgr = WaitWinRt(GlobalSystemMediaTransportControlsSessionManager.RequestAsync(), 5000);
                if (mgr == null) return false;
                lock (StateLock)
                {
                    _manager = mgr;
                }
                try
                {
                    TypedEventHandler<GlobalSystemMediaTransportControlsSessionManager, SessionsChangedEventArgs> sessionsHandler =
                        delegate(GlobalSystemMediaTransportControlsSessionManager s, SessionsChangedEventArgs e)
                        {
                            Interlocked.Exchange(ref _sessionsEventDirty, 1);
                            EmitInvalidate();
                        };
                    TypedEventHandler<GlobalSystemMediaTransportControlsSessionManager, CurrentSessionChangedEventArgs> currentHandler =
                        delegate(GlobalSystemMediaTransportControlsSessionManager s, CurrentSessionChangedEventArgs e)
                        {
                            Interlocked.Exchange(ref _sessionsEventDirty, 1);
                            EmitInvalidate();
                        };
                    mgr.SessionsChanged += sessionsHandler;
                    mgr.CurrentSessionChanged += currentHandler;
                    lock (StateLock)
                    {
                        _sessionsChangedHandler = sessionsHandler;
                        _currentChangedHandler = currentHandler;
                    }
                    Interlocked.Exchange(ref _eventsHooked, 1);
                }
                catch
                {
                    Interlocked.Exchange(ref _eventsHooked, 0);
                }
                return true;
            }
            catch
            {
                lock (StateLock)
                {
                    _manager = null;
                }
                return false;
            }
        }

        private static void SyncSessionSubscriptions(List<SessionEntry> entries, Func<string> getSelectedId)
        {
            if (Volatile.Read(ref _eventsHooked) == 0) return;
            HashSet<string> activeIds = new HashSet<string>(StringComparer.Ordinal);
            List<SessionSubscription> toUnsubscribe = null;
            for (int i = 0; i < entries.Count; i++)
            {
                SessionEntry entry = entries[i];
                activeIds.Add(entry.Id);
                SessionSubscription existing;
                bool hasExisting;
                lock (StateLock)
                {
                    hasExisting = Subscriptions.TryGetValue(entry.Id, out existing);
                }
                if (hasExisting)
                {
                    if (SameComObject(existing.Session, entry.Session))
                    {
                        continue;
                    }
                    lock (StateLock)
                    {
                        if (Subscriptions.TryGetValue(entry.Id, out existing))
                        {
                            Subscriptions.Remove(entry.Id);
                        }
                    }
                    UnsubscribeSession(existing);
                }

                string capturedId = entry.Id;
                SessionSubscription sub = new SessionSubscription { Session = entry.Session };
                sub.MediaPropsHandler = delegate(GlobalSystemMediaTransportControlsSession s, MediaPropertiesChangedEventArgs e)
                {
                    lock (StateLock)
                    {
                        DirtyMetaSessions.Add(capturedId);
                    }
                    if (string.Equals(capturedId, getSelectedId(), StringComparison.Ordinal))
                    {
                        Interlocked.Exchange(ref _selectedArtworkDirty, 1);
                    }
                };
                sub.PlaybackHandler = delegate(GlobalSystemMediaTransportControlsSession s, PlaybackInfoChangedEventArgs e)
                {
                    EmitInvalidate();
                };
                sub.TimelineHandler = delegate(GlobalSystemMediaTransportControlsSession s, TimelinePropertiesChangedEventArgs e)
                {
                };
                try
                {
                    entry.Session.MediaPropertiesChanged += sub.MediaPropsHandler;
                    entry.Session.PlaybackInfoChanged += sub.PlaybackHandler;
                    entry.Session.TimelinePropertiesChanged += sub.TimelineHandler;
                    sub.Subscribed = true;
                    lock (StateLock)
                    {
                        if (Volatile.Read(ref _eventsHooked) == 0 || Program.IsExiting)
                        {
                            if (toUnsubscribe == null) toUnsubscribe = new List<SessionSubscription>();
                            toUnsubscribe.Add(sub);
                        }
                        else
                        {
                            Subscriptions[entry.Id] = sub;
                            DirtyMetaSessions.Add(capturedId);
                        }
                    }
                }
                catch
                {
                    UnsubscribeSession(sub);
                }
            }

            lock (StateLock)
            {
                List<string> stale = null;
                foreach (KeyValuePair<string, SessionSubscription> kv in Subscriptions)
                {
                    if (!activeIds.Contains(kv.Key))
                    {
                        if (stale == null) stale = new List<string>();
                        stale.Add(kv.Key);
                    }
                }
                if (stale != null)
                {
                    for (int i = 0; i < stale.Count; i++)
                    {
                        if (toUnsubscribe == null) toUnsubscribe = new List<SessionSubscription>();
                        toUnsubscribe.Add(Subscriptions[stale[i]]);
                        Subscriptions.Remove(stale[i]);
                        DirtyMetaSessions.Remove(stale[i]);
                    }
                }
            }

            if (toUnsubscribe != null)
            {
                for (int i = 0; i < toUnsubscribe.Count; i++)
                {
                    UnsubscribeSession(toUnsubscribe[i]);
                }
            }
        }

        private static bool ConsumeDirtyMeta(string sessionId)
        {
            lock (StateLock)
            {
                return DirtyMetaSessions.Remove(sessionId);
            }
        }

        private static Candidate FindById(List<Candidate> candidates, string id)
        {
            if (string.IsNullOrEmpty(id)) return null;
            for (int i = 0; i < candidates.Count; i++)
            {
                if (string.Equals(candidates[i].Id, id, StringComparison.Ordinal)) return candidates[i];
            }
            return null;
        }

        private static string BuildStateJson(
            string key,
            Candidate selected,
            string title,
            string artist,
            bool isPlayingOut,
            bool canToggle,
            TimelineData timeline,
            List<Candidate> orderedSources,
            bool sendArtworkField,
            string artworkPayload,
            double? audioLevel)
        {
            StringBuilder sb = new StringBuilder(512);
            sb.Append("{\"ch\":\"media\",\"type\":\"state\",\"data\":{");
            bool first = true;
            JsonWriter.AppendProp(sb, "sessionKey", key, ref first);
            JsonWriter.AppendProp(sb, "sourceId", selected.Id, ref first);
            JsonWriter.AppendProp(sb, "browser", selected.Name, ref first);
            JsonWriter.AppendProp(sb, "kind", selected.Kind, ref first);
            JsonWriter.AppendProp(sb, "title", title, ref first);
            JsonWriter.AppendProp(sb, "artist", artist, ref first);
            JsonWriter.AppendProp(sb, "playing", isPlayingOut, ref first);
            JsonWriter.AppendProp(sb, "canPrevious", selected.CanPrev, ref first);
            JsonWriter.AppendProp(sb, "canNext", selected.CanNext, ref first);
            JsonWriter.AppendProp(sb, "canToggle", canToggle, ref first);

            if (timeline == null)
            {
                JsonWriter.AppendRawProp(sb, "timeline", "null", ref first);
            }
            else
            {
                StringBuilder tl = new StringBuilder(128);
                tl.Append('{');
                bool tFirst = true;
                JsonWriter.AppendProp(tl, "position", timeline.Position, ref tFirst);
                JsonWriter.AppendProp(tl, "duration", timeline.Duration, ref tFirst);
                JsonWriter.AppendProp(tl, "updatedAt", timeline.UpdatedAt, ref tFirst);
                JsonWriter.AppendProp(tl, "rate", timeline.Rate, ref tFirst);
                if (timeline.HasSeek)
                {
                    StringBuilder sk = new StringBuilder(48);
                    sk.Append('{');
                    bool sFirst = true;
                    JsonWriter.AppendProp(sk, "min", timeline.SeekMin, ref sFirst);
                    JsonWriter.AppendProp(sk, "max", timeline.SeekMax, ref sFirst);
                    sk.Append('}');
                    JsonWriter.AppendRawProp(tl, "seek", sk.ToString(), ref tFirst);
                }
                else
                {
                    JsonWriter.AppendRawProp(tl, "seek", "null", ref tFirst);
                }
                tl.Append('}');
                JsonWriter.AppendRawProp(sb, "timeline", tl.ToString(), ref first);
            }

            if (orderedSources != null && orderedSources.Count > 1)
            {
                StringBuilder arr = new StringBuilder(256);
                arr.Append('[');
                for (int i = 0; i < orderedSources.Count; i++)
                {
                    if (i > 0) arr.Append(',');
                    Candidate c = orderedSources[i];
                    arr.Append('{');
                    bool sFirst = true;
                    JsonWriter.AppendProp(arr, "id", c.Id, ref sFirst);
                    JsonWriter.AppendProp(arr, "name", c.Name, ref sFirst);
                    JsonWriter.AppendProp(arr, "title", !string.IsNullOrEmpty(c.Title) ? c.Title : (c.Name + " playback"), ref sFirst);
                    JsonWriter.AppendProp(arr, "playing", c.IsPlaying, ref sFirst);
                    JsonWriter.AppendProp(arr, "active", string.Equals(c.Id, selected.Id, StringComparison.Ordinal), ref sFirst);
                    arr.Append('}');
                }
                arr.Append(']');
                JsonWriter.AppendRawProp(sb, "sources", arr.ToString(), ref first);
            }

            if (sendArtworkField)
            {
                JsonWriter.AppendProp(sb, "artwork", artworkPayload, ref first);
            }

            if (audioLevel.HasValue)
            {
                JsonWriter.AppendProp(sb, "audioLevel", audioLevel.Value, ref first);
            }

            sb.Append("}}");
            return sb.ToString();
        }

        private static void RunWorker()
        {
            bool mediaReady = false;
            string selectedId = null;
            string pinnedId = null;
            Dictionary<string, ValidMeta> lastValidMeta = new Dictionary<string, ValidMeta>(StringComparer.Ordinal);
            Dictionary<string, CachedMeta> sessionMetaCache = new Dictionary<string, CachedMeta>(StringComparer.Ordinal);
            Dictionary<string, DateTime> audibleSeenAt = new Dictionary<string, DateTime>(StringComparer.OrdinalIgnoreCase);
            string lastSessionListSig = string.Empty;
            string artworkKey = null;
            string artworkHash = null;
            string prevTrackArtworkHash = null;
            int artworkRecheckCount = 0;
            DateTime nextArtworkCheck = DateTime.MinValue;
            string lastResponseSig = string.Empty;
            double lastAudioSent = -1.0;
            int consecutiveSessionFailures = 0;
            bool reacquiredManager = false;

            if (AcquireManager())
            {
                mediaReady = true;
                Interlocked.Exchange(ref _mediaReadyFlag, 1);
                Ipc.EmitSimple("media", "ready");
            }
            else
            {
                Interlocked.Exchange(ref _mediaReadyFlag, 0);
                Ipc.EmitError("media", "Failed to initialize WinRT media session manager.");
            }

            try
            {
                foreach (string request in CommandQueue.GetConsumingEnumerable())
                {
                    if (Program.IsExiting) break;

                    GlobalSystemMediaTransportControlsSessionManager activeManager;
                    lock (StateLock)
                    {
                        activeManager = _manager;
                    }

                    if (request == "start")
                    {
                        if (!mediaReady || activeManager == null)
                        {
                            if (AcquireManager())
                            {
                                mediaReady = true;
                                Interlocked.Exchange(ref _mediaReadyFlag, 1);
                                consecutiveSessionFailures = 0;
                                reacquiredManager = false;
                                Ipc.EmitSimple("media", "ready");
                            }
                            else
                            {
                                Interlocked.Exchange(ref _mediaReadyFlag, 0);
                                Ipc.EmitError("media", "Failed to initialize WinRT media session manager.");
                            }
                        }
                        else
                        {
                            Ipc.EmitSimple("media", "ready");
                        }
                        continue;
                    }

                    if (!mediaReady || activeManager == null)
                    {
                        if (!AcquireManager())
                        {
                            Ipc.Emit("{\"ch\":\"media\",\"type\":\"state\",\"unchanged\":true}");
                            continue;
                        }
                        mediaReady = true;
                        Interlocked.Exchange(ref _mediaReadyFlag, 1);
                        reacquiredManager = true;
                        lock (StateLock)
                        {
                            activeManager = _manager;
                        }
                        if (activeManager == null)
                        {
                            Ipc.Emit("{\"ch\":\"media\",\"type\":\"state\",\"unchanged\":true}");
                            continue;
                        }
                    }

                    try
                    {
                        DateTime nowUtc = DateTime.UtcNow;
                        bool wantAudioLevel = (request == "status-active");

                        if (request.StartsWith("select ", StringComparison.Ordinal))
                        {
                            string targetId = request.Substring(7).Trim();
                            pinnedId = !string.IsNullOrEmpty(targetId) ? targetId : null;
                        }

                        GlobalSystemMediaTransportControlsSession current = null;
                        try { current = activeManager.GetCurrentSession(); } catch { }
                        string currentSource = current != null ? current.SourceAppUserModelId : null;

                        IReadOnlyList<GlobalSystemMediaTransportControlsSession> rawSessions = null;
                        bool getSessionsOk = false;
                        try
                        {
                            rawSessions = activeManager.GetSessions();
                            getSessionsOk = (rawSessions != null);
                        }
                        catch
                        {
                            getSessionsOk = false;
                        }

                        if (getSessionsOk)
                        {
                            consecutiveSessionFailures = 0;
                            reacquiredManager = false;
                        }
                        else
                        {
                            consecutiveSessionFailures++;
                            if (consecutiveSessionFailures >= 3)
                            {
                                if (reacquiredManager || !AcquireManager())
                                {
                                    mediaReady = false;
                                    Interlocked.Exchange(ref _mediaReadyFlag, 0);
                                    Ipc.EmitError("media", "Lost WinRT media session manager.");
                                    continue;
                                }
                                lock (StateLock)
                                {
                                    activeManager = _manager;
                                }
                                if (activeManager == null)
                                {
                                    mediaReady = false;
                                    Interlocked.Exchange(ref _mediaReadyFlag, 0);
                                    Ipc.EmitError("media", "Lost WinRT media session manager.");
                                    continue;
                                }
                                reacquiredManager = true;
                                try
                                {
                                    rawSessions = activeManager.GetSessions();
                                    if (rawSessions == null) throw new InvalidOperationException("GetSessions returned null.");
                                    consecutiveSessionFailures = 0;
                                    reacquiredManager = false;
                                }
                                catch (Exception ex)
                                {
                                    mediaReady = false;
                                    Interlocked.Exchange(ref _mediaReadyFlag, 0);
                                    Ipc.EmitError("media", ex.Message);
                                    continue;
                                }
                                try { current = activeManager.GetCurrentSession(); } catch { current = null; }
                                currentSource = current != null ? current.SourceAppUserModelId : null;
                            }
                            else
                            {
                                Ipc.Emit("{\"ch\":\"media\",\"type\":\"state\",\"unchanged\":true}");
                                continue;
                            }
                        }

                        Dictionary<string, int> sourceCounts = new Dictionary<string, int>(StringComparer.Ordinal);
                        List<SessionEntry> sessionEntries = new List<SessionEntry>(rawSessions.Count);
                        List<string> sessionIdList = new List<string>(rawSessions.Count);
                        bool anyPlaying = false;

                        for (int i = 0; i < rawSessions.Count; i++)
                        {
                            GlobalSystemMediaTransportControlsSession session = rawSessions[i];
                            if (session == null) continue;
                            try
                            {
                                string source = session.SourceAppUserModelId;
                                AppInfo appInfo = ResolveAppInfo(source);
                                if (appInfo == null) continue;
                                GlobalSystemMediaTransportControlsSessionPlaybackInfo playback = session.GetPlaybackInfo();
                                if (playback == null) continue;
                                string status = playback.PlaybackStatus.ToString();
                                if (status == "Closed") continue;

                                int count;
                                sourceCounts.TryGetValue(source, out count);
                                count++;
                                sourceCounts[source] = count;
                                string sessionId = count == 1 ? source : (source + "#" + count.ToString(CultureInfo.InvariantCulture));
                                if (status == "Playing") anyPlaying = true;
                                sessionIdList.Add(sessionId);
                                sessionEntries.Add(new SessionEntry
                                {
                                    Session = session,
                                    Source = source,
                                    SourceIndex = count,
                                    App = appInfo,
                                    Playback = playback,
                                    Status = status,
                                    Id = sessionId
                                });
                            }
                            catch
                            {
                            }
                        }

                        string sessionListSig = string.Join("\n", sessionIdList.ToArray());
                        bool sessionListChanged = !string.Equals(sessionListSig, lastSessionListSig, StringComparison.Ordinal)
                            || Interlocked.Exchange(ref _sessionsEventDirty, 0) != 0;
                        lastSessionListSig = sessionListSig;

                        SyncSessionSubscriptions(sessionEntries, delegate { return selectedId; });

                        // Prune disappeared sessions from caches and audible tracking.
                        HashSet<string> activeIdSet = new HashSet<string>(sessionIdList, StringComparer.Ordinal);
                        if (sessionListChanged)
                        {
                            List<string> deadMeta = null;
                            foreach (string k in sessionMetaCache.Keys)
                            {
                                if (!activeIdSet.Contains(k))
                                {
                                    if (deadMeta == null) deadMeta = new List<string>();
                                    deadMeta.Add(k);
                                }
                            }
                            if (deadMeta != null)
                            {
                                for (int i = 0; i < deadMeta.Count; i++) sessionMetaCache.Remove(deadMeta[i]);
                            }

                            List<string> deadValid = null;
                            foreach (string k in lastValidMeta.Keys)
                            {
                                if (!activeIdSet.Contains(k))
                                {
                                    if (deadValid == null) deadValid = new List<string>();
                                    deadValid.Add(k);
                                }
                            }
                            if (deadValid != null)
                            {
                                for (int i = 0; i < deadValid.Count; i++) lastValidMeta.Remove(deadValid[i]);
                            }
                        }

                        List<string> staleAudible = null;
                        foreach (KeyValuePair<string, DateTime> kv in audibleSeenAt)
                        {
                            if ((nowUtc - kv.Value).TotalMilliseconds > 5000)
                            {
                                if (staleAudible == null) staleAudible = new List<string>();
                                staleAudible.Add(kv.Key);
                            }
                        }
                        if (staleAudible != null)
                        {
                            for (int i = 0; i < staleAudible.Count; i++) audibleSeenAt.Remove(staleAudible[i]);
                        }

                        bool needAudioSessions = wantAudioLevel || (anyPlaying && sessionEntries.Count > 1);
                        AudioProbe.AudioSnapshot audioSnap = needAudioSessions ? AudioProbe.Sample(true) : null;

                        bool eventsHooked = Volatile.Read(ref _eventsHooked) != 0;
                        List<Candidate> candidates = new List<Candidate>(sessionEntries.Count);

                        for (int i = 0; i < sessionEntries.Count; i++)
                        {
                            SessionEntry entry = sessionEntries[i];
                            try
                            {
                                string sessionId = entry.Id;
                                CachedMeta cached;
                                bool hasCached = sessionMetaCache.TryGetValue(sessionId, out cached);
                                bool eventDirty = ConsumeDirtyMeta(sessionId);
                                bool isNonSelectedPaused = entry.Status == "Paused"
                                    && !string.Equals(sessionId, selectedId, StringComparison.Ordinal)
                                    && !string.Equals(sessionId, pinnedId, StringComparison.Ordinal);

                                bool useCachedMeta = false;
                                if (hasCached && !eventDirty)
                                {
                                    double ageMs = (nowUtc - cached.AtUtc).TotalMilliseconds;
                                    if (eventsHooked)
                                    {
                                        // With SMTC events active, reuse cached properties unless empty or safety timer expires.
                                        bool safetyDue = string.IsNullOrEmpty(cached.Title) ? ageMs >= 1500 : ageMs >= 10000;
                                        if (!safetyDue) useCachedMeta = true;
                                    }
                                    else if (isNonSelectedPaused && !sessionListChanged && ageMs < 2000)
                                    {
                                        useCachedMeta = true;
                                    }
                                }

                                string title;
                                string artist;
                                string album;
                                IRandomAccessStreamReference thumb;
                                bool metaFromCache = false;
                                if (useCachedMeta)
                                {
                                    title = cached.Title;
                                    artist = cached.Artist;
                                    album = cached.Album;
                                    thumb = cached.Thumb;
                                    metaFromCache = true;
                                }
                                else
                                {
                                    GlobalSystemMediaTransportControlsSessionMediaProperties props = WaitWinRt(entry.Session.TryGetMediaPropertiesAsync(), 900);
                                    title = props != null ? CleanText(props.Title) : string.Empty;
                                    artist = props != null ? CleanText(props.Artist) : string.Empty;
                                    album = props != null ? CleanText(props.AlbumTitle) : string.Empty;
                                    thumb = props != null ? props.Thumbnail : null;
                                    sessionMetaCache[sessionId] = new CachedMeta
                                    {
                                        Title = title,
                                        Artist = artist,
                                        Album = album,
                                        Thumb = thumb,
                                        AtUtc = nowUtc
                                    };
                                }

                                ValidMeta held;
                                if (string.IsNullOrEmpty(title) && lastValidMeta.TryGetValue(sessionId, out held))
                                {
                                    if (entry.Status == "Changing" || (nowUtc - held.AtUtc).TotalMilliseconds < 1200)
                                    {
                                        title = held.Title;
                                        artist = held.Artist;
                                        album = held.Album;
                                    }
                                }
                                else if (!string.IsNullOrEmpty(title))
                                {
                                    lastValidMeta[sessionId] = new ValidMeta { Title = title, Artist = artist, Album = album, AtUtc = nowUtc };
                                }

                                GlobalSystemMediaTransportControlsSessionPlaybackControls controls = entry.Playback.Controls;
                                bool canPlay = controls != null && controls.IsPlayEnabled;
                                bool canPause = controls != null && controls.IsPauseEnabled;
                                bool canPrev = controls != null && controls.IsPreviousEnabled;
                                bool canNext = controls != null && controls.IsNextEnabled;
                                bool hasControls = canPlay || canPause || canPrev || canNext;

                                if (entry.Status == "Stopped" && string.IsNullOrEmpty(title)) continue;
                                if (entry.Status == "Opened" && string.IsNullOrEmpty(title) && !hasControls) continue;

                                bool isCurrent = false;
                                if (current != null)
                                {
                                    if (SameComObject(entry.Session, current)) isCurrent = true;
                                    else if (string.Equals(entry.Source, currentSource, StringComparison.Ordinal) && entry.SourceIndex == 1) isCurrent = true;
                                }

                                double peak = 0.0;
                                if (audioSnap != null && entry.App.Procs != null)
                                {
                                    for (int p = 0; p < entry.App.Procs.Length; p++)
                                    {
                                        string procName = entry.App.Procs[p];
                                        if (string.IsNullOrWhiteSpace(procName)) continue;
                                        float val;
                                        if (audioSnap.ProcessPeaks.TryGetValue(procName, out val) && val > peak)
                                        {
                                            peak = val;
                                        }
                                    }
                                }
                                if (peak > 0.0008 && !string.IsNullOrEmpty(entry.App.Name))
                                {
                                    audibleSeenAt[entry.App.Name] = nowUtc;
                                }
                                DateTime seenAt;
                                bool recentlyAudible = !string.IsNullOrEmpty(entry.App.Name)
                                    && audibleSeenAt.TryGetValue(entry.App.Name, out seenAt)
                                    && (nowUtc - seenAt).TotalMilliseconds < 2600;
                                bool audible = peak > 0.0008 || recentlyAudible;

                                bool isPlaying = entry.Status == "Playing";
                                bool isChanging = entry.Status == "Changing";
                                bool isPaused = entry.Status == "Paused";

                                string kind = entry.App.Kind;
                                if (entry.Playback.PlaybackType.HasValue)
                                {
                                    string pbType = entry.Playback.PlaybackType.Value.ToString();
                                    if (pbType == "Music") kind = "music";
                                    else if (pbType == "Video") kind = "video";
                                }

                                int score = 0;
                                if (isPlaying) score += 1000;
                                else if (isChanging && string.Equals(sessionId, selectedId, StringComparison.Ordinal)) score += 850;
                                else if (isPaused) score += 200;
                                else score += 50;

                                if (isPlaying && audible) score += 500;
                                if (!string.IsNullOrEmpty(title)) score += 120;
                                if (hasControls) score += 60;
                                if (isCurrent) score += 180;
                                if (string.Equals(sessionId, selectedId, StringComparison.Ordinal)) score += 90;
                                if (string.Equals(sessionId, pinnedId, StringComparison.Ordinal)) score += 2000;

                                candidates.Add(new Candidate
                                {
                                    Id = sessionId,
                                    Source = entry.Source,
                                    App = entry.App,
                                    Name = entry.App.Name,
                                    Kind = kind,
                                    Session = entry.Session,
                                    Playback = entry.Playback,
                                    Status = entry.Status,
                                    IsPlaying = isPlaying,
                                    IsChanging = isChanging,
                                    IsPaused = isPaused,
                                    IsCurrent = isCurrent,
                                    Audible = audible,
                                    AudioPeak = peak,
                                    Title = title,
                                    Artist = artist,
                                    Album = album,
                                    Thumbnail = thumb,
                                    MetaFromCache = metaFromCache,
                                    CanPlay = canPlay,
                                    CanPause = canPause,
                                    CanPrev = canPrev,
                                    CanNext = canNext,
                                    HasControls = hasControls,
                                    Score = score
                                });
                            }
                            catch
                            {
                            }
                        }

                        Candidate actionTarget = FindById(candidates, selectedId);
                        if (actionTarget == null && candidates.Count > 0)
                        {
                            actionTarget = candidates.OrderByDescending(delegate(Candidate c) { return c.Score; }).First();
                        }

                        bool didAction = false;
                        if (actionTarget != null)
                        {
                            if (request == "play")
                            {
                                WaitWinRt(actionTarget.Session.TryPlayAsync(), 1200);
                                didAction = true;
                            }
                            else if (request == "pause")
                            {
                                WaitWinRt(actionTarget.Session.TryPauseAsync(), 1200);
                                didAction = true;
                            }
                            else if (request == "previous" && actionTarget.CanPrev)
                            {
                                WaitWinRt(actionTarget.Session.TrySkipPreviousAsync(), 1200);
                                didAction = true;
                            }
                            else if (request == "next" && actionTarget.CanNext)
                            {
                                WaitWinRt(actionTarget.Session.TrySkipNextAsync(), 1200);
                                didAction = true;
                            }
                            else if (request.StartsWith("seek ", StringComparison.Ordinal))
                            {
                                long milliseconds;
                                if (long.TryParse(request.Substring(5).Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out milliseconds))
                                {
                                    GlobalSystemMediaTransportControlsSessionTimelineProperties tl = actionTarget.Session.GetTimelineProperties();
                                    if (tl != null)
                                    {
                                        SeekRange sr = GetSeekRange(tl, actionTarget.Playback);
                                        if (sr != null)
                                        {
                                            long ticks = tl.StartTime.Ticks + milliseconds * 10000L;
                                            ticks = Math.Min(sr.End, Math.Max(sr.Start, ticks));
                                            WaitWinRt(actionTarget.Session.TryChangePlaybackPositionAsync(ticks), 1200);
                                            didAction = true;
                                        }
                                    }
                                }
                            }

                            if (didAction)
                            {
                                Thread.Sleep(40);
                                try
                                {
                                    GlobalSystemMediaTransportControlsSessionPlaybackInfo pb2 = actionTarget.Session.GetPlaybackInfo();
                                    if (pb2 != null)
                                    {
                                        actionTarget.Playback = pb2;
                                        actionTarget.Status = pb2.PlaybackStatus.ToString();
                                        actionTarget.IsPlaying = actionTarget.Status == "Playing";
                                        actionTarget.IsPaused = actionTarget.Status == "Paused";
                                        if (pb2.Controls != null)
                                        {
                                            actionTarget.CanPlay = pb2.Controls.IsPlayEnabled;
                                            actionTarget.CanPause = pb2.Controls.IsPauseEnabled;
                                            actionTarget.CanPrev = pb2.Controls.IsPreviousEnabled;
                                            actionTarget.CanNext = pb2.Controls.IsNextEnabled;
                                        }
                                    }
                                }
                                catch
                                {
                                }
                            }
                        }

                        if (!string.IsNullOrEmpty(pinnedId) && FindById(candidates, pinnedId) == null)
                        {
                            pinnedId = null;
                        }

                        List<Candidate> usable = candidates.Where(delegate(Candidate c)
                        {
                            return c.IsPlaying
                                || (c.IsChanging && string.Equals(c.Id, selectedId, StringComparison.Ordinal))
                                || (c.IsPaused && (!string.IsNullOrEmpty(c.Title) || string.Equals(c.Id, selectedId, StringComparison.Ordinal)));
                        }).ToList();

                        Candidate selected = null;
                        if (usable.Count > 0)
                        {
                            if (!string.IsNullOrEmpty(pinnedId))
                            {
                                selected = FindById(usable, pinnedId);
                            }
                            if (selected == null)
                            {
                                List<Candidate> playingList = usable.Where(delegate(Candidate c)
                                {
                                    return c.IsPlaying || (c.IsChanging && string.Equals(c.Id, selectedId, StringComparison.Ordinal));
                                }).ToList();
                                if (playingList.Count > 0)
                                {
                                    selected = playingList.OrderByDescending(delegate(Candidate c) { return c.Score; }).First();
                                }
                                else
                                {
                                    Candidate prevPaused = FindById(usable, selectedId);
                                    if (prevPaused != null && prevPaused.IsPaused)
                                    {
                                        selected = prevPaused;
                                    }
                                    else
                                    {
                                        selected = usable
                                            .Where(delegate(Candidate c) { return !string.IsNullOrEmpty(c.Title); })
                                            .OrderByDescending(delegate(Candidate c) { return c.Score; })
                                            .FirstOrDefault();
                                    }
                                }
                            }
                        }

                        if (selected == null)
                        {
                            selectedId = null;
                            artworkKey = null;
                            artworkHash = null;
                            prevTrackArtworkHash = null;
                            artworkRecheckCount = 0;
                            lastAudioSent = -1.0;
                            if (!string.Equals(lastResponseSig, "null", StringComparison.Ordinal))
                            {
                                lastResponseSig = "null";
                                Ipc.Emit("{\"ch\":\"media\",\"type\":\"state\",\"data\":null}");
                            }
                            else
                            {
                                Ipc.Emit("{\"ch\":\"media\",\"type\":\"state\",\"unchanged\":true}");
                            }
                            continue;
                        }

                        // Refresh selected candidate if it was served from cache and we have no event hook, or track just became selected.
                        if (selected.MetaFromCache && (!eventsHooked || !string.Equals(selected.Id, selectedId, StringComparison.Ordinal)))
                        {
                            try
                            {
                                GlobalSystemMediaTransportControlsSessionMediaProperties freshProps = WaitWinRt(selected.Session.TryGetMediaPropertiesAsync(), 900);
                                if (freshProps != null)
                                {
                                    string freshTitle = CleanText(freshProps.Title);
                                    string freshArtist = CleanText(freshProps.Artist);
                                    string freshAlbum = CleanText(freshProps.AlbumTitle);
                                    selected.Thumbnail = freshProps.Thumbnail;
                                    if (!string.IsNullOrEmpty(freshTitle))
                                    {
                                        selected.Title = freshTitle;
                                        selected.Artist = freshArtist;
                                        selected.Album = freshAlbum;
                                        lastValidMeta[selected.Id] = new ValidMeta { Title = freshTitle, Artist = freshArtist, Album = freshAlbum, AtUtc = nowUtc };
                                    }
                                    sessionMetaCache[selected.Id] = new CachedMeta
                                    {
                                        Title = selected.Title,
                                        Artist = selected.Artist,
                                        Album = selected.Album,
                                        Thumb = selected.Thumbnail,
                                        AtUtc = nowUtc
                                    };
                                }
                            }
                            catch
                            {
                            }
                        }

                        selectedId = selected.Id;
                        string outTitle = selected.Title;
                        string outArtist = selected.Artist;
                        if (!string.IsNullOrEmpty(outArtist) && string.Equals(outArtist, selected.Name, StringComparison.OrdinalIgnoreCase))
                        {
                            outArtist = string.Empty;
                        }

                        string key = selected.Id + "\n" + outTitle + "\n" + outArtist + "\n" + selected.Album;
                        bool trackChanged = !string.Equals(artworkKey, key, StringComparison.Ordinal);
                        if (trackChanged)
                        {
                            prevTrackArtworkHash = artworkHash;
                            artworkKey = key;
                            artworkHash = null;
                            artworkRecheckCount = 0;
                            nextArtworkCheck = DateTime.MinValue;
                            Interlocked.Exchange(ref _selectedArtworkDirty, 0);
                        }
                        else if (Interlocked.Exchange(ref _selectedArtworkDirty, 0) != 0)
                        {
                            // Allow re-reading thumbnail when SMTC signals updated media properties on the same track.
                            if (artworkRecheckCount >= 2) artworkRecheckCount = 1;
                            nextArtworkCheck = DateTime.MinValue;
                        }

                        bool sendArtworkField = false;
                        string artworkPayload = null;
                        bool shouldCheckArtwork = selected.Thumbnail != null && artworkRecheckCount < 4 && (
                            (artworkHash == null && nowUtc >= nextArtworkCheck) ||
                            (artworkRecheckCount < 2 && nowUtc >= nextArtworkCheck)
                        );
                        if (shouldCheckArtwork)
                        {
                            artworkRecheckCount++;
                            string skipPrev = (prevTrackArtworkHash != null && artworkRecheckCount <= 2) ? prevTrackArtworkHash : null;
                            string computedHash = null;
                            ArtworkData art = null;
                            try
                            {
                                art = GetArtworkData(selected.Thumbnail, artworkHash, skipPrev, out computedHash);
                            }
                            catch
                            {
                            }
                            if (art != null)
                            {
                                artworkHash = art.Hash;
                                artworkPayload = art.DataUrl;
                                sendArtworkField = true;
                                prevTrackArtworkHash = null;
                                nextArtworkCheck = artworkRecheckCount < 2 ? nowUtc.AddMilliseconds(1200) : DateTime.MaxValue;
                            }
                            else if (computedHash != null)
                            {
                                if (skipPrev != null && string.Equals(computedHash, skipPrev, StringComparison.Ordinal))
                                {
                                    nextArtworkCheck = nowUtc.AddMilliseconds(450);
                                }
                                else if (artworkHash != null && string.Equals(computedHash, artworkHash, StringComparison.Ordinal))
                                {
                                    nextArtworkCheck = DateTime.MaxValue;
                                }
                            }
                            else
                            {
                                nextArtworkCheck = artworkRecheckCount >= 4 ? DateTime.MaxValue : nowUtc.AddMilliseconds(1500);
                            }
                        }
                        else if (trackChanged && selected.Thumbnail == null)
                        {
                            sendArtworkField = true;
                            artworkPayload = null;
                        }

                        List<Candidate> orderedSources = null;
                        if (usable.Count > 1)
                        {
                            orderedSources = usable
                                .OrderBy(delegate(Candidate c) { return c.Name ?? string.Empty; }, StringComparer.OrdinalIgnoreCase)
                                .ThenBy(delegate(Candidate c) { return c.Id ?? string.Empty; }, StringComparer.OrdinalIgnoreCase)
                                .ToList();
                        }

                        double? audioLevel = null;
                        if (wantAudioLevel && selected.IsPlaying)
                        {
                            double masterPeak = audioSnap != null ? audioSnap.MasterPeak : 0.0;
                            double rawPeak = selected.AudioPeak > 0.0005 ? selected.AudioPeak : masterPeak;
                            double scaled = rawPeak > 0.0005 ? Math.Min(1.0, Math.Pow(rawPeak, 0.45) * 1.12) : 0.0;
                            audioLevel = Math.Round(scaled, 2);
                        }

                        bool isPlayingOut = selected.IsPlaying || (selected.IsChanging && selected.CanPause);
                        bool canToggle = isPlayingOut ? (selected.CanPause || selected.CanPlay) : (selected.CanPlay || selected.CanPause);

                        TimelineData timeline = GetTimeline(selected.Session, selected.Playback);
                        StringBuilder sig = new StringBuilder(256);
                        sig.Append(key).Append('\x1f')
                           .Append(selected.Id).Append('\x1f')
                           .Append(selected.Name).Append('\x1f')
                           .Append(selected.Kind).Append('\x1f')
                           .Append(outTitle).Append('\x1f')
                           .Append(outArtist).Append('\x1f')
                           .Append(isPlayingOut ? '1' : '0').Append('\x1f')
                           .Append(selected.CanPrev ? '1' : '0').Append('\x1f')
                           .Append(selected.CanNext ? '1' : '0').Append('\x1f')
                           .Append(canToggle ? '1' : '0').Append('\x1f');
                        if (timeline != null)
                        {
                            sig.Append(timeline.Position.ToString("0.###", CultureInfo.InvariantCulture)).Append('|')
                               .Append(timeline.Duration.ToString("0.###", CultureInfo.InvariantCulture)).Append('|')
                               .Append(timeline.UpdatedAt.ToString(CultureInfo.InvariantCulture)).Append('|')
                               .Append(timeline.Rate.ToString("0.###", CultureInfo.InvariantCulture)).Append('|');
                            if (timeline.HasSeek)
                            {
                                sig.Append(timeline.SeekMin.ToString("0.###", CultureInfo.InvariantCulture)).Append(':')
                                   .Append(timeline.SeekMax.ToString("0.###", CultureInfo.InvariantCulture));
                            }
                        }
                        sig.Append('\x1f');
                        if (orderedSources != null)
                        {
                            for (int i = 0; i < orderedSources.Count; i++)
                            {
                                Candidate c = orderedSources[i];
                                if (i > 0) sig.Append('\n');
                                sig.Append(c.Id).Append('\t')
                                   .Append(c.Name).Append('\t')
                                   .Append(!string.IsNullOrEmpty(c.Title) ? c.Title : (c.Name + " playback")).Append('\t')
                                   .Append(c.IsPlaying ? '1' : '0').Append('\t')
                                   .Append(string.Equals(c.Id, selected.Id, StringComparison.Ordinal) ? '1' : '0');
                            }
                        }
                        string stateSig = sig.ToString();
                        bool audioChanged = audioLevel.HasValue && Math.Abs(audioLevel.Value - lastAudioSent) >= 0.04;

                        if (sendArtworkField || !string.Equals(stateSig, lastResponseSig, StringComparison.Ordinal) || audioChanged)
                        {
                            if (audioLevel.HasValue)
                            {
                                lastAudioSent = audioLevel.Value;
                            }
                            else if (!selected.IsPlaying)
                            {
                                lastAudioSent = -1.0;
                            }
                            string json = BuildStateJson(key, selected, outTitle, outArtist, isPlayingOut, canToggle, timeline, orderedSources, sendArtworkField, artworkPayload, audioLevel);
                            Ipc.Emit(json);
                            lastResponseSig = stateSig;
                        }
                        else
                        {
                            Ipc.Emit("{\"ch\":\"media\",\"type\":\"state\",\"unchanged\":true}");
                        }
                    }
                    catch
                    {
                        if (!Program.IsExiting)
                        {
                            Ipc.Emit("{\"ch\":\"media\",\"type\":\"state\",\"unchanged\":true}");
                        }
                    }
                }
            }
            finally
            {
                UnsubscribeManager();
                AudioProbe.DisposeAll();
                if (_sha256 != null)
                {
                    try { _sha256.Dispose(); } catch { }
                    _sha256 = null;
                }
            }
        }
    }

    internal static class Program
    {
        private static int _exiting;
        public static bool IsExiting
        {
            get { return Volatile.Read(ref _exiting) != 0; }
        }

        private static void TriggerExit()
        {
            if (Interlocked.Exchange(ref _exiting, 1) != 0) return;
            SurfaceWatcher.DisposeAll();
            MediaWatcher.Shutdown();
        }

        private static void StartParentWatcher(int parentPid)
        {
            if (parentPid <= 0) return;
            Thread watcher = new Thread(delegate()
            {
                try
                {
                    using (Process parent = Process.GetProcessById(parentPid))
                    {
                        parent.WaitForExit();
                    }
                }
                catch
                {
                }
                finally
                {
                    TriggerExit();
                    Environment.Exit(0);
                }
            });
            watcher.IsBackground = true;
            watcher.Name = "IslandParentWatcher";
            watcher.Start();
        }

        private static int Main(string[] args)
        {
            try
            {
                Console.OutputEncoding = new UTF8Encoding(false);
                Console.InputEncoding = new UTF8Encoding(false);
            }
            catch
            {
            }

            SurfaceWatcher.InitDpi();

            int parentPid = 0;
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--parent-pid" && i + 1 < args.Length)
                {
                    int parsed;
                    if (int.TryParse(args[i + 1], NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed) && parsed > 0)
                    {
                        parentPid = parsed;
                    }
                    i++;
                }
            }

            if (parentPid > 0)
            {
                StartParentWatcher(parentPid);
            }

            MediaWatcher.Start();
            Ipc.EmitSimple("helper", "ready");

            try
            {
                string line;
                while ((line = Console.ReadLine()) != null)
                {
                    if (line.Length == 0) continue;
                    if (line == "quit") break;

                    if (line.StartsWith("surface ", StringComparison.Ordinal))
                    {
                        SurfaceWatcher.HandleCommand(line.Substring(8));
                    }
                    else if (line.StartsWith("media ", StringComparison.Ordinal))
                    {
                        MediaWatcher.Enqueue(line.Substring(6));
                    }
                }
            }
            catch
            {
            }
            finally
            {
                TriggerExit();
            }

            return 0;
        }
    }
}
