$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class IslandAudioProbe {
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class MMDeviceEnumeratorCom {}

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator {
        int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice {
        int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    }

    [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionManager2 {
        int GetAudioSessionControl(IntPtr AudioSessionGuid, int StreamFlags, out IntPtr SessionControl);
        int GetSimpleAudioVolume(IntPtr AudioSessionGuid, int StreamFlags, out IntPtr AudioVolume);
        int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
    }

    [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionEnumerator {
        int GetCount(out int SessionCount);
        int GetSession(int SessionCount, out IAudioSessionControl Session);
    }

    [Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl {
        int GetState(out int pRetVal);
    }

    [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl2 {
        int GetState(out int pRetVal);
        int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
        int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
        int GetGroupingParam(out Guid pRetVal);
        int SetGroupingParam(ref Guid Override, ref Guid EventContext);
        int RegisterAudioSessionNotification(IntPtr NewNotifications);
        int UnregisterAudioSessionNotification(IntPtr NewNotifications);
        int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int GetProcessId(out uint pRetVal);
        int IsSystemSoundsSession();
        int SetDuckingPreference(bool optOut);
    }

    [Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioMeterInformation {
        int GetPeakValue(out float pfPeak);
    }

    [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISimpleAudioVolume {
        int SetMasterVolume(float fLevel, ref Guid EventContext);
        int GetMasterVolume(out float pfLevel);
        int SetMute(bool bMute, ref Guid EventContext);
        int GetMute(out bool pbMute);
    }

    private static Guid IID_IAudioSessionManager2 = new Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");
    private static Guid IID_IAudioMeterInformation = new Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064");

    public class AudioSnapshot {
        public float MasterPeak;
        public Dictionary<string, float> ProcessPeaks = new Dictionary<string, float>(StringComparer.OrdinalIgnoreCase);
    }

    public static AudioSnapshot Sample(bool includeSessions) {
        var snap = new AudioSnapshot();
        IMMDeviceEnumerator enumerator = null;
        IMMDevice device = null;
        object meterObj = null;
        object mgrObj = null;
        IAudioSessionEnumerator sessionEnum = null;
        try {
            enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
            if (enumerator.GetDefaultAudioEndpoint(0, 1, out device) != 0 || device == null) return snap;

            Guid meterGuid = IID_IAudioMeterInformation;
            if (device.Activate(ref meterGuid, 23, IntPtr.Zero, out meterObj) == 0 && meterObj != null) {
                float masterPeak;
                if (((IAudioMeterInformation)meterObj).GetPeakValue(out masterPeak) == 0) {
                    snap.MasterPeak = masterPeak;
                }
            }

            if (!includeSessions) return snap;

            Guid mgrGuid = IID_IAudioSessionManager2;
            if (device.Activate(ref mgrGuid, 23, IntPtr.Zero, out mgrObj) == 0 && mgrObj != null) {
                var mgr = (IAudioSessionManager2)mgrObj;
                if (mgr.GetSessionEnumerator(out sessionEnum) == 0 && sessionEnum != null) {
                    int count;
                    sessionEnum.GetCount(out count);
                    for (int i = 0; i < count; i++) {
                        IAudioSessionControl ctrl = null;
                        try {
                            if (sessionEnum.GetSession(i, out ctrl) != 0 || ctrl == null) continue;
                            int state;
                            if (ctrl.GetState(out state) != 0 || state != 1) continue;
                            var ctrl2 = ctrl as IAudioSessionControl2;
                            if (ctrl2 == null) continue;
                            uint pid;
                            ctrl2.GetProcessId(out pid);
                            if (pid == 0) continue;

                            bool muted = false;
                            float volume = 1f;
                            var vol = ctrl as ISimpleAudioVolume;
                            if (vol != null) {
                                vol.GetMute(out muted);
                                vol.GetMasterVolume(out volume);
                            }
                            if (muted || volume <= 0.001f) continue;

                            float peak = 0f;
                            var meter = ctrl as IAudioMeterInformation;
                            if (meter != null) meter.GetPeakValue(out peak);
                            float effective = peak * volume;

                            string name = null;
                            try {
                                using (var proc = Process.GetProcessById((int)pid)) {
                                    name = proc.ProcessName;
                                }
                            } catch {}
                            if (string.IsNullOrEmpty(name)) continue;

                            float prev;
                            if (!snap.ProcessPeaks.TryGetValue(name, out prev) || effective > prev) {
                                snap.ProcessPeaks[name] = effective;
                            }
                        } catch {
                        } finally {
                            if (ctrl != null) Marshal.ReleaseComObject(ctrl);
                        }
                    }
                }
            }
        } catch {
        } finally {
            if (sessionEnum != null) Marshal.ReleaseComObject(sessionEnum);
            if (mgrObj != null) Marshal.ReleaseComObject(mgrObj);
            if (meterObj != null) Marshal.ReleaseComObject(meterObj);
            if (device != null) Marshal.ReleaseComObject(device);
            if (enumerator != null) Marshal.ReleaseComObject(enumerator);
        }
        return snap;
    }
}
"@

$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$propertiesType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$streamType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
$asManagedStream = [System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsStream' -and $_.GetParameters().Count -eq 1
} | Select-Object -First 1
$sha256 = [System.Security.Cryptography.SHA256]::Create()

function Wait-WinRt($operation, [type]$resultType, [int]$timeoutMs = 1500) {
    if (!$operation) { return $null }
    try {
        $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
        if ($task.Wait($timeoutMs)) { return $task.GetAwaiter().GetResult() }
    } catch {
        return $null
    }
    return $null
}

$appCache = @{}
$startAppsLoaded = $false
$startAppsMap = @{}

function Load-StartApps {
    if ($script:startAppsLoaded) { return }
    $script:startAppsLoaded = $true
    try {
        foreach ($entry in (Get-StartApps)) {
            if ($entry.AppID -and $entry.Name) {
                $script:startAppsMap[$entry.AppID] = [string]$entry.Name
            }
        }
    } catch {}
}

function Normalize-AppLabel([string]$label) {
    if ([string]::IsNullOrWhiteSpace($label)) { return $null }
    $clean = $label.Trim()
    switch -Regex ($clean) {
        '^Google Chrome' { return 'Chrome' }
        '^Microsoft Edge' { return 'Edge' }
        '^Mozilla Firefox' { return 'Firefox' }
        '^Brave' { return 'Brave' }
        '^Opera GX' { return 'Opera GX' }
        '^Opera' { return 'Opera' }
        '^Zen( Browser)?$' { return 'Zen' }
        '^Spotify' { return 'Spotify' }
        '^Apple Music' { return 'Apple Music' }
        '^YouTube Music' { return 'YouTube Music' }
        '^VLC media player' { return 'VLC' }
        '^Windows Media Player' { return 'Media Player' }
    }
    return $clean
}

function Resolve-AppInfo([string]$source) {
    if ([string]::IsNullOrWhiteSpace($source)) { return $null }
    if ($appCache.ContainsKey($source)) { return $appCache[$source] }

    # Never report Island itself.
    if ($source -match '(?i)(^app\.island\.desktop$|^island(\.exe)?$)') {
        $appCache[$source] = $null
        return $null
    }

    $info = switch -Regex ($source) {
        '(?i)(MicrosoftEdge|MSEdge)' { @{ Name = 'Edge'; Kind = 'browser'; Procs = @('msedge', 'msedgewebview2') }; break }
        '(?i)(^|[\.\\!_])Chrome(Beta|Canary|Dev|Stable|SXS)?(\.exe|[\.!_]|$)' { @{ Name = 'Chrome'; Kind = 'browser'; Procs = @('chrome') }; break }
        '(?i)(^|[\.\\!_])Chromium(\.exe|[\.!_]|$)' { @{ Name = 'Chromium'; Kind = 'browser'; Procs = @('chrome', 'chromium') }; break }
        '(?i)(Mozilla|Firefox)' { @{ Name = 'Firefox'; Kind = 'browser'; Procs = @('firefox') }; break }
        '(?i)Brave' { @{ Name = 'Brave'; Kind = 'browser'; Procs = @('brave') }; break }
        '(?i)Opera.*GX' { @{ Name = 'Opera GX'; Kind = 'browser'; Procs = @('opera') }; break }
        '(?i)Opera' { @{ Name = 'Opera'; Kind = 'browser'; Procs = @('opera') }; break }
        '(?i)Vivaldi' { @{ Name = 'Vivaldi'; Kind = 'browser'; Procs = @('vivaldi') }; break }
        '(?i)(TheBrowserCompany\.Arc|^Arc(\.exe|[\.!_]|$))' { @{ Name = 'Arc'; Kind = 'browser'; Procs = @('Arc') }; break }
        '(?i)(^|[\.\\!_])Zen(Browser)?(\.exe|[\.!_]|$)' { @{ Name = 'Zen'; Kind = 'browser'; Procs = @('zen') }; break }
        '(?i)Waterfox' { @{ Name = 'Waterfox'; Kind = 'browser'; Procs = @('waterfox') }; break }
        '(?i)LibreWolf' { @{ Name = 'LibreWolf'; Kind = 'browser'; Procs = @('librewolf') }; break }
        '(?i)Floorp' { @{ Name = 'Floorp'; Kind = 'browser'; Procs = @('floorp') }; break }
        '(?i)Thorium' { @{ Name = 'Thorium'; Kind = 'browser'; Procs = @('thorium') }; break }
        '(?i)Helium' { @{ Name = 'Helium'; Kind = 'browser'; Procs = @('helium', 'chrome') }; break }
        '(?i)Comet' { @{ Name = 'Comet'; Kind = 'browser'; Procs = @('comet') }; break }
        '(?i)(^|[\.\\!_])Dia(\.exe|[\.!_]|$)' { @{ Name = 'Dia'; Kind = 'browser'; Procs = @('dia') }; break }
        '(?i)Yandex' { @{ Name = 'Yandex'; Kind = 'browser'; Procs = @('browser') }; break }
        '(?i)DuckDuckGo' { @{ Name = 'DuckDuckGo'; Kind = 'browser'; Procs = @('DuckDuckGo') }; break }
        '(?i)Spotify' { @{ Name = 'Spotify'; Kind = 'music'; Procs = @('Spotify') }; break }
        '(?i)(AppleMusic|iTunes)' { @{ Name = 'Apple Music'; Kind = 'music'; Procs = @('AppleMusic', 'iTunes') }; break }
        '(?i)(youtube[-_. ]?music|ytmdesktop|pear[-_. ]?desktop)' { @{ Name = 'YouTube Music'; Kind = 'music'; Procs = @('YouTube Music', 'youtube-music', 'YouTube Music Desktop App') }; break }
        '(?i)Tidal' { @{ Name = 'Tidal'; Kind = 'music'; Procs = @('TIDAL') }; break }
        '(?i)Qobuz' { @{ Name = 'Qobuz'; Kind = 'music'; Procs = @('Qobuz') }; break }
        '(?i)Deezer' { @{ Name = 'Deezer'; Kind = 'music'; Procs = @('Deezer') }; break }
        '(?i)SoundCloud' { @{ Name = 'SoundCloud'; Kind = 'music'; Procs = @('SoundCloud') }; break }
        '(?i)Amazon.*Music' { @{ Name = 'Amazon Music'; Kind = 'music'; Procs = @('Amazon Music') }; break }
        '(?i)Plexamp' { @{ Name = 'Plexamp'; Kind = 'music'; Procs = @('Plexamp') }; break }
        '(?i)foobar2000' { @{ Name = 'foobar2000'; Kind = 'music'; Procs = @('foobar2000') }; break }
        '(?i)MusicBee' { @{ Name = 'MusicBee'; Kind = 'music'; Procs = @('MusicBee') }; break }
        '(?i)AIMP' { @{ Name = 'AIMP'; Kind = 'music'; Procs = @('AIMP') }; break }
        '(?i)Winamp' { @{ Name = 'Winamp'; Kind = 'music'; Procs = @('winamp') }; break }
        '(?i)(ZuneMusic|Windows\.Media\.Player|MediaPlayer)' { @{ Name = 'Media Player'; Kind = 'music'; Procs = @('Microsoft.Media.Player', 'wmplayer') }; break }
        '(?i)ZuneVideo' { @{ Name = 'Movies & TV'; Kind = 'video'; Procs = @('Video.UI') }; break }
        '(?i)(^|[\.\\!_])vlc(\.exe|[\.!_]|$)' { @{ Name = 'VLC'; Kind = 'video'; Procs = @('vlc') }; break }
        '(?i)(^|[\.\\!_])mpv(\.exe|[\.!_]|$)' { @{ Name = 'mpv'; Kind = 'video'; Procs = @('mpv') }; break }
        '(?i)PotPlayer' { @{ Name = 'PotPlayer'; Kind = 'video'; Procs = @('PotPlayerMini64', 'PotPlayerMini', 'PotPlayer64', 'PotPlayer') }; break }
        '(?i)mpc-(hc|be)' { @{ Name = 'MPC'; Kind = 'video'; Procs = @('mpc-hc64', 'mpc-hc', 'mpc-be64', 'mpc-be') }; break }
        '(?i)Discord' { @{ Name = 'Discord'; Kind = 'music'; Procs = @('Discord', 'DiscordPTB', 'DiscordCanary', 'Vesktop') }; break }
        '(?i)Telegram' { @{ Name = 'Telegram'; Kind = 'music'; Procs = @('Telegram') }; break }
        '(?i)WhatsApp' { @{ Name = 'WhatsApp'; Kind = 'music'; Procs = @('WhatsApp') }; break }
    }

    if (!$info) {
        # Resolve Windows StartApps AUMIDs (Firefox/Zen/Floorp hex hashes, Store PWAs, etc.).
        Load-StartApps
        $startName = $null
        if ($script:startAppsMap.ContainsKey($source)) {
            $startName = $script:startAppsMap[$source]
        }
        if ($startName) {
            $nice = Normalize-AppLabel $startName
            $kind = if ($nice -match '(?i)(Firefox|Zen|Floorp|Waterfox|LibreWolf|Chrome|Edge|Brave|Opera|Vivaldi|Arc|Browser)') { 'browser' }
                    elseif ($nice -match '(?i)(Music|Spotify|Audio|Tidal|Sound|Radio|Podcast|Beat|Tune)') { 'music' }
                    else { 'video' }
            $procGuess = ($nice -replace '\s+', '')
            $procs = @($procGuess)
            if ($nice -eq 'Firefox') { $procs = @('firefox') }
            elseif ($nice -eq 'Zen') { $procs = @('zen') }
            elseif ($nice -eq 'Floorp') { $procs = @('floorp') }
            elseif ($nice -eq 'Waterfox') { $procs = @('waterfox') }
            elseif ($nice -eq 'LibreWolf') { $procs = @('librewolf') }
            $info = @{ Name = $nice; Kind = $kind; Procs = $procs }
        } else {
            # Clean fallback for any .exe or Store AUMID so no valid player is ever dropped.
            $raw = $source
            if ($raw.Contains('\')) { $raw = [System.IO.Path]::GetFileName($raw) }
            if ($raw.Contains('!')) { $raw = $raw.Split('!')[-1] }
            $exeStem = $raw -replace '\.exe$', ''
            $clean = ($exeStem -replace '_[a-z0-9]{13}$', '' -replace '^[A-Za-z0-9]+\.', '').Trim()
            if ([string]::IsNullOrWhiteSpace($clean) -or $clean -eq 'App') {
                $clean = ($source.Split('_')[0].Split('.')[-1] -replace '\.exe$', '').Trim()
            }
            if ([string]::IsNullOrWhiteSpace($clean)) { $clean = 'Media' }
            $info = @{ Name = $clean; Kind = 'music'; Procs = @($exeStem) }
        }
    }

    $appCache[$source] = $info
    return $info
}

function Clean-Text([string]$value) {
    if ([string]::IsNullOrWhiteSpace($value)) { return '' }
    return (($value -replace '[\r\n\t]+', ' ') -replace '\s{2,}', ' ').Trim()
}

function Get-ArtworkData($reference) {
    if (!$reference) { return $null }
    $nativeStream = Wait-WinRt ($reference.OpenReadAsync()) $streamType 1200
    if (!$nativeStream) { return $null }

    $stream = $asManagedStream.Invoke($null, @($nativeStream))
    try {
        $length = $stream.Length
        if ($length -lt 12 -or $length -gt 2097152) { return $null }
        $reader = [System.IO.BinaryReader]::new($stream)
        $bytes = $reader.ReadBytes([int]$length)
        if ($bytes.Length -ne $length) { return $null }

        $signature = [BitConverter]::ToString($bytes, 0, 12)
        $mime = switch -Regex ($signature) {
            '^89-50-4E-47-0D-0A-1A-0A-' { 'image/png'; break }
            '^FF-D8-FF-' { 'image/jpeg'; break }
            '^52-49-46-46-.{11}-57-45-42-50$' { 'image/webp'; break }
            '^42-4D-' { 'image/bmp'; break }
        }
        if (!$mime) { return $null }

        $hashBytes = $sha256.ComputeHash($bytes)
        $hash = "$($bytes.Length):" + ([BitConverter]::ToString($hashBytes, 0, 8) -replace '-', '')
        return @{
            Hash = $hash
            DataUrl = 'data:' + $mime + ';base64,' + [Convert]::ToBase64String($bytes)
        }
    } finally {
        $stream.Dispose()
    }
}

function Get-SeekRange($timeline, $playback) {
    if (!$timeline -or !$playback -or !$playback.Controls -or !$playback.Controls.IsPlaybackPositionEnabled) { return $null }
    $start = [Math]::Max($timeline.StartTime.Ticks, $timeline.MinSeekTime.Ticks)
    $end = [Math]::Min($timeline.EndTime.Ticks, $timeline.MaxSeekTime.Ticks)
    if ($end -gt $start) { return @{ Start = $start; End = $end } }
    return $null
}

function Get-Timeline($session, $playback) {
    try {
        $timeline = $session.GetTimelineProperties()
        if (!$timeline -or $timeline.EndTime -eq [TimeSpan]::MaxValue) { return $null }

        $duration = ($timeline.EndTime - $timeline.StartTime).TotalSeconds
        if ($duration -le 0 -or $duration -gt 864000) { return $null }

        $position = ($timeline.Position - $timeline.StartTime).TotalSeconds
        if ($position -lt 0) { $position = 0 }
        if ($position -gt $duration) { $position = $duration }

        $updatedAt = [long]0
        try {
            $ms = $timeline.LastUpdatedTime.ToUnixTimeMilliseconds()
            if ($ms -gt 946684800000) { $updatedAt = $ms } # After year 2000
        } catch {}

        $rate = 1.0
        if ($null -ne $playback.PlaybackRate) {
            $r = [double]$playback.PlaybackRate
            if ($r -gt 0 -and $r -le 16) { $rate = $r }
        }

        $seek = Get-SeekRange $timeline $playback
        return [ordered]@{
            position = [Math]::Round($position, 3)
            duration = [Math]::Round($duration, 3)
            updatedAt = $updatedAt
            rate = $rate
            seek = if ($seek) {
                @{
                    min = [Math]::Round(($seek.Start - $timeline.StartTime.Ticks) / 10000000.0, 3)
                    max = [Math]::Round(($seek.End - $timeline.StartTime.Ticks) / 10000000.0, 3)
                }
            } else { $null }
        }
    } catch {
        return $null
    }
}

$manager = Wait-WinRt ($managerType::RequestAsync()) $managerType 5000
if (!$manager) { exit 1 }

# Signal readiness immediately so Node knows WinRT + Core Audio initialized cleanly.
[Console]::WriteLine('ready')
[Console]::Out.Flush()

$selectedId = $null
$pinnedId = $null
$lastValidMeta = @{}
$audibleSeenAt = @{}
$artworkKey = $null
$artworkHash = $null
$prevTrackArtworkHash = $null
$artworkRecheckCount = 0
$nextArtworkCheck = [DateTime]::MinValue
$lastResponse = ''
$lastAudioSent = -1.0

function Get-ProcessPeak($appInfo, $audioSnap, [DateTime]$nowUtc) {
    $peak = 0.0
    if ($appInfo -and $audioSnap -and $audioSnap.ProcessPeaks) {
        foreach ($procName in $appInfo.Procs) {
            if ([string]::IsNullOrWhiteSpace($procName)) { continue }
            $val = [float]0
            if ($audioSnap.ProcessPeaks.TryGetValue($procName, [ref]$val)) {
                if ($val -gt $peak) { $peak = [double]$val }
            }
        }
    }
    $idKey = if ($appInfo) { $appInfo.Name } else { '' }
    if ($peak -gt 0.0008 -and $idKey) {
        $script:audibleSeenAt[$idKey] = $nowUtc
    }
    $recentlyAudible = $false
    if ($idKey -and $script:audibleSeenAt.ContainsKey($idKey)) {
        if (($nowUtc - $script:audibleSeenAt[$idKey]).TotalMilliseconds -lt 2600) {
            $recentlyAudible = $true
        }
    }
    return @{ Peak = $peak; Audible = ($peak -gt 0.0008 -or $recentlyAudible) }
}

function Find-SessionById($candidates, [string]$id) {
    if (!$id) { return $null }
    foreach ($c in $candidates) {
        if ($c.Id -ceq $id) { return $c }
    }
    return $null
}

while ($null -ne ($request = [Console]::ReadLine())) {
    try {
        $nowUtc = [DateTime]::UtcNow
        $wantAudioLevel = ($request -eq 'status-active')

        if ($request -match '^select (.+)$') {
            $targetId = $Matches[1].Trim()
            $pinnedId = if ($targetId) { $targetId } else { $null }
        }

        $current = $null
        try { $current = $manager.GetCurrentSession() } catch {}
        $currentSource = if ($current) { $current.SourceAppUserModelId } else { $null }

        $rawSessions = @()
        try { $rawSessions = @($manager.GetSessions()) } catch {}

        $needAudioSessions = ($rawSessions.Count -gt 1) -or $wantAudioLevel
        $audioSnap = if ($needAudioSessions) { [IslandAudioProbe]::Sample($true) } else { $null }

        $sourceCounts = @{}
        $candidates = New-Object System.Collections.Generic.List[object]
        foreach ($session in $rawSessions) {
            try {
                $source = $session.SourceAppUserModelId
                $appInfo = Resolve-AppInfo $source
                if (!$appInfo) { continue }
                $playback = $session.GetPlaybackInfo()
                if (!$playback) { continue }
                $status = [string]$playback.PlaybackStatus
                if ($status -eq 'Closed') { continue }

                $sourceCounts[$source] = if ($sourceCounts.ContainsKey($source)) { $sourceCounts[$source] + 1 } else { 1 }
                $sessionId = if ($sourceCounts[$source] -eq 1) { $source } else { "$source#$($sourceCounts[$source])" }

                $props = Wait-WinRt ($session.TryGetMediaPropertiesAsync()) $propertiesType 900
                $title = if ($props) { Clean-Text $props.Title } else { '' }
                $artist = if ($props) { Clean-Text $props.Artist } else { '' }
                $album = if ($props) { Clean-Text $props.AlbumTitle } else { '' }
                $thumb = if ($props) { $props.Thumbnail } else { $null }

                # Hold brief metadata flickers while a session is changing tracks.
                if (!$title -and $lastValidMeta.ContainsKey($sessionId)) {
                    $held = $lastValidMeta[$sessionId]
                    if ($status -eq 'Changing' -or ($nowUtc - $held.At).TotalMilliseconds -lt 1200) {
                        $title = $held.Title
                        $artist = $held.Artist
                        $album = $held.Album
                    }
                } elseif ($title) {
                    $lastValidMeta[$sessionId] = @{ Title = $title; Artist = $artist; Album = $album; At = $nowUtc }
                }

                $controls = $playback.Controls
                $canPlay = [bool]($controls -and $controls.IsPlayEnabled)
                $canPause = [bool]($controls -and $controls.IsPauseEnabled)
                $canPrev = [bool]($controls -and $controls.IsPreviousEnabled)
                $canNext = [bool]($controls -and $controls.IsNextEnabled)
                $hasControls = $canPlay -or $canPause -or $canPrev -or $canNext

                # Skip empty/dead stopped sessions.
                if ($status -eq 'Stopped' -and !$title) { continue }
                if ($status -eq 'Opened' -and !$title -and !$hasControls) { continue }

                $isCurrent = $false
                if ($current) {
                    if ([object]::ReferenceEquals($session, $current)) {
                        $isCurrent = $true
                    } elseif ($source -ceq $currentSource -and $sourceCounts[$source] -eq 1) {
                        $isCurrent = $true
                    }
                }

                $audio = Get-ProcessPeak $appInfo $audioSnap $nowUtc
                $isPlaying = ($status -eq 'Playing')
                $isChanging = ($status -eq 'Changing')
                $isPaused = ($status -eq 'Paused')

                # Determine icon kind from WinRT PlaybackType when available, else app kind.
                $kind = $appInfo.Kind
                $pbType = if ($playback.PlaybackType) { [string]$playback.PlaybackType } else { '' }
                if ($pbType -eq 'Music') { $kind = 'music' }
                elseif ($pbType -eq 'Video') { $kind = 'video' }

                # Score candidate so real audible playback always beats silent previews / stale tabs.
                $score = 0
                if ($isPlaying) { $score += 1000 }
                elseif ($isChanging -and $sessionId -ceq $selectedId) { $score += 850 }
                elseif ($isPaused) { $score += 200 }
                else { $score += 50 }

                if ($isPlaying -and $audio.Audible) { $score += 500 }
                if ($title) { $score += 120 }
                if ($hasControls) { $score += 60 }
                if ($isCurrent) { $score += 180 }
                if ($sessionId -ceq $selectedId) { $score += 90 }
                if ($sessionId -ceq $pinnedId) { $score += 2000 }

                $candidates.Add([pscustomobject]@{
                    Id = $sessionId
                    Source = $source
                    App = $appInfo
                    Name = $appInfo.Name
                    Kind = $kind
                    Session = $session
                    Playback = $playback
                    Status = $status
                    IsPlaying = $isPlaying
                    IsChanging = $isChanging
                    IsPaused = $isPaused
                    IsCurrent = $isCurrent
                    Audible = $audio.Audible
                    AudioPeak = $audio.Peak
                    Title = $title
                    Artist = $artist
                    Album = $album
                    Thumbnail = $thumb
                    CanPlay = $canPlay
                    CanPause = $canPause
                    CanPrev = $canPrev
                    CanNext = $canNext
                    HasControls = $hasControls
                    Score = $score
                })
            } catch {
                continue
            }
        }

        # Execute user commands against the currently selected session before re-reading state.
        $actionTarget = Find-SessionById $candidates $selectedId
        if (!$actionTarget -and $candidates.Count -gt 0) {
            $actionTarget = $candidates | Sort-Object Score -Descending | Select-Object -First 1
        }
        $didAction = $false
        if ($actionTarget) {
            if ($request -eq 'play') {
                $null = Wait-WinRt ($actionTarget.Session.TryPlayAsync()) ([bool]) 1200
                $didAction = $true
            } elseif ($request -eq 'pause') {
                $null = Wait-WinRt ($actionTarget.Session.TryPauseAsync()) ([bool]) 1200
                $didAction = $true
            } elseif ($request -eq 'previous' -and $actionTarget.CanPrev) {
                $null = Wait-WinRt ($actionTarget.Session.TrySkipPreviousAsync()) ([bool]) 1200
                $didAction = $true
            } elseif ($request -eq 'next' -and $actionTarget.CanNext) {
                $null = Wait-WinRt ($actionTarget.Session.TrySkipNextAsync()) ([bool]) 1200
                $didAction = $true
            } elseif ($request -match '^seek ([0-9]+)$') {
                $milliseconds = [long]$Matches[1]
                $tl = $actionTarget.Session.GetTimelineProperties()
                if ($tl) {
                    $seekRange = Get-SeekRange $tl $actionTarget.Playback
                    if ($seekRange) {
                        $ticks = [long]($tl.StartTime.Ticks + $milliseconds * 10000)
                        $ticks = [Math]::Min($seekRange.End, [Math]::Max($seekRange.Start, $ticks))
                        $null = Wait-WinRt ($actionTarget.Session.TryChangePlaybackPositionAsync($ticks)) ([bool]) 1200
                        $didAction = $true
                    }
                }
            }
            if ($didAction) {
                # Give SMTC a tiny moment to reflect play/pause/seek before reading updated playback info.
                Start-Sleep -Milliseconds 40
                try {
                    $pb2 = $actionTarget.Session.GetPlaybackInfo()
                    if ($pb2) {
                        $actionTarget.Playback = $pb2
                        $actionTarget.Status = [string]$pb2.PlaybackStatus
                        $actionTarget.IsPlaying = ($actionTarget.Status -eq 'Playing')
                        $actionTarget.IsPaused = ($actionTarget.Status -eq 'Paused')
                        if ($pb2.Controls) {
                            $actionTarget.CanPlay = [bool]$pb2.Controls.IsPlayEnabled
                            $actionTarget.CanPause = [bool]$pb2.Controls.IsPauseEnabled
                            $actionTarget.CanPrev = [bool]$pb2.Controls.IsPreviousEnabled
                            $actionTarget.CanNext = [bool]$pb2.Controls.IsNextEnabled
                        }
                    }
                } catch {}
            }
        }

        # Clear pin if pinned session no longer exists.
        if ($pinnedId -and !(Find-SessionById $candidates $pinnedId)) {
            $pinnedId = $null
        }

        # Choose the winning candidate.
        $usable = @($candidates | Where-Object {
            $_.IsPlaying -or
            ($_.IsChanging -and $_.Id -ceq $selectedId) -or
            ($_.IsPaused -and ($_.Title -or $_.Id -ceq $selectedId))
        })

        $selected = $null
        if ($usable.Count -gt 0) {
            # If user pinned a source, always keep it while alive.
            if ($pinnedId) {
                $selected = Find-SessionById $usable $pinnedId
            }
            if (!$selected) {
                $playingList = @($usable | Where-Object { $_.IsPlaying -or ($_.IsChanging -and $_.Id -ceq $selectedId) })
                if ($playingList.Count -gt 0) {
                    $selected = $playingList | Sort-Object Score -Descending | Select-Object -First 1
                } else {
                    # Nothing is actively playing: prefer previously selected paused session, else current paused session with title.
                    $prevPaused = Find-SessionById $usable $selectedId
                    if ($prevPaused -and $prevPaused.IsPaused) {
                        $selected = $prevPaused
                    } else {
                        $selected = $usable | Where-Object { $_.Title } | Sort-Object Score -Descending | Select-Object -First 1
                    }
                }
            }
        }

        if (!$selected) {
            $selectedId = $null
            $artworkKey = $null
            $artworkHash = $null
            $prevTrackArtworkHash = $null
            $artworkRecheckCount = 0
            $lastAudioSent = -1.0
            if ($lastResponse -cne 'null') {
                $lastResponse = 'null'
                [Console]::WriteLine('null')
            } else {
                [Console]::WriteLine()
            }
            [Console]::Out.Flush()
            continue
        }

        $selectedId = $selected.Id
        $title = $selected.Title
        $artist = $selected.Artist
        if ($artist -and $artist -ieq $selected.Name) { $artist = '' }

        $key = @($selected.Id, $title, $artist, $selected.Album) -join "`n"
        $trackChanged = ($artworkKey -cne $key)
        if ($trackChanged) {
            $prevTrackArtworkHash = $artworkHash
            $artworkKey = $key
            $artworkHash = $null
            $artworkRecheckCount = 0
            $nextArtworkCheck = [DateTime]::MinValue
        }

        $sendArtworkField = $false
        $artworkPayload = $null
        $shouldCheckArtwork = $selected.Thumbnail -and (
            (!$artworkHash -and $nowUtc -ge $nextArtworkCheck) -or
            ($artworkRecheckCount -lt 2 -and $nowUtc -ge $nextArtworkCheck)
        )
        if ($shouldCheckArtwork) {
            $artworkRecheckCount++
            $art = $null
            try { $art = Get-ArtworkData $selected.Thumbnail } catch {}
            if ($art) {
                # Reject stale thumbnail from the immediately previous track during the first 2 checks.
                if ($prevTrackArtworkHash -and $art.Hash -ceq $prevTrackArtworkHash -and $artworkRecheckCount -le 2) {
                    $nextArtworkCheck = $nowUtc.AddMilliseconds(450)
                } elseif ($art.Hash -cne $artworkHash) {
                    $artworkHash = $art.Hash
                    $artworkPayload = $art.DataUrl
                    $sendArtworkField = $true
                    $prevTrackArtworkHash = $null
                    # Schedule one verification pass 1200ms later in case YouTube swaps a placeholder art.
                    $nextArtworkCheck = if ($artworkRecheckCount -lt 2) { $nowUtc.AddMilliseconds(1200) } else { [DateTime]::MaxValue }
                } else {
                    $nextArtworkCheck = [DateTime]::MaxValue
                }
            } else {
                $nextArtworkCheck = $nowUtc.AddMilliseconds(1500)
            }
        } elseif ($trackChanged -and !$selected.Thumbnail) {
            $sendArtworkField = $true
            $artworkPayload = $null
        }

        $sourcesList = $null
        if ($usable.Count -gt 1) {
            $orderedSources = $usable | Sort-Object @{Expression={$_.Name}; Ascending=$true}, @{Expression={$_.Id}; Ascending=$true}
            $sourcesList = @($orderedSources | ForEach-Object {
                [ordered]@{
                    id = $_.Id
                    name = $_.Name
                    title = if ($_.Title) { $_.Title } else { "$($_.Name) playback" }
                    playing = $_.IsPlaying
                    active = ($_.Id -ceq $selected.Id)
                }
            })
        }

        # Live audio level (only quantized & emitted when expanded Media tab is active and playing).
        $audioLevel = $null
        if ($wantAudioLevel -and $selected.IsPlaying) {
            $masterPeak = if ($audioSnap) { [double]$audioSnap.MasterPeak } else { 0.0 }
            $rawPeak = if ($selected.AudioPeak -gt 0.0005) { $selected.AudioPeak } else { $masterPeak }
            # Perceptual compression so quiet/normal listening levels still produce lively bar motion.
            $scaled = if ($rawPeak -gt 0.0005) { [Math]::Min(1.0, [Math]::Pow($rawPeak, 0.45) * 1.12) } else { 0.0 }
            $audioLevel = [Math]::Round($scaled, 2)
        }

        $isPlayingOut = $selected.IsPlaying -or ($selected.IsChanging -and $selected.CanPause)
        $canToggle = if ($isPlayingOut) { $selected.CanPause -or $selected.CanPlay } else { $selected.CanPlay -or $selected.CanPause }

        $state = [ordered]@{
            sessionKey = $key
            sourceId = $selected.Id
            browser = $selected.Name
            kind = $selected.Kind
            title = $title
            artist = $artist
            playing = $isPlayingOut
            canPrevious = $selected.CanPrev
            canNext = $selected.CanNext
            canToggle = $canToggle
            timeline = Get-Timeline $selected.Session $selected.Playback
        }
        if ($sourcesList) { $state['sources'] = $sourcesList }

        $baseResponse = $state | ConvertTo-Json -Compress -Depth 5
        $audioChanged = ($null -ne $audioLevel) -and ([Math]::Abs($audioLevel - $lastAudioSent) -ge 0.04)

        if ($sendArtworkField -or $baseResponse -cne $lastResponse -or $audioChanged) {
            $stateModified = $false
            if ($sendArtworkField) {
                $state['artwork'] = $artworkPayload
                $stateModified = $true
            }
            if ($null -ne $audioLevel) {
                $state['audioLevel'] = $audioLevel
                $lastAudioSent = $audioLevel
                $stateModified = $true
            } elseif (!$selected.IsPlaying) {
                $lastAudioSent = -1.0
            }
            $outJson = if ($stateModified) { $state | ConvertTo-Json -Compress -Depth 5 } else { $baseResponse }
            [Console]::WriteLine($outJson)
            $lastResponse = $baseResponse
        } else {
            [Console]::WriteLine()
        }
        [Console]::Out.Flush()
    } catch {
        # Transient error: do NOT wipe valid playback state on a single glitch!
        [Console]::WriteLine()
        [Console]::Out.Flush()
    }
}
