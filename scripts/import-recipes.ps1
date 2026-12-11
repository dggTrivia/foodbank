#Requires -Version 7.0
param(
    [Parameter(Mandatory)][string]$Batch,
    [switch]$Preview,
    [switch]$SignIn,
    [string]$Config = (Join-Path $PSScriptRoot '../.foodbank/connection.env')
)

$ErrorActionPreference = 'Stop'
$batchPath = (Resolve-Path -LiteralPath $Batch).Path
$parsed = & node (Join-Path $PSScriptRoot 'prepare-import.mjs') $batchPath
if ($LASTEXITCODE -ne 0) { throw 'The batch could not be read.' }
$recipes = @($parsed | ConvertFrom-Json -Depth 50)
if (!$recipes.Count) { throw 'The batch has no recipes.' }
if ($Preview) {
    $recipes | ForEach-Object { [pscustomobject]@{ Recipe = $_.title; Source = $_.source; Photo = [bool]$_.image; Video = [bool]$_.video } }
    return
}
if (!$IsWindows) { throw 'The saved-session importer requires Windows. You can still use -Preview.' }

$settings = ConvertFrom-StringData (Get-Content -Raw -LiteralPath $Config)
$project = $settings.VITE_SUPABASE_URL.TrimEnd('/')
$key = $settings.VITE_SUPABASE_PUBLISHABLE_KEY
if ($project -notmatch '^https://[a-z0-9-]+\.supabase\.co$' -or $key -notmatch '^sb_publishable_[A-Za-z0-9_-]+$') {
    throw 'Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in the import connection file.'
}

$projectRef = ([uri]$project).Host.Split('.')[0]
$sessionDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'FoodBank'
[void][IO.Directory]::CreateDirectory($sessionDir)
$sessionPath = Join-Path $sessionDir "$projectRef.session"
$lock = [IO.File]::Open("$sessionPath.lock", 'OpenOrCreate', 'ReadWrite', 'None')
try {
    $headers = @{ apikey = $key }
    $auth = "$project/auth/v1/token?grant_type="
    if ($SignIn) {
        $email = Read-Host 'FoodBank email'
        $password = Read-Host 'FoodBank password' -AsSecureString
        try {
            $body = @{ email = $email; password = [Net.NetworkCredential]::new('', $password).Password }
            $session = Invoke-RestMethod -Method Post -Uri "${auth}password" -Headers $headers -ContentType 'application/json' -Body (ConvertTo-Json -Compress $body)
        } finally { $body = $null; $password.Dispose() }
    } elseif (Test-Path -LiteralPath $sessionPath) {
        $secret = Get-Content -Raw -LiteralPath $sessionPath | ConvertTo-SecureString
        try {
            $stored = [Net.NetworkCredential]::new('', $secret).Password | ConvertFrom-Json
            if ($stored.expires -gt [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() + 60) {
                $session = $stored
            } else {
                $body = @{ refresh_token = $stored.refresh_token }
                try {
                    $session = Invoke-RestMethod -Method Post -Uri "${auth}refresh_token" -Headers $headers -ContentType 'application/json' -Body (ConvertTo-Json -Compress $body)
                } catch {
                    if ([int]$_.Exception.Response.StatusCode -in 400,401) { throw 'The FoodBank session expired. Run the import once with -SignIn.' }
                    throw
                } finally { $body = $null }
            }
        } finally { $secret.Dispose() }
    } else { throw 'Run the import once with -SignIn to link this Windows account to FoodBank.' }

    if (!$session.user.id -or !$session.access_token -or !$session.refresh_token) { throw 'Supabase returned an incomplete session.' }
    if (!$session.expires) {
        $saved = @{
            user = @{ id = $session.user.id }
            access_token = $session.access_token
            refresh_token = $session.refresh_token
            expires = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() + [int]$session.expires_in
        }
        $encrypted = ConvertTo-Json -Compress $saved | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString
        [IO.File]::WriteAllText("$sessionPath.new", $encrypted)
        [IO.File]::Move("$sessionPath.new", $sessionPath, $true)
    }

    $headers.Authorization = 'Bearer ' + $session.access_token
    $table = "$project/rest/v1/foodbank_entries"
    $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    $pageSize = 500
    for ($offset = 0; ; $offset += $pageSize) {
        $existing = Invoke-RestMethod -Uri "$($table)?select=data&kind=eq.recipe&order=id&limit=$pageSize&offset=$offset" -Headers $headers
        foreach ($entry in $existing) {
            $identity = if ($entry.data.sourceKey) { 'url:' + $entry.data.sourceKey } else { 'title:' + $entry.data.title.Trim().ToLowerInvariant() }
            [void]$seen.Add($identity)
        }
        if ($existing.Count -lt $pageSize) { break }
    }
    $rows = @(foreach ($recipe in $recipes) {
        $identity = if ($recipe.sourceKey) { 'url:' + $recipe.sourceKey } else { 'title:' + $recipe.title.Trim().ToLowerInvariant() }
        if ($seen.Add($identity)) {
            @{ id = [guid]::NewGuid().ToString(); owner_id = $session.user.id; kind = 'recipe'; data = $recipe; revision = 1 }
        }
    })
    if ($rows.Count) {
        [void](Invoke-RestMethod -Uri $table -Method Post -Headers $headers -ContentType 'application/json; charset=utf-8' -Body (ConvertTo-Json -InputObject $rows -Depth 50 -Compress))
    }
    Write-Output "Imported $($rows.Count) of $($recipes.Count) recipes. Skipped $($recipes.Count - $rows.Count) already saved or repeated."
} finally {
    $lock.Dispose()
}
