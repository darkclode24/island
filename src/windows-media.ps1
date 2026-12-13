$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime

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

function Wait-WinRt($operation, [type]$resultType) {
    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    if ($task.Wait(1800)) { $task.GetAwaiter().GetResult() }
}

function Get-BrowserName([string]$source) {
    switch -Regex ($source) {
        '^(Microsoft\.)?(MicrosoftEdge|MSEdge)([.!_-]|$)' { 'Edge'; break }
        '^(Google\.)?Chrome([.!_-]|$)' { 'Chrome'; break }
        '^(Mozilla\.)?Firefox([.!_-]|$)' { 'Firefox'; break }
        '^Brave(Software)?([.!_-]|$)' { 'Brave'; break }
        '^Opera( GX)?([.!_-]|$)' { 'Opera'; break }
        '^(Vivaldi|Helium|Arc|Chromium|Zen|Waterfox|LibreWolf|Floorp|Thorium|Comet)([.!_-]|$)' { $Matches[1]; break }
    }
}

function Get-Artwork($reference) {
    if (!$reference) { return }
    $nativeStream = Wait-WinRt ($reference.OpenReadAsync()) $streamType
    if (!$nativeStream) { return }

    $stream = $asManagedStream.Invoke($null, @($nativeStream))
    try {
        $length = $stream.Length
        if ($length -lt 12 -or $length -gt 1048576) { return }
        $reader = [System.IO.BinaryReader]::new($stream)
        $bytes = $reader.ReadBytes([int]$length)
        if ($bytes.Length -ne $length) { return }

        $signature = [BitConverter]::ToString($bytes, 0, 12)
        $mime = switch -Regex ($signature) {
            '^89-50-4E-47-0D-0A-1A-0A-' { 'image/png'; break }
            '^FF-D8-FF-' { 'image/jpeg'; break }
            '^52-49-46-46-.{11}-57-45-42-50$' { 'image/webp'; break }
            '^42-4D-' { 'image/bmp'; break }
        }
        if ($mime) { 'data:' + $mime + ';base64,' + [Convert]::ToBase64String($bytes) }
    } finally {
        $stream.Dispose()
    }
}

function Get-SeekRange($timeline, $playback) {
    if (!$playback.Controls.IsPlaybackPositionEnabled) { return }
    $start = [Math]::Max($timeline.StartTime.Ticks, $timeline.MinSeekTime.Ticks)
    $end = [Math]::Min($timeline.EndTime.Ticks, $timeline.MaxSeekTime.Ticks)
    if ($end -gt $start) { @{ Start = $start; End = $end } }
}

function Get-Timeline($candidate) {
    try {
        $timeline = $candidate.Session.GetTimelineProperties()
        if (!$timeline -or $timeline.EndTime -eq [TimeSpan]::MaxValue) { return }

        $duration = ($timeline.EndTime - $timeline.StartTime).TotalSeconds
        if ($duration -le 0) { return }

        $seek = Get-SeekRange $timeline $candidate.Playback
        [ordered]@{
            position = ($timeline.Position - $timeline.StartTime).TotalSeconds
            duration = $duration
            updatedAt = [Math]::Max([long]0, $timeline.LastUpdatedTime.ToUnixTimeMilliseconds())
            rate = if ($null -eq $candidate.Playback.PlaybackRate) { 1 } else { [double]$candidate.Playback.PlaybackRate }
            seek = if ($seek) {
                @{
                    min = ($seek.Start - $timeline.StartTime.Ticks) / 10000000
                    max = ($seek.End - $timeline.StartTime.Ticks) / 10000000
                }
            } else { $null }
        }
    } catch {
        return
    }
}

$manager = Wait-WinRt ($managerType::RequestAsync()) $managerType
if (!$manager) { exit 1 }

$selected = $null
$artworkKey = $null
$artwork = $null
$nextArtworkAttempt = [DateTime]::MinValue
$lastResponse = ''
while ($null -ne ($request = [Console]::ReadLine())) {
    try {
        if (($request -eq 'play' -or $request -eq 'pause') -and $selected) {
            if ($request -eq 'play') { $operation = $selected.Session.TryPlayAsync() }
            else { $operation = $selected.Session.TryPauseAsync() }
            $null = Wait-WinRt $operation ([bool])
        }
        if ($selected -and ($request -eq 'previous' -or $request -eq 'next')) {
            $controls = $selected.Session.GetPlaybackInfo().Controls
            if ($request -eq 'previous' -and $controls.IsPreviousEnabled) {
                $null = Wait-WinRt ($selected.Session.TrySkipPreviousAsync()) ([bool])
            } elseif ($request -eq 'next' -and $controls.IsNextEnabled) {
                $null = Wait-WinRt ($selected.Session.TrySkipNextAsync()) ([bool])
            }
        }
        if ($selected -and $request -match '^seek ([0-9]+)$') {
            $milliseconds = [long]$Matches[1]
            $timeline = $selected.Session.GetTimelineProperties()
            if ($timeline) {
                $seek = Get-SeekRange $timeline ($selected.Session.GetPlaybackInfo())
                if ($seek) {
                    $ticks = [long]($timeline.StartTime.Ticks + $milliseconds * 10000)
                    $ticks = [Math]::Min($seek.End, [Math]::Max($seek.Start, $ticks))
                    $null = Wait-WinRt ($selected.Session.TryChangePlaybackPositionAsync($ticks)) ([bool])
                }
            }
        }

        $current = $manager.GetCurrentSession()
        $candidates = foreach ($session in $manager.GetSessions()) {
            $source = $session.SourceAppUserModelId
            $browser = Get-BrowserName $source
            if (!$browser) { continue }
            $playback = $session.GetPlaybackInfo()
            if (!$playback) { continue }
            [pscustomobject]@{ Session = $session; Browser = $browser; Source = $source; Playback = $playback }
        }
        $playing = @($candidates | Where-Object { $_.Playback.PlaybackStatus -eq 'Playing' })
        $next = $playing | Where-Object { $_.Source -eq $current.SourceAppUserModelId } | Select-Object -First 1
        if (!$next -and $playing.Count) { $next = $playing[0] }
        if (!$next -and $selected) {
            $next = $candidates | Where-Object {
                $_.Source -eq $selected.Source -and $_.Playback.PlaybackStatus -eq 'Paused'
            } | Select-Object -First 1
        }

        $selected = $next
        if (!$selected) {
            $artworkKey = $null
            $artwork = $null
            $lastResponse = 'null'
            [Console]::WriteLine($lastResponse)
            continue
        }

        $properties = Wait-WinRt ($selected.Session.TryGetMediaPropertiesAsync()) $propertiesType
        $title = $properties.Title
        $artist = $properties.Artist
        $key = @($selected.Source, $title, $artist, $properties.AlbumTitle) -join "`n"
        if ($artworkKey -cne $key) {
            $artworkKey = $key
            $artwork = $null
            $nextArtworkAttempt = [DateTime]::MinValue
        }
        $sendArtwork = $false
        if (!$artwork -and $properties.Thumbnail -and [DateTime]::UtcNow -ge $nextArtworkAttempt) {
            $nextArtworkAttempt = [DateTime]::UtcNow.AddSeconds(5)
            try { $artwork = Get-Artwork $properties.Thumbnail } catch {}
            $sendArtwork = [bool]$artwork
        }
        $isPlaying = $selected.Playback.PlaybackStatus -eq 'Playing'
        $controls = $selected.Playback.Controls
        $state = [ordered]@{
            sessionKey = $key
            browser = $selected.Browser
            title = $title
            artist = $artist
            playing = $isPlaying
            canPrevious = [bool]$controls.IsPreviousEnabled
            canNext = [bool]$controls.IsNextEnabled
            canToggle = if ($isPlaying) { $controls.IsPauseEnabled } else { $controls.IsPlayEnabled }
            timeline = Get-Timeline $selected
        }
        # Only serialize the image when it first becomes available for this track.
        $response = $state | ConvertTo-Json -Compress
        if ($sendArtwork) {
            $state['artwork'] = $artwork
            [Console]::WriteLine(($state | ConvertTo-Json -Compress))
        } elseif ($response -ceq $lastResponse) { [Console]::WriteLine() }
        else { [Console]::WriteLine($response) }
        $lastResponse = $response
    } catch {
        $artworkKey = $null
        $artwork = $null
        $lastResponse = 'null'
        [Console]::WriteLine($lastResponse)
    }
}
