$ErrorActionPreference = 'Stop'
if ($PSScriptRoot) { Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot) } else { Set-Location -LiteralPath 'D:\temanklip' }

Write-Host ''
Write-Host '=== Setup OTP Email TemanKlip ===' -ForegroundColor Magenta
Write-Host 'API key hanya dimasukkan di PC ini dan tidak dikirim ke chat.'
Write-Host ''
Write-Host 'Pilih mode pengirim:'
Write-Host '1. Tes cepat tanpa domain (onboarding@resend.dev, hanya ke email akun Resend kamu)'
Write-Host '2. Domain sendiri yang sudah terverifikasi di Resend (untuk pengguna publik)'
$mode = Read-Host 'Pilihan [1/2]'

if ($mode -eq '2') {
    $emailFrom = Read-Host 'EMAIL_FROM, contoh: TemanKlip <noreply@mail.domainkamu.com>'
    if ([string]::IsNullOrWhiteSpace($emailFrom)) { throw 'EMAIL_FROM tidak boleh kosong.' }
} else {
    $emailFrom = 'TemanKlip <onboarding@resend.dev>'
    Write-Host "Mode tes dipilih: $emailFrom" -ForegroundColor Yellow
    Write-Host 'OTP hanya bisa dikirim ke email yang sama dengan akun Resend kamu.' -ForegroundColor Yellow
}

$secureKey = Read-Host 'Tempel RESEND_API_KEY dari Resend' -AsSecureString
$keyPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
try {
    $apiKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($keyPointer)
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($keyPointer)
}
if ([string]::IsNullOrWhiteSpace($apiKey)) { throw 'RESEND_API_KEY tidak boleh kosong.' }

function Set-EnvValue {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][string]$Value
    )

    $lines = @()
    if (Test-Path -LiteralPath $Path) {
        $lines = @(Get-Content -LiteralPath $Path -Encoding UTF8)
    }

    $found = $false
    $updated = foreach ($line in $lines) {
        if ($line -match "^\s*$([regex]::Escape($Name))\s*=") {
            $found = $true
            "$Name=$Value"
        } else {
            $line
        }
    }
    if (-not $found) { $updated += "$Name=$Value" }
    Set-Content -LiteralPath $Path -Value $updated -Encoding UTF8
}

function Get-EnvValue {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Name
    )
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    foreach ($line in Get-Content -LiteralPath $Path -Encoding UTF8) {
        if ($line -match "^\s*$([regex]::Escape($Name))\s*=\s*(.*)\s*$") {
            return $Matches[1].Trim().Trim('"').Trim("'")
        }
    }
    return $null
}

foreach ($file in @('.env', '.dev.vars')) {
    Set-EnvValue -Path $file -Name 'RESEND_API_KEY' -Value $apiKey.Trim()
    Set-EnvValue -Path $file -Name 'EMAIL_FROM' -Value $emailFrom.Trim()

    $sessionSecret = Get-EnvValue -Path $file -Name 'SESSION_SECRET'
    if ([string]::IsNullOrWhiteSpace($sessionSecret) -or $sessionSecret -like 'ganti-dengan*') {
        $bytes = New-Object byte[] 48
        [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
        $generated = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
        Set-EnvValue -Path $file -Name 'SESSION_SECRET' -Value $generated
        Write-Host "SESSION_SECRET acak dibuat untuk $file" -ForegroundColor Green
    }
}

$apiKey = $null
Write-Host ''
Write-Host 'OTP email sudah ditulis ke .env dan .dev.vars.' -ForegroundColor Green
Write-Host 'Sekarang hentikan server lama dengan Ctrl+C, lalu jalankan:'
Write-Host 'bun run dev -- --host 127.0.0.1 --port 4321' -ForegroundColor Cyan
Write-Host 'Setelah server jalan, buka http://127.0.0.1:4321/masuk lalu tekan Ctrl+F5.'
