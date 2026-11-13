[CmdletBinding()]
param(
    [string] $ArtifactDirectory,

    [ValidateSet("none", "msi", "nsis", "both")]
    [string] $Installer = "both",

    [string] $ExecutablePath,
    [string] $MediaFixtureDirectory,
    [string] $OutputDirectory,
    [switch] $Install,
    [switch] $Uninstall,
    [switch] $KeepInstalled,
    [switch] $RunUi,
    [switch] $MeasurePerformance,
    [switch] $RequireTwoMonitors,
    [switch] $FailOnSkipped
)

<#
Runs the Windows release gates that can be made deterministic from PowerShell.

The script deliberately does not install anything unless -Install is passed.
It also never signs files; use Sign-WindowsArtifacts.ps1 with a certificate
thumbprint and an RFC 3161 timestamp service. Interactive drag/drop and display
scaling changes remain explicit manual gates in the generated report.
#>

$ErrorActionPreference = "Stop"
$script:Results = @()
$script:StartedProcessIds = @()

function Add-ValidationResult {
    param(
        [string] $Name,
        [ValidateSet("PASS", "FAIL", "SKIP", "BLOCKED", "NOT_RUN")]
        [string] $Status,
        [string] $Details,
        [string] $Evidence = $null
    )
    $script:Results += [pscustomobject]@{
        Name = $Name
        Status = $Status
        Details = $Details
        Evidence = $Evidence
    }
    $color = switch ($Status) {
        "PASS" { "Green" }
        "FAIL" { "Red" }
        "BLOCKED" { "Yellow" }
        default { "DarkYellow" }
    }
    Write-Host ("[{0,-7}] {1}: {2}" -f $Status, $Name, $Details) -ForegroundColor $color
}

function Quote-ProcessArgument {
    param([string] $Value)
    return '"' + $Value.Replace('"', '\"') + '"'
}

function Get-Artifacts {
    param([string] $Root)
    if ([string]::IsNullOrWhiteSpace($Root)) {
        return @()
    }
    if (-not (Test-Path -LiteralPath $Root -PathType Container)) {
        return @()
    }
    return @(Get-ChildItem -LiteralPath $Root -File -Recurse |
        Where-Object {
            $_.Extension -eq ".msi" -or
            ($_.Extension -eq ".exe" -and
                ($_.FullName -match "(?i)\\nsis\\" -or $_.Name -match "(?i)(setup|install)"))
        })
}

function Get-LunaUninstallEntries {
    $locations = @(
        "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall",
        "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall",
        "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"
    )
    $entries = foreach ($location in $locations) {
        Get-ChildItem -Path $location -ErrorAction SilentlyContinue |
            ForEach-Object {
                $properties = Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue
                if ($properties.DisplayName -like "*Luma Player*") {
                    $properties | Add-Member -NotePropertyName RegistryKey -NotePropertyValue $_.PSChildName -PassThru
                }
            }
    }
    return @($entries)
}

function Find-LunaExecutable {
    if (-not [string]::IsNullOrWhiteSpace($ExecutablePath)) {
        if (-not (Test-Path -LiteralPath $ExecutablePath -PathType Leaf)) {
            throw "-ExecutablePath does not exist: $ExecutablePath"
        }
        return (Resolve-Path -LiteralPath $ExecutablePath).Path
    }

    $candidates = @(
        (Join-Path $env:LOCALAPPDATA "Luma Player\luna-player.exe"),
        (Join-Path $env:LOCALAPPDATA "Programs\Luma Player\luna-player.exe"),
        (Join-Path ${env:ProgramFiles} "Luma Player\luna-player.exe"),
        (Join-Path ${env:ProgramFiles(x86)} "Luma Player\luna-player.exe")
    )
    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }

    foreach ($entry in (Get-LunaUninstallEntries)) {
        if (-not [string]::IsNullOrWhiteSpace($entry.InstallLocation)) {
            $candidate = Join-Path $entry.InstallLocation "luna-player.exe"
            if (Test-Path -LiteralPath $candidate -PathType Leaf) {
                return (Resolve-Path -LiteralPath $candidate).Path
            }
        }
    }
    return $null
}

function Wait-ForMainWindow {
    param(
        [System.Diagnostics.Process] $Process,
        [int] $TimeoutSeconds = 30
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        try {
            $Process.Refresh()
            if ($Process.HasExited) {
                return [IntPtr]::Zero
            }
            if ($Process.MainWindowHandle -ne [IntPtr]::Zero) {
                return $Process.MainWindowHandle
            }
        } catch {
            return [IntPtr]::Zero
        }
        Start-Sleep -Milliseconds 250
    }
    return [IntPtr]::Zero
}

function Start-Luna {
    param(
        [string] $Path,
        [string[]] $Arguments
    )
    $argumentText = ($Arguments | ForEach-Object { Quote-ProcessArgument $_ }) -join " "
    $process = Start-Process -FilePath $Path -ArgumentList $argumentText -PassThru
    $script:StartedProcessIds += $process.Id
    return $process
}

function Add-NativeWindowType {
    if (-not ([System.Management.Automation.PSTypeName]"LunaWindowsValidation.NativeMethods").Type) {
        Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace LunaWindowsValidation {
    public static class NativeMethods {
        [StructLayout(LayoutKind.Sequential)]
        public struct Rect { public int Left; public int Top; public int Right; public int Bottom; }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct MonitorInfo { public int Size; public Rect Monitor; public Rect Work; public uint Flags; }

        public delegate bool MonitorEnumProc(IntPtr monitor, IntPtr dc, ref Rect rect, IntPtr data);

        [DllImport("user32.dll")]
        public static extern uint GetDpiForWindow(IntPtr window);

        [DllImport("user32.dll")]
        public static extern bool GetWindowRect(IntPtr window, out Rect rect);

        [DllImport("user32.dll")]
        public static extern bool SetWindowPos(IntPtr window, IntPtr insertAfter, int x, int y, int width, int height, uint flags);

        [DllImport("user32.dll")]
        private static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonitorEnumProc callback, IntPtr data);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);

        public static List<Rect> GetMonitors() {
            var monitors = new List<Rect>();
            MonitorEnumProc callback = delegate(IntPtr monitor, IntPtr dc, ref Rect rect, IntPtr data) {
                var info = new MonitorInfo();
                info.Size = Marshal.SizeOf(typeof(MonitorInfo));
                if (GetMonitorInfo(monitor, ref info)) monitors.Add(info.Monitor);
                return true;
            };
            EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, callback, IntPtr.Zero);
            return monitors;
        }
    }
}
"@
    }
}

function Test-InstalledAssociation {
    $extensions = @(".mp4", ".mkv", ".avi", ".mov", ".webm")
    $association = $null
    foreach ($root in @("HKCU:\Software\Classes", "HKLM:\Software\Classes")) {
        foreach ($extension in $extensions) {
            $keyPath = Join-Path $root $extension
            if (Test-Path -LiteralPath $keyPath) {
                $key = Get-Item -LiteralPath $keyPath
                $progid = $key.GetValue("")
                if ($progid) {
                    $commandPath = Join-Path (Join-Path $root $progid) "shell\open\command"
                    if (Test-Path -LiteralPath $commandPath) {
                        $command = (Get-Item -LiteralPath $commandPath).GetValue("")
                        if ($command -match "(?i)(luma|luna)[-_ ]player") {
                            $association = "$extension -> $command"
                            break
                        }
                    }
                }
            }
        }
        if ($association) { break }
    }
    if ($association) {
        Add-ValidationResult "Explorer Open With registration" "PASS" $association
    } else {
        Add-ValidationResult "Explorer Open With registration" "FAIL" "No installed video association points to Luma Player."
    }
}

function Test-UiAccessibility {
    param([IntPtr] $WindowHandle)
    try {
        Add-Type -AssemblyName UIAutomationClient
        Add-Type -AssemblyName UIAutomationTypes
        $window = [System.Windows.Automation.AutomationElement]::FromHandle($WindowHandle)
        if (-not $window) { throw "The main window is not exposed to UI Automation." }
        $name = $window.Current.Name
        if ([string]::IsNullOrWhiteSpace($name)) {
            Add-ValidationResult "Accessibility: named main window" "FAIL" "The main window has no accessible name."
        } else {
            Add-ValidationResult "Accessibility: named main window" "PASS" "Name='$name'."
        }

        $buttonCondition = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::Button
        )
        $buttons = @($window.FindAll(
            [System.Windows.Automation.TreeScope]::Descendants,
            $buttonCondition
        ))
        $unnamed = @($buttons | Where-Object {
            [string]::IsNullOrWhiteSpace($_.Current.Name)
        })
        if ($unnamed.Count -gt 0) {
            Add-ValidationResult "Accessibility: named buttons" "FAIL" "$($unnamed.Count) button(s) have no accessible name."
        } else {
            Add-ValidationResult "Accessibility: named buttons" "PASS" "$($buttons.Count) button(s) exposed with names."
        }
    } catch {
        Add-ValidationResult "Accessibility smoke" "BLOCKED" $_.Exception.Message
    }
}

function Test-DisplayBehavior {
    param([IntPtr] $WindowHandle)
    Add-NativeWindowType
    $dpi = [LunaWindowsValidation.NativeMethods]::GetDpiForWindow($WindowHandle)
    if ($dpi -gt 0) {
        Add-ValidationResult "High-DPI awareness" "PASS" "GetDpiForWindow returned $dpi DPI."
    } else {
        Add-ValidationResult "High-DPI awareness" "FAIL" "GetDpiForWindow returned 0."
    }

    $monitors = @([LunaWindowsValidation.NativeMethods]::GetMonitors())
    if ($monitors.Count -lt 2) {
        $status = if ($RequireTwoMonitors) { "FAIL" } else { "SKIP" }
        Add-ValidationResult "Multi-monitor movement" $status "Only $($monitors.Count) monitor(s) are visible; use a two-monitor Windows VM or workstation."
    } else {
        $moved = 0
        foreach ($monitor in $monitors) {
            $x = $monitor.Left + 24
            $y = $monitor.Top + 24
            $ok = [LunaWindowsValidation.NativeMethods]::SetWindowPos(
                $WindowHandle, [IntPtr]::Zero, $x, $y, 0, 0, 0x0001 -bor 0x0004
            )
            Start-Sleep -Milliseconds 500
            if ($ok) { $moved++ }
        }
        if ($moved -eq $monitors.Count) {
            Add-ValidationResult "Multi-monitor movement" "PASS" "Moved the window across $moved monitor(s)."
        } else {
            Add-ValidationResult "Multi-monitor movement" "FAIL" "Moved across $moved of $($monitors.Count) monitor(s)."
        }
    }
    Add-ValidationResult "Scaling matrix 100/125/150/200%" "NOT_RUN" "Change Windows display scaling and rerun -RunUi on each clean profile; the runner does not alter user display settings."
}

function Test-Performance {
    param([System.Diagnostics.Process] $Process)
    $sampleCount = 30
    $samples = @()
    $previousCpu = $Process.TotalProcessorTime.TotalMilliseconds
    $previousAt = Get-Date
    for ($index = 0; $index -lt $sampleCount; $index++) {
        Start-Sleep -Seconds 1
        try {
            $Process.Refresh()
            $now = Get-Date
            $cpu = $Process.TotalProcessorTime.TotalMilliseconds
            $elapsedMs = ($now - $previousAt).TotalMilliseconds
            $cpuPercent = if ($elapsedMs -gt 0) {
                (($cpu - $previousCpu) / $elapsedMs) * 100 / [Environment]::ProcessorCount
            } else { 0 }
            $samples += [pscustomobject]@{
                At = $now.ToUniversalTime().ToString("o")
                CpuPercent = [math]::Round($cpuPercent, 2)
                PrivateBytes = $Process.PrivateMemorySize64
            }
            $previousCpu = $cpu
            $previousAt = $now
        } catch {
            break
        }
    }
    $evidence = Join-Path $OutputDirectory "performance-samples.json"
    $samples | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath $evidence -Encoding UTF8
    if ($samples.Count -gt 0) {
        $memoryStart = $samples[0].PrivateBytes
        $memoryEnd = $samples[$samples.Count - 1].PrivateBytes
        $memoryDeltaMb = [math]::Round(($memoryEnd - $memoryStart) / 1MB, 2)
        Add-ValidationResult "Performance: idle resource sample" "PASS" "$($samples.Count)s sampled; private-bytes delta ${memoryDeltaMb}MB." $evidence
    } else {
        Add-ValidationResult "Performance: idle resource sample" "FAIL" "The process exited before resource sampling completed." $evidence
    }
    Add-ValidationResult "Performance: 2,500-item library" "NOT_RUN" "Provide an external 2,500-item fixture and record folder-open, thumbnail, and interaction timings in the release report."
}

function Invoke-Installer {
    param([System.IO.FileInfo] $Artifact)
    $log = Join-Path $OutputDirectory "$($Artifact.BaseName)-install.log"
    if ($Artifact.Extension -eq ".msi") {
        $arguments = @(
            "/i", (Quote-ProcessArgument $Artifact.FullName),
            "/qn", "/norestart", "/l*v", (Quote-ProcessArgument $log)
        ) -join " "
        $process = Start-Process -FilePath "$env:WINDIR\System32\msiexec.exe" -ArgumentList $arguments -Wait -PassThru
        $accepted = @([int]$process.ExitCode) -contains 0 -or @([int]$process.ExitCode) -contains 3010
    } else {
        $arguments = "/S"
        $process = Start-Process -FilePath $Artifact.FullName -ArgumentList $arguments -Wait -PassThru
        $accepted = $process.ExitCode -eq 0
    }
    if ($accepted) {
        Add-ValidationResult "$($Artifact.Extension.TrimStart('.').ToUpperInvariant()) clean install" "PASS" "Installer returned exit code $($process.ExitCode)." $log
    } else {
        Add-ValidationResult "$($Artifact.Extension.TrimStart('.').ToUpperInvariant()) clean install" "FAIL" "Installer returned exit code $($process.ExitCode)." $log
    }
    return $accepted
}

function Invoke-Uninstaller {
    param([string] $Kind)
    $entries = @(Get-LunaUninstallEntries)
    $entry = $entries | Where-Object {
        if ($Kind -eq "msi") { $_.WindowsInstaller -eq 1 }
        else { $_.WindowsInstaller -ne 1 }
    } | Select-Object -First 1
    if (-not $entry) {
        Add-ValidationResult "$Kind uninstall" "FAIL" "No matching Luma Player uninstall registration was found."
        return
    }

    if ($Kind -eq "msi" -and $entry.RegistryKey -match "^\{[0-9A-Fa-f-]+\}$") {
        $process = Start-Process -FilePath "$env:WINDIR\System32\msiexec.exe" `
            -ArgumentList "/x $($entry.RegistryKey) /qn /norestart" -Wait -PassThru
    } else {
        $uninstaller = $entry.UninstallString
        if ([string]::IsNullOrWhiteSpace($uninstaller)) {
            Add-ValidationResult "$Kind uninstall" "FAIL" "The uninstall registration has no command."
            return
        }
        $uninstallerPath = $uninstaller.Trim().Trim('"')
        if (-not (Test-Path -LiteralPath $uninstallerPath -PathType Leaf)) {
            Add-ValidationResult "$Kind uninstall" "FAIL" "Uninstaller was not found at $uninstallerPath."
            return
        }
        $process = Start-Process -FilePath $uninstallerPath -ArgumentList "/S" -Wait -PassThru
    }
    if ($process.ExitCode -eq 0) {
        Start-Sleep -Seconds 1
        $remaining = @(Get-LunaUninstallEntries | Where-Object {
            if ($Kind -eq "msi") { $_.WindowsInstaller -eq 1 }
            else { $_.WindowsInstaller -ne 1 }
        })
        if ($remaining.Count -eq 0) {
            Add-ValidationResult "$Kind uninstall" "PASS" "Uninstaller returned exit code 0 and removed its uninstall registration."
        } else {
            Add-ValidationResult "$Kind uninstall" "FAIL" "Uninstaller returned 0, but an uninstall registration remains."
        }
    } else {
        Add-ValidationResult "$Kind uninstall" "FAIL" "Uninstaller returned exit code $($process.ExitCode)."
    }
}

try {
    if ([string]::IsNullOrWhiteSpace($ArtifactDirectory)) {
        $ArtifactDirectory = Join-Path $PSScriptRoot "..\..\src-tauri\target\release\bundle"
    }
    if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
        $OutputDirectory = Join-Path $PSScriptRoot "..\..\artifacts\windows-validation"
    }
    New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null

    try {
        $os = Get-CimInstance Win32_OperatingSystem
    } catch {
        # Some locked-down CI/sandbox profiles deny CIM even though the host is
        # usable. Fall back to the Windows version registry and record the loss
        # of inventory precision instead of aborting the entire report.
        $version = Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion"
        $os = [pscustomobject]@{
            Caption = $version.ProductName
            BuildNumber = $version.CurrentBuildNumber
            OSArchitecture = if ([Environment]::Is64BitOperatingSystem) { "64-bit" } else { "32-bit" }
        }
        Add-ValidationResult "WMI host inventory" "BLOCKED" "Get-CimInstance was denied; using the Windows version registry fallback."
    }
    if ($os.Caption -match "Windows 10|Windows 11") {
        Add-ValidationResult "Windows 10/11 host" "PASS" "$($os.Caption), build $($os.BuildNumber)."
    } else {
        Add-ValidationResult "Windows 10/11 host" "BLOCKED" "This runner is for Windows 10/11; detected $($os.Caption)."
    }
    if ($os.OSArchitecture -match "64") {
        Add-ValidationResult "x64 host" "PASS" $os.OSArchitecture
    } else {
        Add-ValidationResult "x64 host" "BLOCKED" "Detected $($os.OSArchitecture); the release target is x64."
    }

    $webViewKeys = @(
        "HKLM:\Software\Microsoft\EdgeUpdate\Clients",
        "HKLM:\Software\WOW6432Node\Microsoft\EdgeUpdate\Clients",
        "HKCU:\Software\Microsoft\EdgeUpdate\Clients"
    )
    $webViewVersion = $null
    foreach ($key in $webViewKeys) {
        $webViewVersion = Get-ChildItem -Path $key -ErrorAction SilentlyContinue |
            ForEach-Object { (Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue).pv } |
            Where-Object { $_ } | Select-Object -First 1
        if ($webViewVersion) { break }
    }
    if ($webViewVersion) {
        Add-ValidationResult "WebView2 runtime" "PASS" "Detected runtime version $webViewVersion."
    } else {
        Add-ValidationResult "WebView2 runtime" "BLOCKED" "No Edge WebView2 runtime was found; clean install must exercise the bootstrapper path."
    }

    $artifacts = @(Get-Artifacts $ArtifactDirectory)
    if ($artifacts.Count -eq 0) {
        Add-ValidationResult "MSI/NSIS artifacts" "BLOCKED" "No .msi/.exe artifacts found in $ArtifactDirectory. Build with 'npm run tauri build' first."
    } else {
        foreach ($artifact in $artifacts) {
            $hash = (Get-FileHash -LiteralPath $artifact.FullName -Algorithm SHA256).Hash
            Add-ValidationResult "Artifact hash: $($artifact.Name)" "PASS" $hash (Join-Path $OutputDirectory "$($artifact.Name).sha256")
            "$hash  $($artifact.Name)" | Set-Content -LiteralPath (Join-Path $OutputDirectory "$($artifact.Name).sha256") -Encoding ASCII
            $signature = Get-AuthenticodeSignature -FilePath $artifact.FullName
            if ($signature.Status -eq "Valid" -and $signature.TimeStamperCertificate) {
                Add-ValidationResult "Signature: $($artifact.Name)" "PASS" "$($signature.SignerCertificate.Subject); timestamped by $($signature.TimeStamperCertificate.Subject)"
            } else {
                $timestampStatus = if ($signature.TimeStamperCertificate) { "timestamp present" } else { "no RFC 3161 timestamp" }
                Add-ValidationResult "Signature: $($artifact.Name)" "FAIL" "Authenticode status is $($signature.Status); $timestampStatus. Sign release artifacts before distribution."
            }
        }
    }

    $selectedArtifacts = @($artifacts | Where-Object {
        switch ($Installer) {
            "msi" { $_.Extension -eq ".msi" }
            "nsis" { $_.Extension -eq ".exe" }
            "both" { $true }
            default { $false }
        }
    })
    if ($Install -and $Installer -eq "both") {
        Add-ValidationResult "Clean installer isolation" "BLOCKED" "Run MSI and NSIS separately on clean snapshots; installing both into one profile would invalidate upgrade/uninstall evidence."
    } elseif ($Install) {
        if ($selectedArtifacts.Count -eq 0) {
            Add-ValidationResult "Installer execution" "BLOCKED" "No installer matched -Installer $Installer."
        } else {
            foreach ($artifact in $selectedArtifacts) {
                [void](Invoke-Installer $artifact)
            }
        }
    } else {
        Add-ValidationResult "Clean MSI/NSIS install execution" "NOT_RUN" "Pass -Install on a disposable clean Windows 10/11 VM to mutate installer state."
    }

    if ($Install -and $Installer -ne "both" -and $selectedArtifacts.Count -gt 0) {
        Start-Sleep -Seconds 1
        $installedAfterInstall = Find-LunaExecutable
        if ($installedAfterInstall) {
            Add-ValidationResult "Installed executable present" "PASS" $installedAfterInstall
            Test-InstalledAssociation
        } else {
            Add-ValidationResult "Installed executable present" "FAIL" "Installer returned success, but luna-player.exe was not found in the registered install locations."
        }
    }

    $exe = Find-LunaExecutable
    if ($RunUi -and -not $exe) {
        Add-ValidationResult "Installed executable discovery" "BLOCKED" "Pass -ExecutablePath or install a Luma Player artifact first."
    } elseif ($RunUi) {
        $processName = [System.IO.Path]::GetFileNameWithoutExtension($exe)
        $existing = @(Get-Process -Name $processName -ErrorAction SilentlyContinue)
        if ($existing.Count -gt 0) {
            Add-ValidationResult "Clean process precondition" "FAIL" "$processName is already running; close it before second-instance validation."
        } else {
            $missing = if ($MediaFixtureDirectory) {
                Join-Path $MediaFixtureDirectory "missing-recovery-file.mp4"
            } else {
                Join-Path $OutputDirectory "missing-recovery-file.mp4"
            }
            $timer = [System.Diagnostics.Stopwatch]::StartNew()
            $first = Start-Luna $exe @("--", $missing)
            $handle = Wait-ForMainWindow $first
            $timer.Stop()
            if ($handle -eq [IntPtr]::Zero) {
                Add-ValidationResult "Application launch" "FAIL" "The process exited or did not expose a main window."
            } else {
                Add-ValidationResult "Application launch" "PASS" "Main window appeared in $($timer.ElapsedMilliseconds)ms."
                Add-ValidationResult "Recovery: missing/disconnected path" "PASS" "The app remained alive after a missing media path was supplied."

                $second = Start-Luna $exe @("--", (Join-Path $OutputDirectory "second-instance.mp4"))
                Start-Sleep -Seconds 2
                $live = @(Get-Process -Name $processName -ErrorAction SilentlyContinue)
                $sameFirst = @($live | Where-Object { $_.Id -eq $first.Id }).Count -eq 1
                $newSecond = @($live | Where-Object { $_.Id -eq $second.Id }).Count -eq 1
                if ($sameFirst -and -not $newSecond) {
                    Add-ValidationResult "Second-instance forwarding" "PASS" "The original process remained and the second launcher did not remain as a second app process."
                } else {
                    Add-ValidationResult "Second-instance forwarding" "FAIL" "OriginalAlive=$sameFirst, secondProcessStillAlive=$newSecond."
                }
                Test-InstalledAssociation
                if ($RunUi) { Test-UiAccessibility $handle; Test-DisplayBehavior $handle }
                if ($MeasurePerformance) { Test-Performance $first }
            }
        }
    } else {
        Add-ValidationResult "Interactive Windows UI gates" "NOT_RUN" "Pass -RunUi on an installed artifact to exercise launch, recovery, second-instance, accessibility, DPI, and monitor checks."
    }

    if ($Uninstall) {
        $uninstallKinds = if ($Installer -eq "both") { @("msi", "nsis") } else { @($Installer) }
        foreach ($kind in $uninstallKinds) {
            Invoke-Uninstaller $kind
        }
    } elseif ($Install -and -not $KeepInstalled) {
        Add-ValidationResult "Uninstall cleanup" "NOT_RUN" "Installers were left installed. Pass -Uninstall explicitly after recording evidence, or use a disposable VM snapshot."
    }

    Add-ValidationResult "Drag/drop interaction" "NOT_RUN" "Drag one supported file, one unsupported file, and a directory from Explorer onto the window; confirm the same recovery behavior as command-line open."
    Add-ValidationResult "Sleep/wake and crash/relaunch" "NOT_RUN" "Run the manual Windows matrix on both OS versions; this runner does not suspend or terminate the workstation."

    $reportPath = Join-Path $OutputDirectory "windows-validation.json"
    $report = [pscustomobject]@{
        GeneratedAt = (Get-Date).ToUniversalTime().ToString("o")
        Host = $env:COMPUTERNAME
        OperatingSystem = $os.Caption
        Build = $os.BuildNumber
        Results = $script:Results
    }
    $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $reportPath -Encoding UTF8
    Write-Host "`nEvidence written to $reportPath"

    $failed = @($script:Results | Where-Object { $_.Status -eq "FAIL" }).Count
    $skipped = @($script:Results | Where-Object { $_.Status -in @("SKIP", "BLOCKED", "NOT_RUN") }).Count
    if ($failed -gt 0 -or ($FailOnSkipped -and $skipped -gt 0)) {
        exit 1
    }
    exit 0
} catch {
    Add-ValidationResult "Validation runner" "FAIL" $_.Exception.Message
    $reportPath = Join-Path $OutputDirectory "windows-validation.json"
    $script:Results | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $reportPath -Encoding UTF8
    exit 1
} finally {
    foreach ($processId in $script:StartedProcessIds) {
        $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
        if ($process -and -not $KeepInstalled) {
            try { $process.CloseMainWindow() | Out-Null } catch { }
        }
    }
}
