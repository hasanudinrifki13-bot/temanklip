$ErrorActionPreference = 'Stop'
if ($PSScriptRoot) { Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot) } else { Set-Location -LiteralPath 'D:\temanklip' }

Write-Host ''
Write-Host '=== Setup Login Google TemanKlip ===' -ForegroundColor Magenta
Write-Host 'Client Secret hanya dimasukkan di PC ini dan tidak dikirim ke chat.'
Write-Host ''
Write-Host 'Pastikan Authorized redirect URI di Google Cloud berisi:'
Write-Host 'http://127.0.0.1:4321/api/auth/google/callback' -ForegroundColor Cyan
Write-Host 'http://localhost:4321/api/auth/google/callback' -ForegroundColor Cyan
Write-Host ''

$clientId = Read-Host 'Tempel GOOGLE_CLIENT_ID'
if ([string]::IsNullOrWhiteSpace($clientId)) { throw 'GOOGLE_CLIENT_ID tidak boleh kosong.' }
if ($clientId.Trim() -notlike '*.apps.googleusercontent.com') {
    Write-Host 'Peringatan: Client ID biasanya berakhiran .apps.googleusercontent.com' -ForegroundColor Yellow
}

$secureSecret = Read-Host 'Tempel GOOGLE_CLIENT_SECRET' -AsSecureString
$secretPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureSecret)
try {
    $clientSecret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretPointer)
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretPointer)
}
if ([string]::IsNullOrWhiteSpace($clientSecret)) { throw 'GOOGLE_CLIENT_SECRET tidak boleh kosong.' }

function Set-EnvValue {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][string]$Value
    )
    $lines = @()
    if (Test-Path -LiteralPath $Path) { $lines = @(Get-Content -LiteralPath $Path -Encoding UTF8) }
    $found = $false
    $updated = foreach ($line in $lines) {
        if ($line -match "^\s*$([regex]::Escape($Name))\s*=") {
            $found = $true
            "$Name=$Value"
        } else { $line }
    }
    if (-not $found) { $updated += "$Name=$Value" }
    Set-Content -LiteralPath $Path -Value $updated -Encoding UTF8
}

foreach ($file in @('.env', '.dev.vars')) {
    Set-EnvValue -Path $file -Name 'GOOGLE_CLIENT_ID' -Value $clientId.Trim()
    Set-EnvValue -Path $file -Name 'GOOGLE_CLIENT_SECRET' -Value $clientSecret.Trim()
}
$clientSecret = $null

Write-Host ''
Write-Host 'Login Google sudah ditulis ke .env dan .dev.vars.' -ForegroundColor Green
Write-Host 'Hentikan server lama dengan Ctrl+C, lalu jalankan:'
Write-Host 'bun run dev -- --host 127.0.0.1 --port 4321' -ForegroundColor Cyan
Write-Host 'Buka http://127.0.0.1:4321/masuk lalu tekan Ctrl+F5.'
