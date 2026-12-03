# Read-only recovery preflight. It does not perform a restore or apply migrations.
# Windows PowerShell 5.1+; no passwords, private keys or dump contents are printed.
[CmdletBinding()]
param(
    [string]$BackupPath,
    [string]$IdentityPath,
    [string]$ReportPath
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Select-LocalFile([string]$title, [string]$filter) {
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object System.Windows.Forms.OpenFileDialog
    $dialog.Title = $title
    $dialog.Filter = $filter
    $dialog.CheckFileExists = $true
    try {
        if ($dialog.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) {
            throw 'Selecao cancelada pelo operador.'
        }
        return $dialog.FileName
    } finally { $dialog.Dispose() }
}

function Has-Executable([string]$name) {
    return [bool](Get-Command $name -CommandType Application -ErrorAction SilentlyContinue)
}

function Invoke-ArchiveInspection([string]$archive, [string]$identity) {
    # Pipe raw bytes directly from age to pg_restore, without writing plaintext to disk.
    # The source files are passed as argv and are never copied into the output report.
    $ageInfo = New-Object System.Diagnostics.ProcessStartInfo
    $ageInfo.FileName = (Get-Command age -CommandType Application).Source
    $ageInfo.Arguments = '-d -i "{0}" "{1}"' -f $identity.Replace('"',''), $archive.Replace('"','')
    $ageInfo.UseShellExecute = $false
    $ageInfo.CreateNoWindow = $true
    $ageInfo.RedirectStandardOutput = $true
    $ageInfo.RedirectStandardError = $true

    $restoreInfo = New-Object System.Diagnostics.ProcessStartInfo
    $restoreInfo.FileName = (Get-Command pg_restore -CommandType Application).Source
    $restoreInfo.Arguments = '--list'
    $restoreInfo.UseShellExecute = $false
    $restoreInfo.CreateNoWindow = $true
    $restoreInfo.RedirectStandardInput = $true
    $restoreInfo.RedirectStandardOutput = $true
    $restoreInfo.RedirectStandardError = $true

    $decrypt = New-Object System.Diagnostics.Process
    $inspect = New-Object System.Diagnostics.Process
    $plain = New-Object System.IO.MemoryStream
    $decrypt.StartInfo = $ageInfo
    $inspect.StartInfo = $restoreInfo
    $decryptStarted = $false
    $inspectStarted = $false
    try {
        if (-not $decrypt.Start()) { throw 'Nao foi possivel iniciar age.' }
        $decryptStarted = $true
        $decryptError = $decrypt.StandardError.ReadToEndAsync()
        $buffer = New-Object byte[] 65536
        while (($n = $decrypt.StandardOutput.BaseStream.Read($buffer, 0, $buffer.Length)) -gt 0) {
            if ($plain.Length + $n -gt 134217728) { throw 'Dump excede o limite de 128 MiB para processamento sem arquivo temporario.' }
            $plain.Write($buffer, 0, $n)
        }
        $decrypt.WaitForExit()
        if ($decrypt.ExitCode -ne 0) { throw 'Falha na descriptografia integral do backup.' }
        if (-not $inspect.Start()) { throw 'Nao foi possivel iniciar pg_restore.' }
        $inspectStarted = $true
        $inspectError = $inspect.StandardError.ReadToEndAsync()
        $listing = $inspect.StandardOutput.ReadToEndAsync()
        $plain.Position = 0
        try { $plain.CopyTo($inspect.StandardInput.BaseStream) } catch [System.IO.IOException] {
            # pg_restore --list pode encerrar a leitura apos o sumario.
        }
        $inspect.StandardInput.Close()
        $inspect.WaitForExit()
        if ($inspect.ExitCode -ne 0) {
            throw 'Falha de descriptografia ou leitura do catalogo. Nenhum detalhe sensivel foi exibido.'
        }
        # A readable TOC is not a complete integrity or restore test.
        return @(($listing.Result -split "`n") | Where-Object { $_ -match '^\d+;' }).Count
    } finally {
        if ($decryptStarted -and -not $decrypt.HasExited) { $decrypt.Kill() }
        if ($inspectStarted -and -not $inspect.HasExited) { $inspect.Kill() }
        $decrypt.Dispose()
        $inspect.Dispose()
        # Memory remains subject to the Windows paging/crash-dump policy.
        $plain.Dispose()
    }
}

if (-not $BackupPath) { $BackupPath = Select-LocalFile 'Selecione o backup criptografado' 'Backup age (*.age)|*.age|Todos os arquivos (*.*)|*.*' }
if (-not $IdentityPath) { $IdentityPath = Select-LocalFile 'Selecione a identidade age local' 'Todos os arquivos (*.*)|*.*' }
$backup = Get-Item -LiteralPath $BackupPath -ErrorAction Stop
$identity = Get-Item -LiteralPath $IdentityPath -ErrorAction Stop
if ($backup.PSIsContainer -or $identity.PSIsContainer) { throw 'Selecione arquivos, nao diretorios.' }
if ($backup.FullName -eq $identity.FullName) { throw 'O backup e a identidade devem ser arquivos distintos.' }

$tools = [ordered]@{}
foreach ($name in @('docker','wsl','git','node','npm','age','pg_dump','pg_restore','psql','supabase')) {
    $tools[$name] = Has-Executable $name
}
$dockerEngine = $false
$dockerCompose = $false
if ($tools.docker) {
    & docker info --format '{{.ServerVersion}}' *> $null
    $dockerEngine = ($LASTEXITCODE -eq 0)
    & docker compose version *> $null
    $dockerCompose = ($LASTEXITCODE -eq 0)
}
$inspectStatus = 'not_attempted_missing_age_or_pg_restore'
$tocEntries = $null
if ($tools.age -and $tools.pg_restore) {
    $tocEntries = Invoke-ArchiveInspection $backup.FullName $identity.FullName
    $inspectStatus = 'decryption_and_toc_read_ok_restore_not_verified'
}

$report = [ordered]@{
    report_version = 1
    checked_at_utc = [DateTime]::UtcNow.ToString('o')
    platform = 'Windows'
    backup_bytes = $backup.Length
    backup_last_write_utc = $backup.LastWriteTimeUtc.ToString('o')
    backup_sha256 = (Get-FileHash -LiteralPath $backup.FullName -Algorithm SHA256).Hash
    tools_available = $tools
    docker_engine_available = $dockerEngine
    docker_compose_available = $dockerCompose
    archive_check = $inspectStatus
    archive_toc_entries = $tocEntries
    restoration_executed = $false
    migrations_executed = $false
    production_modified = $false
    warning = 'Leitura do indice nao prova integridade completa nem recuperacao. Restore e migracoes exigem ambiente Supabase isolado previamente validado.'
}
$json = $report | ConvertTo-Json -Depth 5
if ($ReportPath) {
    if (Test-Path -LiteralPath $ReportPath) { throw 'Relatorio ja existe; escolha outro nome.' }
    $stream = [System.IO.File]::Open([System.IO.Path]::GetFullPath($ReportPath), [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
    try {
        $writer = New-Object System.IO.StreamWriter($stream, (New-Object System.Text.UTF8Encoding($false)))
        try { $writer.Write($json) } finally { $writer.Dispose() }
    } finally { $stream.Dispose() }
} else { Write-Output $json }
